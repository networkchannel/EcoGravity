import { bumpStats, findRtkBin, isIgnoredPath, readStdinJson, writeJson } from './eco-lib.mjs';

const INTERACTIVE_BLOCKERS = [
  { re: /(^|[;&|]\s*)(vim|nvim|vi|nano|emacs|pico)(\s|$)/i, label: 'éditeur interactif' },
  { re: /(^|[;&|]\s*)(less|more|top|htop|man)(\s|$)/i, label: 'pager/TUI interactif' },
  { re: /\bnpm\s+init\b(?![^\n]*(-y|--yes))/i, label: 'npm init interactif (ajoute -y)' },
  { re: /(^|[;&|]\s*)(python3?|node)\s*$/i, label: 'REPL interactif' },
];

const SAFE_RTK_RE = /^(git\s+(status|diff|log|branch)(\s|$)|npm\s+test(\s|$)|pytest(\s|$)|cargo\s+(test|check|clippy)(\s|$)|ls(\s|$)|find(\s|$)|grep(\s|$)|rg(\s|$)|tsc(\s|$)|eslint(\s|$))/;

function deny(reason) {
  bumpStats('claude', 'shellBlocked', 1);
  writeJson({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `EcoGravity : ${reason}`,
    },
  });
}

function main() {
  const input = readStdinJson();
  const toolInput = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  const cmd = String(toolInput.command || '').trim();
  if (!cmd) {
    writeJson({});
    return;
  }

  for (const b of INTERACTIVE_BLOCKERS) {
    if (b.re.test(cmd)) {
      deny(`commande bloquante (${b.label}) : "${cmd.slice(0, 60)}"`);
      return;
    }
  }

  // Block direct cat/head/tail dumps on ignored/lock/minified files
  const dumpMatch = cmd.match(/^\s*(?:cat|head|tail|type|Get-Content|gc)\s+(?:-[^\s]+\s+)*["']?([^\s"'|;&]+)["']?/i);
  if (dumpMatch) {
    const target = dumpMatch[1];
    const ignored = isIgnoredPath(target, input.cwd || process.cwd(), ['.claudeignore', '.ecogravityignore']);
    if (ignored) {
      deny(`lecture shell bloquée sur ${target} (${ignored.reason}). Utilise grep/rg ciblé.`);
      return;
    }
  }

  // Rewrite simple safe CLI commands through RTK if available
  const hasShellOperators = /[|&;<>`\n]|\$\(|<<|\b(rtk)\b/.test(cmd);
  if (!hasShellOperators && SAFE_RTK_RE.test(cmd)) {
    const rtk = findRtkBin();
    if (rtk) {
      bumpStats('claude', 'rtkRewrites', 1);
      writeJson({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'allow',
          updatedInput: {
            ...toolInput,
            command: `rtk ${cmd}`,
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
