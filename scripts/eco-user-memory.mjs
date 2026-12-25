#!/usr/bin/env node
// EcoGravity — eco-user-memory.mjs
// Hook SessionStart + PreInvocation + Stop :
// Mémoire utilisateur simplifiée façon ChatGPT (prénom, ton, souvenirs unifiés,
// résumé grandissant multi-discussions auto-alimenté en fin de tour)
// + auto-apprentissage passif sécurisé (anti-secrets) + rappel Memory MCP si configuré.

import {
  readFileSync, writeFileSync, renameSync, mkdirSync, existsSync,
  openSync, readSync, closeSync, statSync
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_MEMORIES = 30;
const MAX_RECENT_THREADS = 10;
const MAX_SUMMARY_CHARS = 1400;
const MAX_PROMPT_CHARS = 1600;
const STOP_TAIL_BYTES = 128 * 1024;

const GUARD_DIR = join(homedir(), ".gemini", "autocompact");
const BRAIN_DIR = join(homedir(), ".gemini", "antigravity", "brain");
const DATA_DIR = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
const ADDONS_FILE = join(DATA_DIR, "addons.json");
const USER_MEM_FILE = join(DATA_DIR, "user-memory.json");
const PLUGIN_MCP_FILE = resolve(homedir(), ".gemini", "config", "plugins", "autocompact", "mcp_config.json");

export const TONE_PRESETS = {
  direct: "Tutoiement naturel, direct et humain. Zéro formule corporate ou obséquieuse (pas de « Bien sûr ! », « N'hésitez pas »).",
  pote: "Ton décontracté et complice comme un pote dev compétent : tutoiement, franc-parler, simple et efficace.",
  pro: "Professionnel mais détendu et clair : tutoiement ou neutralité sobre, sans jargon ni lourdeur.",
  custom: ""
};

export const DEFAULT_USER_MEMORY = {
  name: "",
  tone: "direct",
  customTone: "",
  memories: [],
  projectSummary: "",
  summaryAuto: true,
  recentThreads: [],
  autoLearn: true,
  updatedAt: 0
};

function readJson(p, fallback) {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; }
}

function writeAtomic(p, data) {
  mkdirSync(resolve(p, ".."), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  renameSync(tmp, p);
}

export function hasSensitiveData(text) {
  const s = String(text || "");
  if (/(token|secret|password|passwd|mot\s+de\s+passe|apikey|api_key|cl[eé]\s+api|authorization|bearer|csrf|ghp_|gho_|github_pat_|sk-[a-z0-9]|AIza|shpat_|--password)/i.test(s)) {
    return true;
  }
  if (/[A-Za-z0-9+/=_-]{32,}/.test(s)) return true;
  return false;
}

function cleanLine(str, maxLen = 180) {
  return String(str || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s:.,;–—-]+|[\s.,;–—-]+$/g, "")
    .trim()
    .slice(0, maxLen);
}

function cleanMemoryList(arr, max = MAX_MEMORIES) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const s = String(item || "").replace(/\s+/g, " ").trim().slice(0, 180);
    if (!s || hasSensitiveData(s)) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

function cleanRecentThreads(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || "").trim();
    const project = cleanLine(item.project || "Général", 40) || "Général";
    const title = cleanLine(item.title || "", 80);
    const summary = cleanLine(item.summary || "", 260);
    const at = Number(item.at) || 0;
    if (!summary || hasSensitiveData(summary)) continue;
    const key = id && ID_RE.test(id) ? id.toLowerCase() : `${project.toLowerCase()}|${summary.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: id && ID_RE.test(id) ? id : "", project, title, summary, at });
    if (out.length >= MAX_RECENT_THREADS) break;
  }
  return out;
}

export function synthesizeGrowingSummary(recentThreads) {
  const list = cleanRecentThreads(recentThreads).slice(0, 4);
  if (!list.length) return "";
  const lines = list.map(t => {
    const head = t.project && t.project !== "Général" ? `[${t.project}] ` : "";
    const ttl = t.title ? `${t.title} — ` : "";
    return `• ${head}${ttl}${t.summary}`;
  });
  return lines.join("\n").slice(0, MAX_SUMMARY_CHARS);
}

export function normalizeUserMemory(raw) {
  const d = raw && typeof raw === "object" ? raw : {};
  const tone = Object.prototype.hasOwnProperty.call(TONE_PRESETS, d.tone) ? d.tone : "direct";

  let rawMemories = Array.isArray(d.memories) ? d.memories : null;
  if (rawMemories === null && (Array.isArray(d.goals) || Array.isArray(d.facts))) {
    const migratedGoals = (Array.isArray(d.goals) ? d.goals : [])
      .map(g => {
        const s = String(g || "").replace(/\s+/g, " ").trim();
        if (!s) return "";
        return /^objectif\b/i.test(s) ? s : `Objectif : ${s}`;
      })
      .filter(Boolean);
    const migratedFacts = Array.isArray(d.facts) ? d.facts : [];
    rawMemories = [...migratedGoals, ...migratedFacts];
  }

  const recentThreads = cleanRecentThreads(d.recentThreads);
  const summaryAuto = d.summaryAuto !== false;
  let projectSummary = String(d.projectSummary || "").replace(/\r\n/g, "\n").trim().slice(0, MAX_SUMMARY_CHARS);
  if (projectSummary && hasSensitiveData(projectSummary)) projectSummary = "";
  if (!projectSummary && summaryAuto && recentThreads.length) {
    projectSummary = synthesizeGrowingSummary(recentThreads);
  }

  return {
    name: String(d.name || "").replace(/\s+/g, " ").trim().slice(0, 40),
    tone,
    customTone: String(d.customTone || "").replace(/\s+/g, " ").trim().slice(0, 240),
    memories: cleanMemoryList(rawMemories || [], MAX_MEMORIES),
    projectSummary,
    summaryAuto,
    recentThreads,
    autoLearn: d.autoLearn !== false,
    updatedAt: Number(d.updatedAt) || 0
  };
}

export function upsertThreadSummary(currentMem, entry) {
  const base = normalizeUserMemory(currentMem);
  if (!entry || typeof entry !== "object") return { changed: false, next: base };
  const id = typeof entry.id === "string" && ID_RE.test(entry.id) ? entry.id : "";
  const project = cleanLine(entry.project || "Général", 40) || "Général";
  const title = cleanLine(entry.title || "", 80);
  const summary = cleanLine(entry.summary || "", 260);
  if (!summary || hasSensitiveData(summary)) return { changed: false, next: base };

  const at = Number(entry.at) || Date.now();
  const prevIdx = id ? base.recentThreads.findIndex(t => t.id.toLowerCase() === id.toLowerCase()) : -1;
  const prev = prevIdx >= 0 ? base.recentThreads[prevIdx] : null;
  if (prev && prev.summary === summary && prev.title === title && prev.project === project) {
    return { changed: false, next: base };
  }

  const nextEntry = { id, project, title, summary, at };
  const rest = base.recentThreads.filter((_, i) => i !== prevIdx);
  const recentThreads = [nextEntry, ...rest].slice(0, MAX_RECENT_THREADS);
  const projectSummary = base.summaryAuto !== false
    ? synthesizeGrowingSummary(recentThreads)
    : base.projectSummary;

  return {
    changed: true,
    next: {
      ...base,
      recentThreads,
      projectSummary,
      updatedAt: at
    }
  };
}

export function extractAutoMemory(rawInput, currentMem) {
  const text = String(rawInput || "").trim();
  const base = normalizeUserMemory(currentMem);
  if (!text || text.length > 2500 || base.autoLearn === false) {
    return { changed: false, next: base, learned: [] };
  }

  const stripped = text.replace(/```[\s\S]*?```/g, " ").trim();
  if (!stripped) return { changed: false, next: base, learned: [] };

  let changed = false;
  const learned = [];
  const next = {
    ...base,
    memories: [...base.memories]
  };

  // 1. Prénom / pseudo
  const nameMatch = stripped.match(/(?:^|[\s,.!?])(?:je\s+m'appelle|appelle[\s-]moi|mon\s+pr[eé]nom\s+(?:est|c'est))\s+([A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'-]{1,24})\b/i);
  if (nameMatch) {
    const candidate = nameMatch[1].trim();
    const blocked = /^(un|une|le|la|les|pas|plus|rien|personne|moi|toi|comment|quoi|tout|rien)$/i;
    if (!blocked.test(candidate) && !hasSensitiveData(candidate) && candidate.toLowerCase() !== next.name.toLowerCase()) {
      next.name = candidate;
      changed = true;
      learned.push(`prénom : ${candidate}`);
    }
  }

  // 2. Objectifs explicites → ajoutés dans memories
  const goalRe = /\bmon\s+objectif(?:\s+(?:principal|actuel|du\s+moment|en\s+cours))?\s*(?:est(?:\s+de)?|c'est(?:\s+de)?|:)\s*((?:[^.!?\n]|\.(?=\d)){6,140})/gi;
  let gm;
  while ((gm = goalRe.exec(stripped)) !== null) {
    const rawG = cleanLine(gm[1], 140);
    if (!rawG || hasSensitiveData(rawG)) continue;
    const item = /^objectif\b/i.test(rawG) ? rawG : `Objectif : ${rawG}`;
    if (!next.memories.some(x => x.toLowerCase() === item.toLowerCase())) {
      next.memories = [item, ...next.memories].slice(0, MAX_MEMORIES);
      changed = true;
      learned.push(item);
    }
  }

  // 3. Souvenirs explicites ("retiens que...", "souviens-toi que...", "oublie pas que...", "note que...")
  const factRe = /\b(?:retiens|souviens[\s-]toi|n'oublie\s+pas|oublie\s+pas|note(?:\s+bien)?|garde\s+en\s+t[eê]te)\s+que\s+((?:[^.!?\n]|\.(?=\d)){6,150})/gi;
  let fm;
  while ((fm = factRe.exec(stripped)) !== null) {
    const f = cleanLine(fm[1], 150);
    if (!f || hasSensitiveData(f)) continue;
    if (!next.memories.some(x => x.toLowerCase() === f.toLowerCase())) {
      next.memories = [f, ...next.memories].slice(0, MAX_MEMORIES);
      changed = true;
      learned.push(f);
    }
  }

  if (changed) next.updatedAt = Date.now();
  return { changed, next, learned };
}

export function formatUserMemoryPrompt(mem, hasMcpMemory = false) {
  const m = normalizeUserMemory(mem);
  const lines = [];
  if (m.name) lines.push(`Utilisateur : ${m.name} (utilise son prénom naturellement quand c'est pertinent).`);

  const toneText = m.tone === "custom" ? (m.customTone || TONE_PRESETS.direct) : (TONE_PRESETS[m.tone] || TONE_PRESETS.direct);
  if (toneText) lines.push(`Ton : ${toneText}`);

  const summary = m.projectSummary || synthesizeGrowingSummary(m.recentThreads.slice(0, 3));
  if (summary) {
    lines.push(`Reprise rapide / Résumé en cours :\n${summary.slice(0, 680)}`);
  }

  if (m.memories.length > 0) {
    const slice = m.memories.slice(0, 10);
    lines.push(`Mémoires enregistrées :\n${slice.map(f => `- ${f}`).join("\n")}`);
  }

  if (hasMcpMemory) {
    lines.push("Outil mémoire long terme : le serveur MCP `memory` est actif — utilise-le pour enregistrer et retrouver les préférences, personnes, objectifs et décisions durables entre les sessions.");
  }
  return lines.join("\n").slice(0, MAX_PROMPT_CHARS);
}

function isMemoryMcpActive() {
  if (!existsSync(PLUGIN_MCP_FILE)) return false;
  const mcp = readJson(PLUGIN_MCP_FILE, null);
  return Boolean(mcp?.mcpServers?.memory);
}

function stripTags(text) {
  let s = String(text || "");
  const reqMatch = s.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) s = reqMatch[1];
  s = s.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, " ");
  s = s.replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, " ");
  s = s.replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, " ");
  s = s.replace(/```[\s\S]*?```/g, " ");
  return cleanLine(s, 180);
}

function firstSentences(text, maxLen = 170) {
  const s = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#*_`>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  const match = s.match(/^(.{20,170}?[.!?])(?:\s|$)/);
  if (match) return cleanLine(match[1], maxLen);
  return cleanLine(s, maxLen);
}

function readTranscriptTail(filePath, maxBytes = STOP_TAIL_BYTES) {
  if (!existsSync(filePath)) return "";
  let fd = -1;
  try {
    const st = statSync(filePath);
    if (!st.size) return "";
    const len = Math.min(st.size, maxBytes);
    const start = Math.max(0, st.size - len);
    const buf = Buffer.allocUnsafe(len);
    fd = openSync(filePath, "r");
    const read = readSync(fd, buf, 0, len, start);
    let text = buf.subarray(0, read).toString("utf8");
    if (start > 0) {
      const nl = text.indexOf("\n");
      if (nl >= 0) text = text.slice(nl + 1);
    }
    return text;
  } catch {
    return "";
  } finally {
    if (fd >= 0) { try { closeSync(fd); } catch { } }
  }
}

function extractLastTurnSummary(conversationId) {
  const p = join(BRAIN_DIR, conversationId, ".system_generated", "logs", "transcript.jsonl");
  const tail = readTranscriptTail(p);
  if (!tail) return null;

  const lines = tail.split(/\r?\n/);
  let lastUser = "";
  let lastReply = "";
  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i].trim();
    if (!raw) continue;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    if (!lastReply && obj?.type === "PLANNER_RESPONSE" && typeof obj.content === "string" && obj.content.trim()) {
      lastReply = firstSentences(obj.content, 140);
    }
    if (!lastUser && obj?.type === "USER_INPUT" && typeof obj.content === "string") {
      const cleaned = stripTags(obj.content);
      if (cleaned && !/^\/compact\b/i.test(cleaned) && cleaned.length >= 18) {
        lastUser = cleanLine(cleaned, 110);
      }
    }
    if (lastUser && lastReply) break;
  }

  if (!lastUser) return null;
  if (hasSensitiveData(lastUser) || (lastReply && hasSensitiveData(lastReply))) return null;
  const summary = lastReply ? `${lastUser} → ${lastReply}` : lastUser;
  return { title: lastUser.slice(0, 60), summary: cleanLine(summary, 240) };
}

function detectProjectName(e) {
  const ws = (Array.isArray(e?.workspacePaths) && e.workspacePaths[0]) || "";
  if (!ws || !existsSync(ws)) return "Général";
  const norm = resolve(ws).toLowerCase();
  const home = resolve(homedir()).toLowerCase();
  if (norm === home || /^[a-z]:\\?$/i.test(norm) || norm.includes("\\.gemini\\antigravity\\brain\\")) {
    return "Général";
  }
  return cleanLine(basename(ws), 40) || "Général";
}

function emptyOut() {
  process.stdout.write("{}");
  process.exit(0);
}

function main() {
  try {
    const addons = readJson(ADDONS_FILE, {}) || {};
    if (!addons?.userMemory?.enabled) emptyOut();

    const raw = readFileSync(0, "utf8");
    if (!raw || !raw.trim()) emptyOut();
    const e = JSON.parse(raw);
    const eventName = String(e.hookEventName || "");
    const id = typeof e.conversationId === "string" && ID_RE.test(e.conversationId) ? e.conversationId : "";
    const mem = normalizeUserMemory(readJson(USER_MEM_FILE, DEFAULT_USER_MEMORY));
    const hasMcp = isMemoryMcpActive();

    if (eventName === "SessionStart") {
      const msg = formatUserMemoryPrompt(mem, hasMcp);
      if (!msg) emptyOut();
      process.stdout.write(JSON.stringify({
        injectSteps: [{ systemMessage: { systemMessage: msg } }]
      }));
      return;
    }

    if (eventName === "Stop") {
      if (mem.autoLearn === false) emptyOut();
      if (!id) emptyOut();
      if (e.rootConversationId && id !== e.rootConversationId) emptyOut();
      if (["USER_CANCELED", "ERROR"].includes(String(e.terminationReason || ""))) emptyOut();
      const turn = extractLastTurnSummary(id);
      if (!turn) emptyOut();
      const project = detectProjectName(e);
      const res = upsertThreadSummary(mem, {
        id,
        project,
        title: turn.title,
        summary: turn.summary,
        at: Date.now()
      });
      if (res.changed) {
        try { writeAtomic(USER_MEM_FILE, res.next); } catch { }
      }
      emptyOut();
    }

    if (eventName !== "PreInvocation") emptyOut();
    if (Number(e.invocationNum || 0) !== 0) emptyOut();

    // Auto-apprentissage passif sur le message utilisateur courant
    const userInput = String(e.lastUserInput || "").trim();
    const learnedRes = extractAutoMemory(userInput, mem);
    const effectiveMem = learnedRes.changed ? learnedRes.next : mem;
    if (learnedRes.changed) {
      try { writeAtomic(USER_MEM_FILE, effectiveMem); } catch { }
    }

    // Déduplication par conversationId (réinjecte si on vient d'apprendre un élément)
    const markerPath = id ? join(GUARD_DIR, `usermem-${id}.json`) : "";
    const marker = markerPath ? (readJson(markerPath, {}) || {}) : {};
    if (marker.injected && !learnedRes.changed) emptyOut();

    const msg = formatUserMemoryPrompt(effectiveMem, hasMcp);
    if (!msg) emptyOut();

    if (markerPath) {
      try { writeAtomic(markerPath, { injected: true, at: Date.now() }); } catch { }
    }

    const extra = learnedRes.changed && learnedRes.learned.length
      ? `\n(Nouvel élément mémorisé à l'instant : ${learnedRes.learned.join(", ")}.)`
      : "";

    process.stdout.write(JSON.stringify({
      injectSteps: [{ systemMessage: { systemMessage: msg + extra } }],
      terminationBehavior: ""
    }));
  } catch {
    process.stdout.write("{}");
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirectRun) main();
