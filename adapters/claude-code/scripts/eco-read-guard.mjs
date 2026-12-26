import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { bumpStats, isIgnoredPath, readStdinJson, writeJson } from './eco-lib.mjs';

const MAX_LINES = 140;
const MAX_BYTES = 16 * 1024;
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

  const hasLimit = typeof toolInput.limit === 'number' && toolInput.limit > 0;
  const reqLimit = hasLimit ? toolInput.limit : Infinity;

  // Inspect line density on large files
  if (st.size > MAX_BYTES) {
    try {
      const sample = readFileSync(abs, 'utf8').slice(0, 64 * 1024);
      const sampleLines = sample.split(/\r?\n/);
      const avg = sample.length / Math.max(1, sampleLines.length);
      if (avg > MAX_BYTES_PER_LINE) {
        bumpStats('claude', 'readBlocked', 1);
        writeJson({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: `EcoGravity : lignes très larges (~${Math.round(avg)} o/ligne, fichier potentiellement compacté/minifié). Utilise Grep ou un script Node/Python ciblé.`,
          },
        });
        return;
      }
    } catch {
      // Fall through to truncation
    }
  }

  // Clamp large text reads to MAX_LINES preserving every key in tool_input
  if (reqLimit > MAX_LINES) {
    let lineCount = 0;
    try {
      const content = readFileSync(abs, 'utf8');
      lineCount = content.split(/\r?\n/).length;
    } catch {
      lineCount = st.size > MAX_BYTES ? MAX_LINES + 1 : 0;
    }

    if (lineCount > MAX_LINES || st.size > MAX_BYTES) {
      bumpStats('claude', 'readClamped', 1);
      writeJson({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'allow',
          updatedInput: {
            ...toolInput,
            offset: typeof toolInput.offset === 'number' && toolInput.offset > 0 ? toolInput.offset : 1,
            limit: MAX_LINES,
          },
        },
      });
      return;
    }
  }

  writeJson({});
}

try {
  main();
} catch {
  writeJson({});
}
