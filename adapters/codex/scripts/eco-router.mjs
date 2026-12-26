import { bumpStats, classifyPromptLevel, readStdinJson, writeJson } from './eco-lib.mjs';

const HINTS = {
  low: 'EcoGravity [LOW] : réponse directe et concise, sans sur-analyse ni délégation inutile. (Profil disponible : `codex -p eco-low`)',
  scout: 'EcoGravity [SCOUT] : exploration multi-fichiers — privilégie rg/glob bornés ou un sous-agent dédié pour préserver le contexte.',
  medium: 'EcoGravity [MEDIUM] : groupe tes recherches/éditions et vérifie uniquement le périmètre touché.',
  high: 'EcoGravity [HIGH] : tâche complexe — pense au profil `codex -p eco-high` si ce n’est pas déjà actif.',
  xhigh: 'EcoGravity [XHIGH] : tâche critique multi-domaine — recommande le profil `codex -p eco-xhigh` avant d’éditer.',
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
  bumpStats('codex', `route_${level}`, 1);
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
