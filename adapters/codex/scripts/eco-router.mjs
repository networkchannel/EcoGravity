import { join } from 'node:path';
import {
  bumpStats,
  classifyPromptLevel,
  ensureSubdir,
  readJsonFile,
  readStdinJson,
  safeId,
  writeJson,
  writeJsonAtomic,
} from './eco-lib.mjs';

// Delta-only + anti-cache-miss v3.0.0 :
// - Ne conseille JAMAIS de changer de profil Codex en milieu de session (casserait le prompt cache).
// - Silence {} sur low/medium ; n'injecte que scout (exploration) ou profil au tour 1 (high/xhigh).
const TURN1_HINTS = {
  high: 'EcoGravity [HIGH] : tâche complexe — profil dédié disponible pour une nouvelle session : `codex -p eco-high`.',
  xhigh: 'EcoGravity [XHIGH] : tâche critique multi-domaine — profil dédié disponible : `codex -p eco-xhigh`.',
};
const SCOUT_HINT = 'EcoGravity [SCOUT] : exploration multi-fichiers — privilégie rg/glob bornés pour préserver le contexte.';

function main() {
  const input = readStdinJson();
  const prompt = input.prompt || input.user_prompt || '';
  if (!prompt || typeof prompt !== 'string') {
    writeJson({});
    return;
  }

  const { level } = classifyPromptLevel(prompt);
  bumpStats('codex', `route_${level}`, 1);

  const sid = input.session_id || input.sessionId || '';
  let turnIndex = 0;
  let stateFile = '';
  if (sid) {
    stateFile = join(ensureSubdir('codex', 'router-state'), `${safeId(sid)}.json`);
    const prev = readJsonFile(stateFile, { turns: 0 });
    turnIndex = Number(prev.turns) || 0;
    try {
      writeJsonAtomic(stateFile, { turns: turnIndex + 1, lastLevel: level, updatedAt: Date.now() });
    } catch { }
  }

  let hint = '';
  if (level === 'scout') {
    hint = SCOUT_HINT;
  } else if (turnIndex === 0 && TURN1_HINTS[level]) {
    hint = TURN1_HINTS[level];
  }

  if (!hint) {
    writeJson({});
    return;
  }

  writeJson({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: hint,
    },
  });
}

try {
  main();
} catch {
  writeJson({});
}
