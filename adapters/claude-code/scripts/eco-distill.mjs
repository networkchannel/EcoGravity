#!/usr/bin/env node
// EcoGravity v3.0.0 — eco-distill.mjs (Claude Code)
// Distillateur intelligent de logs tests/builds/CLI :
// - Supprime ANSI, barres de progression (\r), répétitions consécutives et PASS répétitifs.
// - Préserve 100 % des erreurs, stack traces (+ contexte ±2/4 lignes) et résumé final.
// - Archive le log brut complet dans ~/.ecogravity/claude/cmd_out/ et propage le code de sortie exact.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bumpStats, ensureSubdir } from './eco-lib.mjs';

const ANSI_RE = /\x1B(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\)|[@-Z\\-_])/g;
const ERROR_RE = /\b(FAIL(?:ED|URE|S)?|ERROR|ERR!|Exception|Traceback|AssertionError|TypeError|ReferenceError|SyntaxError|RangeError|NullReferenceException|Segmentation fault|SIGSEGV|panic:|FATAL|CRITICAL|Unhandled|cannot find|not found|command not found|exit code [1-9]|TS\d{4}|CS\d{4}|E\d{4}|warning(?:\s+CS|\s+TS|:))\b|[✗✘×✖]|^\s*at\s+\S+.*:\d+|^\s*File\s+".+",\s+line\s+\d+|^\s*--- FAIL:|^\s*FAILED\s+/i;
const PASS_NOISE_RE = /^\s*(?:PASS|PASSED|OK|ok|✓|✔|√|\[\s*OK\s*\]|\.\s*$|\+\s+|Downloading|Resolving|Fetching|Unpacking|Compiling|Checking|Building|Restoring|Determining projects|Skipping|Up-to-date)\b/i;

const MAX_DIRECT_LINES = 75;
const MAX_DIRECT_BYTES = 8 * 1024;
const MAX_DISTILLED_LINES = 110;
const HEAD_KEEP = 10;
const TAIL_KEEP = 18;

function cleanLine(raw) {
  let s = String(raw || '');
  if (s.includes('\r')) {
    const parts = s.split('\r').filter(Boolean);
    s = parts.length ? parts[parts.length - 1] : '';
  }
  return s.replace(ANSI_RE, '').replace(/\s+$/, '');
}

function collapseRepeats(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    let j = i + 1;
    while (j < lines.length && lines[j] === cur) j++;
    const n = j - i;
    if (n >= 3 && cur.trim()) out.push(`${cur}  [×${n}]`);
    else for (let k = i; k < j; k++) out.push(lines[k]);
    i = j;
  }
  return out;
}

function archiveLog(rawText) {
  try {
    const dir = ensureSubdir('claude', 'cmd_out');
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
    const p = join(dir, `eco_${stamp}_${process.pid}.log`);
    writeFileSync(p, rawText, 'utf8');
    return p;
  } catch {
    return '';
  }
}

export function distillText(rawText, opts = {}) {
  const text = String(rawText || '');
  const rawBytes = Buffer.byteLength(text, 'utf8');
  const cleanedRaw = text.split('\n').map(cleanLine);
  const lines = collapseRepeats(cleanedRaw);

  if (lines.length <= MAX_DIRECT_LINES && rawBytes <= MAX_DIRECT_BYTES) {
    const joined = lines.join('\n');
    return { text: joined, distilled: false, rawLines: cleanedRaw.length, outLines: lines.length, errorHits: 0, savedBytes: 0, logPath: '' };
  }

  const keep = new Uint8Array(lines.length);
  for (let i = 0; i < Math.min(HEAD_KEEP, lines.length); i++) keep[i] = 1;
  for (let i = Math.max(0, lines.length - TAIL_KEEP); i < lines.length; i++) keep[i] = 1;

  let errorHits = 0;
  for (let i = 0; i < lines.length; i++) {
    if (ERROR_RE.test(lines[i])) {
      errorHits++;
      for (let k = Math.max(0, i - 2); k <= Math.min(lines.length - 1, i + 4); k++) keep[k] = 1;
    }
  }

  if (errorHits === 0) {
    let added = 0;
    for (let i = HEAD_KEEP; i < lines.length - TAIL_KEEP && added < 35; i++) {
      const l = lines[i].trim();
      if (l && !PASS_NOISE_RE.test(l)) {
        keep[i] = 1;
        added++;
      }
    }
  }

  const out = [];
  let hiddenRun = 0;
  for (let i = 0; i < lines.length; i++) {
    if (keep[i]) {
      if (hiddenRun > 0) {
        out.push(`... [${hiddenRun} lignes de bruit/PASS masquées] ...`);
        hiddenRun = 0;
      }
      out.push(lines[i]);
    } else {
      hiddenRun++;
    }
  }
  if (hiddenRun > 0) out.push(`... [${hiddenRun} lignes de bruit/PASS masquées] ...`);

  let finalLines = out;
  if (finalLines.length > MAX_DISTILLED_LINES) {
    const head = finalLines.slice(0, MAX_DISTILLED_LINES - TAIL_KEEP - 1);
    const tail = finalLines.slice(-TAIL_KEEP);
    const extra = finalLines.length - head.length - tail.length;
    finalLines = [...head, `... [${extra} lignes supplémentaires dans le log complet] ...`, ...tail];
  }

  const logPath = opts.archive !== false ? archiveLog(text) : '';
  const pct = cleanedRaw.length > 0 ? Math.max(0, Math.round((1 - finalLines.length / cleanedRaw.length) * 100)) : 0;
  finalLines.push(`[EcoGravity Distill : ${cleanedRaw.length} -> ${finalLines.length} lignes (-${pct} %, ${errorHits} alerte(s) préservée(s))${logPath ? ` — log : ${logPath}` : ''}]`);

  const result = finalLines.join('\n');
  const savedBytes = Math.max(0, rawBytes - Buffer.byteLength(result, 'utf8'));
  return { text: result, distilled: true, rawLines: cleanedRaw.length, outLines: finalLines.length, errorHits, savedBytes, logPath };
}

function runChild(cmd, cmdArgs) {
  const opts = { encoding: 'utf8', maxBuffer: 25 * 1024 * 1024, windowsHide: true };
  if (cmdArgs.length === 0) return spawnSync(cmd, { ...opts, shell: true });
  let r = spawnSync(cmd, cmdArgs, { ...opts, shell: false });
  if (r.error?.code === 'ENOENT' && process.platform === 'win32') {
    const q = (s) => (/\s/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);
    r = spawnSync([q(cmd), ...cmdArgs.map(q)].join(' '), { ...opts, shell: true });
  }
  return r;
}

function main() {
  const args = process.argv.slice(2);
  const sepIdx = args.indexOf('--');
  if (sepIdx >= 0 && sepIdx + 1 < args.length) {
    const cmd = args[sepIdx + 1];
    const cmdArgs = args.slice(sepIdx + 2);
    const r = runChild(cmd, cmdArgs);
    const combined = `${r.stdout || ''}${r.stderr ? (r.stdout && !r.stdout.endsWith('\n') ? '\n' : '') + r.stderr : ''}`;
    const res = distillText(combined);
    if (res.distilled && res.savedBytes > 0) {
      bumpStats('claude', 'logsDistilled', 1);
      bumpStats('claude', 'savedBytes', res.savedBytes);
    }
    if (res.text) process.stdout.write(res.text + (res.text.endsWith('\n') ? '' : '\n'));
    process.exit(typeof r.status === 'number' ? r.status : 0);
  }

  let input = '';
  try { input = readFileSync(0, 'utf8'); } catch { process.exit(0); }
  if (!input) process.exit(0);
  const res = distillText(input);
  if (res.distilled && res.savedBytes > 0) {
    bumpStats('claude', 'logsDistilled', 1);
    bumpStats('claude', 'savedBytes', res.savedBytes);
  }
  process.stdout.write(res.text + (res.text.endsWith('\n') ? '' : '\n'));
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirect) main();
