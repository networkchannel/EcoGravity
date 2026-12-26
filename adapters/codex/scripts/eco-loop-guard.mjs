import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  bumpStats,
  ensureSubdir,
  readJsonFile,
  readStdinJson,
  recordMemoryLesson,
  safeId,
  writeJson,
  writeJsonAtomic,
} from './eco-lib.mjs';

function sigOf(cmd) {
  return createHash('sha1').update(String(cmd || '').trim()).digest('hex').slice(0, 12);
}

function isError(input) {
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
  const cmd = String(input.tool_input?.command || input.tool_input?.cmd || '').trim();
  if (!cmd) {
    writeJson({});
    return;
  }

  const cwd = input.cwd || process.cwd();
  const sid = safeId(input.session_id || cwd);
  const statePath = join(ensureSubdir('codex', 'loops'), `${sid}.json`);
  const state = readJsonFile(statePath, { fails: [], streak: { sig: '', count: 0 }, lastFailCmd: '', lastFailAt: 0 });
  const sig = sigOf(cmd);
  const failed = isError(input);

  if (!failed) {
    if (state.lastFailCmd && Date.now() - (state.lastFailAt || 0) < 10 * 60 * 1000 && state.lastFailCmd !== cmd) {
      recordMemoryLesson('codex', cwd, state.lastFailCmd, cmd);
      state.lastFailCmd = '';
      state.lastFailAt = 0;
    }
    if (state.streak?.sig === sig) {
      state.streak = { sig: '', count: 0 };
    }
    writeJsonAtomic(statePath, state);
    writeJson({});
    return;
  }

  const recent = [...(Array.isArray(state.fails) ? state.fails : []), { sig, at: Date.now() }].slice(-8);
  const count = state.streak?.sig === sig ? (state.streak.count || 0) + 1 : 1;
  state.fails = recent;
  state.streak = { sig, count };
  state.lastFailCmd = cmd;
  state.lastFailAt = Date.now();
  writeJsonAtomic(statePath, state);

  const abab =
    recent.length >= 4 &&
    recent[recent.length - 1].sig === recent[recent.length - 3].sig &&
    recent[recent.length - 2].sig === recent[recent.length - 4].sig &&
    recent[recent.length - 1].sig !== recent[recent.length - 2].sig;

  if (count >= 3 || abab) {
    bumpStats('codex', 'loopsWarned', 1);
    const reason = abab
      ? 'Cycle d’échecs A-B-A-B détecté.'
      : `Commande échouée ${count} fois de suite : "${cmd.slice(0, 60)}".`;
    writeJson({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: `EcoGravity anti-boucle : ${reason} Change d'approche ou diagnostique la cause avant de relancer.`,
      },
    });
    return;
  }

  writeJson({});
}

try {
  main();
} catch {
  writeJson({});
}
