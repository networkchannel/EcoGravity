#!/usr/bin/env node
// EcoGravity v3.0.0 — eco-audit.mjs (OpenAI Codex)
// Bilan quota/hooks/config.toml/RTK + détection des dossiers lourds non ignorés (+ --write-ignore).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { findRtkBin, getStats, loadIgnorePatterns, readJsonFile, scanHeavyDirs } from './eco-lib.mjs';

const DEFAULT_IGNORE_ENTRIES = [
  'node_modules/', 'dist/', 'build/', 'out/', '.next/', '.nuxt/', 'target/',
  'vendor/', '.venv/', 'venv/', '__pycache__/', 'coverage/', '.cache/',
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock',
  '*.min.js', '*.min.css', '*.map',
];

function fmtNum(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return String(v);
}

function main() {
  const args = process.argv.slice(2);
  const writeIgnore = args.includes('--write-ignore');
  const cwd = resolve(args.find((a) => !a.startsWith('-')) || process.cwd());

  const st = getStats('codex');
  const rtk = findRtkBin();
  const codexDir = join(homedir(), '.codex');
  const hooksJson = readJsonFile(join(codexDir, 'hooks.json'), {});
  const hookEvents = Object.keys(hooksJson?.hooks || {});
  const tomlRaw = existsSync(join(codexDir, 'config.toml')) ? readFileSync(join(codexDir, 'config.toml'), 'utf8') : '';

  const hasHooksFlag = /^\s*hooks\s*=\s*true/m.test(tomlRaw);
  const hasMemFlag = /^\s*memories\s*=\s*true/m.test(tomlRaw);
  const hasSnapFlag = /^\s*shell_snapshot\s*=\s*true/m.test(tomlRaw);
  const hasVerbosity = /^\s*model_verbosity\s*=/m.test(tomlRaw);
  const hasToolCap = /^\s*tool_output_token_limit\s*=/m.test(tomlRaw);

  const savedTokensEst =
    Math.round((Number(st.savedBytes) || 0) / 4) +
    (Number(st.shellBlocked) || 0) * 2500 +
    (Number(st.loopsBlocked) || 0) * 3500 +
    (Number(st.syntaxCaught) || 0) * 1200;

  const ignorePath = existsSync(join(cwd, '.codexignore'))
    ? join(cwd, '.codexignore')
    : (existsSync(join(cwd, '.ecogravityignore')) ? join(cwd, '.ecogravityignore') : '');
  const existingPatterns = loadIgnorePatterns(cwd, ['.codexignore', '.ecogravityignore']);
  const heavyDirs = scanHeavyDirs(cwd);
  const uncovered = heavyDirs.filter((d) => !existingPatterns.some((p) => p.replace(/\/$/, '') === d.replace(/\/$/, '')));

  if (writeIgnore) {
    const target = ignorePath || join(cwd, '.codexignore');
    const prev = existsSync(target) ? readFileSync(target, 'utf8') : '';
    const existingSet = new Set(prev.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    const toAdd = [...new Set([...uncovered, ...DEFAULT_IGNORE_ENTRIES])].filter((e) => !existingSet.has(e));
    if (toAdd.length > 0) {
      const header = prev.trim() ? '\n\n# Added by EcoGravity v3.0.0\n' : '# EcoGravity v3.0.0 — .codexignore\n';
      writeFileSync(target, prev.trimEnd() + header + toAdd.join('\n') + '\n', 'utf8');
      console.log(`Fichier ignore mis à jour : ${target} (+${toAdd.length} règles)`);
    } else {
      console.log(`Fichier ignore déjà complet : ${target}`);
    }
    return;
  }

  console.log('=== EcoGravity v3.0.0 — Audit OpenAI Codex ===');
  console.log(`Projet       : ${cwd}`);
  console.log(`Hooks actifs : ${hookEvents.length ? hookEvents.join(', ') : 'aucun'}`);
  console.log(`Features     : hooks=${hasHooksFlag}, memories=${hasMemFlag}, shell_snapshot=${hasSnapFlag}`);
  console.log(`Profils v3   : model_verbosity=${hasVerbosity}, tool_output_token_limit=${hasToolCap} (codex -p eco-low|eco-medium|eco-high|eco-xhigh)`);
  console.log(`RTK          : ${rtk ? `actif (${rtk})` : 'absent (recommandé pour git/tests)'}`);
  console.log(
    `Économies    : ~${fmtNum(savedTokensEst)} jetons | ` +
    `Read-Once=${st.readDedup || 0}, Shell bloqués=${st.shellBlocked || 0}, Boucles=${st.loopsBlocked || 0}, Syntaxe=${st.syntaxCaught || 0}`
  );
  if (ignorePath) {
    console.log(`Ignore file  : ${ignorePath} (${existingPatterns.length} règles)`);
  } else {
    console.log('Ignore file  : aucun (.codexignore recommandé)');
  }
  if (uncovered.length > 0) {
    console.log(`Dossiers lourds non ignorés : ${uncovered.join(', ')} (lance avec --write-ignore pour générer .codexignore)`);
  }
}

main();
