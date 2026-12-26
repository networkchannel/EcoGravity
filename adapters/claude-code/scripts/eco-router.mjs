import { bumpStats, classifyPromptLevel, readStdinJson, writeJson } from './eco-lib.mjs';

const HINTS = {
  low: 'EcoGravity [LOW] : réponse directe et concise, pas de délégation ni de sur-réflexion.',
  scout: 'EcoGravity [SCOUT] : exploration multi-fichiers détectée — privilégie le sous-agent `eco-scout` (Haiku) pour préserver le contexte principal.',
  medium: 'EcoGravity [MEDIUM] : groupe tes lectures/éditions et vérifie juste le périmètre modifié (sous-agent `eco-worker` si mécanique).',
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
  const hint = HINTS[level];
  if (!hint) {
    writeJson({});
    return;
  }
  bumpStats('claude', `route_${level}`, 1);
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
