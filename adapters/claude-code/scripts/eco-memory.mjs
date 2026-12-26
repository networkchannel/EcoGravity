import { join } from 'node:path';
import {
  ensureSubdir,
  readJsonFile,
  readStdinJson,
  recordMemoryLesson,
  safeId,
  writeJson,
  writeJsonAtomic,
} from './eco-lib.mjs';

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
  const cmd = String(input.tool_input?.command || '').trim();
  if (!cmd) {
    writeJson({});
    return;
  }

  const cwd = input.cwd || process.cwd();
  const sid = safeId(input.session_id || cwd);
  const lastPath = join(ensureSubdir('claude', 'mem-last'), `${sid}.json`);
  const prev = readJsonFile(lastPath, null);
  const failed = isError(input);

  if (failed) {
    writeJsonAtomic(lastPath, { cmd, at: Date.now(), cwd });
  } else if (prev?.cmd && Date.now() - (prev.at || 0) < 10 * 60 * 1000 && prev.cmd !== cmd) {
    recordMemoryLesson('claude', cwd, prev.cmd, cmd);
    writeJsonAtomic(lastPath, { cmd: '', at: 0, cwd });
  }

  writeJson({});
}

try {
  main();
} catch {
  writeJson({});
}
