// Garde-fou AutoCompact : hooks PreInvocation + Stop d'Antigravity.
// Entrée  : %LOCALAPPDATA%\AutoCompact-AG\settings.json  {"enabled":true,"threshold":50,"notify":true}
//           ~/.gemini/autocompact/tokens.json  {"<conversationId>": {"used": 0, "max": 512000}}  (écrit par le module)
// Sortie  : ~/.gemini/autocompact/pending-<id>.json  {"prompt": "/compact ..."}  (à envoyer par le module)
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const MARGE = 0.05;     // pendant une tâche : coupe à PLAFOND - MARGE
const RESERVE = 0.15;   // entre deux tâches : réserve tant qu'il n'y a pas d'historique
const REPRISE = '/compact Reprends la tâche en cours là où elle a été interrompue. Garde la demande initiale, le plan, les fichiers modifiés, les erreurs rencontrées et ce qui reste à faire.';
const ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

const dir = join(homedir(), '.gemini', 'autocompact');
const cfgFile = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'AutoCompact-AG', 'settings.json');
const read = (file, fallback) => { try { return JSON.parse(readFileSync(join(dir, file), 'utf8')); } catch { return fallback; } };
const write = (file, data) => {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, file);
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(data));
  renameSync(temp, target);
};
const clearReadCache = (id) => {
  for (const f of [`read-cache-${id}.json`, `outline-${id}.json`]) {
    try { const p = join(dir, f); if (existsSync(p)) unlinkSync(p); } catch { }
  }
};
const readConfig = () => { try { return JSON.parse(readFileSync(cfgFile, 'utf8')); } catch { return null; } };

function run(e) {
  const cfg = readConfig();
  if (cfg?.enabled === false) return {};                               // respecte le switch ON/OFF
  const id = e.conversationId;
  if (typeof id !== 'string' || !ID.test(id)) return {};               // jamais de nom de fichier non validé
  if (e.rootConversationId && id !== e.rootConversationId) return {};   // ignore les sous-agents
  const plafond = (typeof cfg?.threshold === 'number' && cfg.threshold > 0 && cfg.threshold <= 100) ? cfg.threshold / 100 : 0.50;
  const t = read('tokens.json', {})[id];
  if (!t?.used || !t?.max) return {};                                   // pas de mesure : ne rien faire
  const s = read(`state-${id}.json`, { growth: [] });
  const ratio = t.used / t.max;
  let out = {};

  if (e.hookEventName === 'PreInvocation') {
    if (s.floor === 1 && existsSync(join(dir, `pending-${id}.json`))) delete s.floor;
    if (s.lastRatio !== undefined && ratio < s.lastRatio - 0.15) {
      s.start = ratio;
      s.resume = false;
      if (s.floor !== undefined) s.floor = ratio;
      clearReadCache(id);
    }
    if (s.floor !== undefined) s.floor = Math.min(s.floor, ratio);      // plus bas niveau depuis la compaction
    if (e.invocationNum === 0) { s.start = ratio; s.resume = false; }
    else {
      const assezDeNouveau = s.floor === undefined || ratio >= s.floor + MARGE;  // anti-boucle
      if (ratio >= plafond - MARGE && assezDeNouveau) { s.resume = true; out = { terminationBehavior: 'terminate' }; }
    }
  }

  if (e.hookEventName === 'Stop') {
    const annule = ['USER_CANCELED', 'ERROR'].includes(e.terminationReason);
    if (s.resume && !annule) {
      write(`pending-${id}.json`, { prompt: REPRISE });
      clearReadCache(id);
      s.floor = 1;
    } else if (!annule && e.terminationReason !== 'TERMINAL_CUSTOM_HOOK') {
      if (s.start !== undefined && ratio > s.start) s.growth = [...s.growth, ratio - s.start].slice(-10);
      const tri = [...s.growth].sort((a, b) => a - b);
      const reserve = tri.length >= 3 ? Math.min(0.25, Math.max(0.10, tri[Math.floor(0.8 * (tri.length - 1))])) : RESERVE;
      if (ratio >= plafond - reserve) { write(`pending-${id}.json`, { prompt: '/compact' }); clearReadCache(id); delete s.floor; }
    }
    s.resume = false;
  }

  s.lastRatio = ratio;
  write(`state-${id}.json`, s);
  return out;
}

let result = {};
try { result = run(JSON.parse(readFileSync(0, 'utf8'))); } catch (err) { console.error(err.message); }
process.stdout.write(JSON.stringify(result));
