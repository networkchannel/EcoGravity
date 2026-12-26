import { resolve } from 'node:path';
import { bumpStats, invalidateReadOnce, readStdinJson, verifyFileSyntax, writeJson } from './eco-lib.mjs';

function main() {
  const input = readStdinJson();
  const toolInput = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  const filePath = toolInput.file_path || toolInput.path;
  if (!filePath || typeof filePath !== 'string') {
    writeJson({});
    return;
  }

  const abs = resolve(input.cwd || process.cwd(), filePath);
  const sessionId = input.session_id || input.sessionId || '';
  invalidateReadOnce('claude', sessionId, abs);

  const err = verifyFileSyntax(abs);
  if (err) {
    bumpStats('claude', 'syntaxCaught', 1);
    writeJson({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: `EcoGravity Auto-Verify — erreur syntaxique détectée : ${err}. Corrige-la avant de continuer.`,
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
