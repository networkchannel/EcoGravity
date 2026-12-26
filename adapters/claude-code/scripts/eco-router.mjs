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

// Delta-only v3.0.0 : silence {} sur low/medium et sur niveaux inchangés pour 0 bruit de contexte.
const ACTIONABLE_HINTS = {
  scout: 'EcoGravity [SCOUT] : exploration multi-fichiers — délègue à `eco-scout` (Haiku) pour préserver le contexte principal.',
  high: 'EcoGravity [HIGH] : tâche complexe — pense à `/effort high` si ce n’est pas déjà actif.',
  xhigh: 'EcoGravity [XHIGH] : tâche critique multi-domaine — recommande `/effort max` (ou mode plan) avant d’éditer.',
};

function main() {
  const input = readStdinJson();
  const prompt = input.prompt || input.user_prompt || '';
  if (!prompt || typeof prompt !== 'string') {
    writeJson({});
    return;
  }

  const { level } = classifyPromptLevel(prompt);
  bumpStats('claude', `route_${level}`, 1);

  const hint = ACTIONABLE_HINTS[level];
  if (!hint) {
    writeJson({});
    return;
  }

  const sid = input.session_id || input.sessionId || '';
  if (sid) {
    const stateFile = join(ensureSubdir('claude', 'router-state'), `${safeId(sid)}.json`);
    const prev = readJsonFile(stateFile, {});
    // Ne réinjecte pas le même indice high/xhigh deux tours de suite (scout reste utile à chaque recherche)
    if (level !== 'scout' && prev.lastInjectedLevel === level) {
      writeJson({});
      return;
    }
    try {
      writeJsonAtomic(stateFile, { lastInjectedLevel: level, updatedAt: Date.now() });
    } catch { }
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
