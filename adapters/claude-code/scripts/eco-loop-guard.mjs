import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  bumpStats,
  ensureSubdir,
  readJsonFile,
  readStdinJson,
  safeId,
  writeJson,
  writeJsonAtomic,
} from './eco-lib.mjs';

function sigOf(toolName, toolInput) {
  const key = JSON.stringify({ t: toolName || '', i: toolInput || {} });
  return createHash('sha1').update(key).digest('hex').slice(0, 12);
}

function isErrorResponse(input) {
  const r = input.tool_response;
  if (input.error) return true;
  if (!r || typeof r !== 'object') return false;
  if (r.is_error === true || r.isError === true) return true;
  if (typeof r.exitCode === 'number' && r.exitCode !== 0) return true;
  if (typeof r.exit_code === 'number' && r.exit_code !== 0) return true;
  if (typeof r.stderr === 'string' && /error:|exception|traceback|fatal:|command not found/i.test(r.stderr)) {
    return true;
  }
  return false;
}

function main() {
  const input = readStdinJson();
  const event = input.hook_event_name || '';
  const sid = safeId(input.session_id || input.cwd);
  const statePath = join(ensureSubdir('claude', 'loops'), `${sid}.json`);
  const state = readJsonFile(statePath, { fails: [], streak: { sig: '', count: 0 } });
  const toolName = input.tool_name || '';
  const toolInput = input.tool_input || {};
  const sig = sigOf(toolName, toolInput);

  if (event === 'PreToolUse') {
    if (state.streak?.sig === sig && (state.streak?.count || 0) >= 4) {
      bumpStats('claude', 'loopsBlocked', 1);
      writeJson({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: `EcoGravity anti-boucle : l'outil ${toolName} vient d'échouer ${state.streak.count} fois avec exactement les mêmes paramètres. Change d'approche ou diagnostique la cause avant de réessayer.`,
        },
      });
      return;
    }
    writeJson({});
    return;
  }

  if (event === 'PostToolUse') {
    if (!isErrorResponse(input)) {
      if (state.streak?.sig === sig) {
        state.streak = { sig: '', count: 0 };
        writeJsonAtomic(statePath, state);
      }
      writeJson({});
      return;
    }

    const fails = Array.isArray(state.fails) ? state.fails : [];
    fails.push({ sig, tool: toolName, at: Date.now() });
    const recent = fails.slice(-8);

    const sameCount = state.streak?.sig === sig ? (state.streak.count || 0) + 1 : 1;
    state.fails = recent;
    state.streak = { sig, count: sameCount };
    writeJsonAtomic(statePath, state);

    const abab =
      recent.length >= 4 &&
      recent[recent.length - 1].sig === recent[recent.length - 3].sig &&
      recent[recent.length - 2].sig === recent[recent.length - 4].sig &&
      recent[recent.length - 1].sig !== recent[recent.length - 2].sig;

    if (sameCount === 3 || abab) {
      bumpStats('claude', 'loopsWarned', 1);
      const reason = abab
        ? 'Cycle d’échecs A-B-A-B détecté.'
        : `L’appel ${toolName} a échoué 3 fois de suite avec les mêmes arguments.`;
      writeJson({
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          additionalContext: `EcoGravity anti-boucle : ${reason} Arrête de répéter cette action, vérifie les prérequis ou propose une alternative.`,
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
