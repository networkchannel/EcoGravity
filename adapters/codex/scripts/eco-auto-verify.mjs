import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { bumpStats, readStdinJson, verifyFileSyntax, writeJson } from './eco-lib.mjs';

const CHECK_EXTS = new Set(['.json', '.js', '.mjs', '.cjs', '.py', '.ps1', '.html', '.htm']);
const RECENT_MS = 120 * 1000;

function main() {
  const input = readStdinJson();
  // Prevent infinite Stop-hook loops
  if (input.stop_hook_active === true) {
    writeJson({});
    return;
  }

  const cwd = resolve(String(input.cwd || process.cwd()));
  if (!existsSync(`${cwd}/.git`)) {
    writeJson({});
    return;
  }

  let statusOut = '';
  try {
    statusOut = execFileSync('git', ['-C', cwd, 'status', '--porcelain'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2500,
    });
  } catch {
    writeJson({});
    return;
  }

  const now = Date.now();
  const errors = [];
  for (const line of statusOut.split(/\r?\n/)) {
    if (!line || line.length < 4) continue;
    let rel = line.slice(3).trim();
    if (rel.includes(' -> ')) rel = rel.split(' -> ').pop().trim();
    rel = rel.replace(/^"(.*)"$/, '$1');
    if (!CHECK_EXTS.has(extname(rel).toLowerCase())) continue;

    const abs = resolve(cwd, rel);
    if (!existsSync(abs)) continue;
    try {
      const st = statSync(abs);
      if (!st.isFile() || now - st.mtimeMs > RECENT_MS) continue;
    } catch {
      continue;
    }

    const err = verifyFileSyntax(abs);
    if (err) errors.push(err);
    if (errors.length >= 3) break;
  }

  if (errors.length) {
    bumpStats('codex', 'syntaxCaught', errors.length);
    writeJson({
      decision: 'block',
      reason: `EcoGravity Auto-Verify — erreur syntaxique détectée : ${errors.join(' ; ')}. Corrige-la avant de terminer.`,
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
