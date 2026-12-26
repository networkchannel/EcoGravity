import {
  bumpStats,
  detectProjectStack,
  getGitBrief,
  listRootEntries,
  readHandoff,
  readMemoryLessons,
  readStdinJson,
  writeJson,
} from './eco-lib.mjs';

function main() {
  const input = readStdinJson();
  const cwd = input.cwd || process.cwd();
  const isPostCompact = String(input.source || '').toLowerCase() === 'compact';

  const lines = [isPostCompact ? '[EcoGravity Post-Compaction Recovery]' : '[EcoGravity Smart Context]'];

  if (isPostCompact) {
    const handoff = readHandoff('codex', cwd);
    if (handoff) lines.push(handoff.slice(0, 750));
    const git = getGitBrief(cwd);
    if (git) lines.push(`Git: ${git.branch} (${git.status.length} modifs)`);
    const lessons = readMemoryLessons('codex', cwd).slice(0, 4);
    if (lessons.length) {
      lines.push('Leçons commandes:');
      for (const l of lessons) lines.push(`- ${l.failed} -> ${l.fixed}`);
    }
  } else {
    const stack = detectProjectStack(cwd);
    if (stack.length) lines.push(`Stack: ${stack.join(', ')}`);

    const root = listRootEntries(cwd, 20);
    if (root.length) lines.push(`Racine: ${root.join(' ')}`);

    const git = getGitBrief(cwd);
    if (git) {
      lines.push(`Git: ${git.branch} (${git.status.length} modifs)`);
      if (git.log.length) lines.push(`Commits: ${git.log.slice(0, 3).join(' | ')}`);
    }

    const lessons = readMemoryLessons('codex', cwd).slice(0, 4);
    if (lessons.length) {
      lines.push('Leçons commandes:');
      for (const l of lessons) lines.push(`- ${l.failed} -> ${l.fixed}`);
    }

    const handoff = readHandoff('codex', cwd);
    if (handoff) {
      lines.push('Handoff récent (<24h):');
      lines.push(handoff.slice(0, 600));
    }
  }

  if (lines.length <= 1) {
    writeJson({});
    return;
  }

  bumpStats('codex', isPostCompact ? 'postCompactRecoveries' : 'smartContextInjected', 1);
  writeJson({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: lines.join('\n').slice(0, 1600),
    },
  });
}

try {
  main();
} catch {
  writeJson({});
}
