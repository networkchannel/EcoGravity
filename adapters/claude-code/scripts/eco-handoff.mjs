import {
  bumpStats,
  clearReadOnce,
  detectProjectStack,
  getGitBrief,
  readStdinJson,
  writeHandoff,
  writeJson,
} from './eco-lib.mjs';

function main() {
  const input = readStdinJson();
  const cwd = input.cwd || process.cwd();
  const sessionId = input.session_id || input.sessionId || '';

  // Purge immédiate du cache Read-Once : après compaction, l'IA doit pouvoir relire les fichiers nécessaires
  if (sessionId) clearReadOnce('claude', sessionId);

  const stack = detectProjectStack(cwd);
  const git = getGitBrief(cwd);
  const now = new Date().toISOString().slice(0, 16).replace('T', ' ');

  const lines = [`Snapshot pré-compaction (${now})`];
  if (stack.length) lines.push(`Stack: ${stack.join(', ')}`);
  if (git) {
    lines.push(`Branche: ${git.branch}`);
    if (git.status.length) {
      lines.push('Fichiers modifiés:');
      for (const f of git.status.slice(0, 15)) lines.push(`- ${f}`);
    }
    if (git.log.length) {
      lines.push('Derniers commits:');
      for (const c of git.log.slice(0, 3)) lines.push(`- ${c}`);
    }
  }
  if (input.trigger) lines.push(`Déclencheur: ${input.trigger}`);

  writeHandoff('claude', cwd, lines.join('\n'));
  bumpStats('claude', 'handoffsSaved', 1);
  writeJson({});
}

try {
  main();
} catch {
  writeJson({});
}
