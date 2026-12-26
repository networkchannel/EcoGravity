#!/usr/bin/env node
// EcoGravity v3.0.0 — eco-audit.mjs (Claude Code)
// Bilan quota/cache/RTK/env + détection des dossiers lourds non ignorés (+ --write-ignore).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  findRtkBin,
  getStats,
  loadIgnorePatterns,
  readCacheState,
  readJsonFile,
  scanHeavyDirs,
} from './eco-lib.mjs';

const RECOMMENDED_ENV = {
  ENABLE_TOOL_SEARCH: 'auto:5',
  BASH_MAX_OUTPUT_LENGTH: '20000',
  MAX_MCP_OUTPUT_TOKENS: '15000',
  CLAUDE_CODE_SUBAGENT_MODEL: 'haiku',
  CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '78',
};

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

  const st = getStats('claude');
  const cs = readCacheState('claude', '');
  const rtk = findRtkBin();
  const settings = readJsonFile(join(homedir(), '.claude', 'settings.json'), {});
  const envCfg = settings?.env && typeof settings.env === 'object' ? settings.env : {};

  const savedTokensEst =
    Math.round((Number(st.savedBytes) || 0) / 4) +
    (Number(st.rtkRewrites) || 0) * 1800 +
    (Number(st.loopsBlocked) || 0) * 3500 +
    (Number(st.syntaxCaught) || 0) * 1200;

  const cacheRead = Number(st.cacheReadTokens) || 0;
  const cacheCreate = Number(st.cacheCreateTokens) || 0;
  const cacheTotal = cacheRead + cacheCreate;
  const cacheHitPct = cacheTotal > 0 ? Math.round((cacheRead / cacheTotal) * 100) : (cs?.hitPct ?? null);

  const ignorePath = existsSync(join(cwd, '.claudeignore'))
    ? join(cwd, '.claudeignore')
    : (existsSync(join(cwd, '.ecogravityignore')) ? join(cwd, '.ecogravityignore') : '');
  const existingPatterns = loadIgnorePatterns(cwd, ['.claudeignore', '.ecogravityignore']);
  const heavyDirs = scanHeavyDirs(cwd);
  const uncovered = heavyDirs.filter((d) => !existingPatterns.some((p) => p.replace(/\/$/, '') === d.replace(/\/$/, '')));

  if (writeIgnore) {
    const target = ignorePath || join(cwd, '.claudeignore');
    const prev = existsSync(target) ? readFileSync(target, 'utf8') : '';
    const existingSet = new Set(prev.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    const toAdd = [...new Set([...uncovered, ...DEFAULT_IGNORE_ENTRIES])].filter((e) => !existingSet.has(e));
    if (toAdd.length > 0) {
      const header = prev.trim() ? '\n\n# Added by EcoGravity v3.0.0\n' : '# EcoGravity v3.0.0 — .claudeignore\n';
      writeFileSync(target, prev.trimEnd() + header + toAdd.join('\n') + '\n', 'utf8');
      console.log(`Fichier ignore mis à jour : ${target} (+${toAdd.length} règles)`);
    } else {
      console.log(`Fichier ignore déjà complet : ${target}`);
    }
    return;
  }

  console.log('=== EcoGravity v3.0.0 — Audit Claude Code ===');
  console.log(`Projet       : ${cwd}`);
  console.log(`RTK          : ${rtk ? `actif (${rtk})` : 'absent (fallback eco-distill actif)'}`);
  console.log(`StatusLine   : ${settings?.statusLine?.command ? 'actif' : 'inactif'}`);
  console.log(`Cache Prompt : ${cacheHitPct !== null ? `${cacheHitPct} % hit (${fmtNum(cacheRead)} lus / ${fmtNum(cacheCreate)} créés)` : 'en attente de mesure'}`);
  console.log(
    `Économies    : ~${fmtNum(savedTokensEst)} jetons | ` +
    `Read-Once=${st.readDedup || 0}, Bloquées=${st.readBlocked || 0}, Bornées=${st.readClamped || 0}, ` +
    `RTK=${st.rtkRewrites || 0}, Distillés=${st.logsDistilled || 0}, Boucles=${st.loopsBlocked || 0}, Syntaxe=${st.syntaxCaught || 0}`
  );

  const missingEnv = Object.entries(RECOMMENDED_ENV)
    .filter(([k]) => !envCfg[k])
    .map(([k, v]) => `${k}=${v}`);
  console.log(`Env natives  : ${missingEnv.length === 0 ? '5/5 optimales configurées' : `manquantes (${missingEnv.join(', ')})`}`);

  if (ignorePath) {
    console.log(`Ignore file  : ${ignorePath} (${existingPatterns.length} règles)`);
  } else {
    console.log('Ignore file  : aucun (.claudeignore recommandé)');
  }
  if (uncovered.length > 0) {
    console.log(`Dossiers lourds non ignorés : ${uncovered.join(', ')} (lance avec --write-ignore pour générer .claudeignore)`);
  }
}

main();
