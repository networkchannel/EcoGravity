import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import {
  bumpStats,
  checkAndRecordReadOnce,
  extractOutline,
  isIgnoredPath,
  readStdinJson,
  writeJson,
} from './eco-lib.mjs';

const MAX_LINES = 180;
const PASS_THROUGH_LINES = 220;
const MAX_BYTES = 20 * 1024;
const MAX_BYTES_PER_LINE = 350;

function main() {
  const input = readStdinJson();
  const toolInput = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  const filePath = toolInput.file_path;
  if (!filePath || typeof filePath !== 'string') {
    writeJson({});
    return;
  }

  const cwd = input.cwd || process.cwd();
  const ignored = isIgnoredPath(filePath, cwd, ['.claudeignore', '.ecogravityignore']);
  if (ignored) {
    bumpStats('claude', 'readBlocked', 1);
    writeJson({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `EcoGravity : lecture bloquée (${ignored.reason}). Utilise Grep ou une commande ciblée si nécessaire.`,
      },
    });
    return;
  }

  const abs = resolve(cwd, filePath);
  if (!existsSync(abs)) {
    writeJson({});
    return;
  }

  let st;
  try {
    st = statSync(abs);
  } catch {
    writeJson({});
    return;
  }
  if (!st.isFile()) {
    writeJson({});
    return;
  }

  const hasOffset = typeof toolInput.offset === 'number' && toolInput.offset > 0;
  const hasLimit = typeof toolInput.limit === 'number' && toolInput.limit > 0;
  const reqStart = hasOffset ? toolInput.offset : 1;
  const reqLimit = hasLimit ? toolInput.limit : Infinity;

  let content = null;
  let lineCount = 0;
  if (st.size <= 512 * 1024) {
    try {
      content = readFileSync(abs, 'utf8');
      lineCount = content.split(/\r?\n/).length;
    } catch {
      lineCount = st.size > MAX_BYTES ? PASS_THROUGH_LINES + 1 : 0;
    }
  } else {
    lineCount = PASS_THROUGH_LINES + 1;
  }

  // Inspect line density on large files
  if (st.size > MAX_BYTES) {
    try {
      const sample = (content ?? readFileSync(abs, 'utf8')).slice(0, 64 * 1024);
      const sampleLines = sample.split(/\r?\n/);
      const avg = sample.length / Math.max(1, sampleLines.length);
      if (avg > MAX_BYTES_PER_LINE) {
        bumpStats('claude', 'readBlocked', 1);
        bumpStats('claude', 'savedBytes', Math.min(st.size, 64 * 1024));
        writeJson({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: `EcoGravity : lignes très larges (~${Math.round(avg)} o/ligne, fichier potentiellement compacté/minifié). Utilise Grep ou un script ciblé.`,
          },
        });
        return;
      }
    } catch {
      // Fall through
    }
  }

  const willClamp = reqLimit > MAX_LINES && (
    (hasLimit && reqLimit > MAX_LINES) ||
    (!hasLimit && (lineCount > PASS_THROUGH_LINES || st.size > MAX_BYTES))
  );
  const finalLimit = willClamp ? MAX_LINES : reqLimit;
  const reqEnd = Number.isFinite(reqLimit) ? reqStart + reqLimit - 1 : (lineCount || Number.MAX_SAFE_INTEGER);
  const finalEnd = Number.isFinite(finalLimit) ? reqStart + finalLimit - 1 : (lineCount || Number.MAX_SAFE_INTEGER);

  // Read-Once Deduplication (compaction-aware + auto-override 2e essai)
  const sessionId = input.session_id || input.sessionId || '';
  const dedup = checkAndRecordReadOnce(
    'claude',
    sessionId,
    abs,
    Math.trunc(st.mtimeMs),
    st.size,
    reqStart,
    willClamp ? finalEnd : reqEnd,
    reqStart,
    finalEnd
  );
  if (dedup.duplicate) {
    bumpStats('claude', 'readDedup', 1);
    bumpStats('claude', 'savedBytes', Math.min(st.size, 48 * 1024));
    const rangeTxt = finalEnd < 1e9 ? `L${reqStart}-${finalEnd}` : 'complet';
    writeJson({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `EcoGravity Read-Once : « ${basename(abs)} » (${rangeTxt}) est déjà en contexte et inchangé. Réutilise le contenu déjà lu (ou relance Read immédiatement pour forcer une relecture).`,
      },
    });
    return;
  }

  if (willClamp) {
    bumpStats('claude', 'readClamped', 1);
    bumpStats('claude', 'savedBytes', Math.max(0, Math.min(st.size, 48 * 1024) - MAX_LINES * 55));
    const hookOut = {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      updatedInput: {
        ...toolInput,
        offset: reqStart,
        limit: MAX_LINES,
      },
    };
    if (content) {
      const outline = extractOutline(content, extname(abs));
      if (outline.symbols.length > 0) {
        hookOut.additionalContext = `[EcoGravity Smart Outline — ${basename(abs)} (${outline.totalLines} l., tranche L${reqStart}-L${finalEnd})] ${outline.symbols.join(' | ')}`;
      }
    }
    writeJson({ hookSpecificOutput: hookOut });
    return;
  }

  writeJson({});
}

try {
  main();
} catch {
  writeJson({});
}
