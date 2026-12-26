import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { bumpStats, findRtkBin, isIgnoredPath, readStdinJson } from './eco-lib.mjs';

const MAX_RAW_READ_BYTES = 35 * 1024;

const INTERACTIVE_BLOCKERS = [
  { re: /(^|[;&|]\s*)(vim|nvim|vi|nano|emacs|pico)(\s|$)/i, label: 'éditeur interactif' },
  { re: /(^|[;&|]\s*)(less|more|top|htop|man)(\s|$)/i, label: 'pager/TUI interactif' },
  { re: /\bnpm\s+init\b(?![^\n]*(-y|--yes))/i, label: 'npm init interactif (ajoute -y)' },
  { re: /(^|[;&|]\s*)(python3?|node)\s*$/i, label: 'REPL interactif' },
];

function block(message) {
  bumpStats('codex', 'shellBlocked', 1);
  // IMPORTANT: Codex rejects `hookSpecificOutput.additionalContext` on PreToolUse.
  // Blocking via stderr + exit code 2 is the documented Codex contract.
  process.stderr.write(`EcoGravity : ${message}\n`);
  process.exit(2);
}

function main() {
  const input = readStdinJson();
  const cmd = String(input.tool_input?.command || input.tool_input?.cmd || '').trim();
  if (!cmd) process.exit(0);

  for (const b of INTERACTIVE_BLOCKERS) {
    if (b.re.test(cmd)) {
      block(`commande bloquante (${b.label}) : "${cmd.slice(0, 60)}"`);
    }
  }

  // Block raw unbounded shell dumps of ignored/binary/lock/minified or >35 KB files
  const dumpMatch = cmd.match(/^\s*(?:cat|type|Get-Content|gc)\s+(?:-[^\s]+\s+)*["']?([^\s"'|;&]+)["']?\s*$/i);
  if (dumpMatch) {
    const target = dumpMatch[1];
    const hasBound = /\b(head|tail|sed|Select-Object|-TotalCount|-First|-Last)\b/i.test(cmd);
    if (!hasBound) {
      const cwd = input.cwd || process.cwd();
      const ignored = isIgnoredPath(target, cwd, ['.codexignore', '.ecogravityignore']);
      if (ignored) {
        const rtkNote = findRtkBin() ? ' (ou utilise `rtk`)' : '';
        block(`lecture shell bloquée sur ${target} (${ignored.reason}). Utilise rg/grep ciblé${rtkNote}.`);
      }

      const abs = resolve(cwd, target);
      if (existsSync(abs)) {
        try {
          const st = statSync(abs);
          if (st.isFile() && st.size > MAX_RAW_READ_BYTES) {
            const kb = Math.round(st.size / 1024);
            const tip = process.platform === 'win32'
              ? `Get-Content -TotalCount 140 "${target}"`
              : `sed -n '1,140p' "${target}"`;
            block(`fichier volumineux (${kb} Ko) lu sans borne. Utilise rg ou : ${tip}`);
          }
        } catch {
          // ignore stat errors
        }
      }
    }
  }

  process.exit(0);
}

try {
  main();
} catch {
  process.exit(0);
}
