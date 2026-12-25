#!/usr/bin/env node
// EcoGravity — eco-user-memory.mjs
// Hook SessionStart + PreInvocation : mémoire utilisateur locale (prénom, ton naturel, objectifs, faits clés)
// + auto-apprentissage passif sécurisé (anti-secrets) + rappel Memory MCP si configuré.

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_GOALS = 8;
const MAX_FACTS = 30;
const GUARD_DIR = join(homedir(), ".gemini", "autocompact");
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
  goals: [],
  facts: [],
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

export function normalizeUserMemory(raw) {
  const d = raw && typeof raw === "object" ? raw : {};
  const tone = Object.prototype.hasOwnProperty.call(TONE_PRESETS, d.tone) ? d.tone : "direct";
  const cleanList = (arr, max) => {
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
  };
  return {
    name: String(d.name || "").replace(/\s+/g, " ").trim().slice(0, 40),
    tone,
    customTone: String(d.customTone || "").replace(/\s+/g, " ").trim().slice(0, 240),
    goals: cleanList(d.goals, MAX_GOALS),
    facts: cleanList(d.facts, MAX_FACTS),
    autoLearn: d.autoLearn !== false,
    updatedAt: Number(d.updatedAt) || 0
  };
}

function cleanClause(str, maxLen = 140) {
  return String(str || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s:.,;–—-]+|[\s.,;–—-]+$/g, "")
    .trim()
    .slice(0, maxLen);
}

export function extractAutoMemory(rawInput, currentMem) {
  const text = String(rawInput || "").trim();
  const base = normalizeUserMemory(currentMem);
  if (!text || text.length > 2500 || base.autoLearn === false) {
    return { changed: false, next: base, learned: [] };
  }

  // Retirer les blocs de code pour éviter les faux positifs
  const stripped = text.replace(/```[\s\S]*?```/g, " ").trim();
  if (!stripped) return { changed: false, next: base, learned: [] };

  let changed = false;
  const learned = [];
  const next = {
    ...base,
    goals: [...base.goals],
    facts: [...base.facts]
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

  // 2. Objectifs explicites
  const goalRe = /\bmon\s+objectif(?:\s+(?:principal|actuel|du\s+moment|en\s+cours))?\s*(?:est(?:\s+de)?|c'est(?:\s+de)?|:)\s*([^\n.!?]{6,140})/gi;
  let gm;
  while ((gm = goalRe.exec(stripped)) !== null) {
    const g = cleanClause(gm[1], 140);
    if (!g || hasSensitiveData(g)) continue;
    if (!next.goals.some(x => x.toLowerCase() === g.toLowerCase())) {
      next.goals = [g, ...next.goals].slice(0, MAX_GOALS);
      changed = true;
      learned.push(`objectif : ${g}`);
    }
  }

  // 3. Faits explicites ("retiens que...", "souviens-toi que...", "oublie pas que...", "note que...")
  const factRe = /\b(?:retiens|souviens[\s-]toi|n'oublie\s+pas|oublie\s+pas|note(?:\s+bien)?|garde\s+en\s+t[eê]te)\s+que\s+([^\n.!?]{6,150})/gi;
  let fm;
  while ((fm = factRe.exec(stripped)) !== null) {
    const f = cleanClause(fm[1], 150);
    if (!f || hasSensitiveData(f)) continue;
    if (!next.facts.some(x => x.toLowerCase() === f.toLowerCase())) {
      next.facts = [f, ...next.facts].slice(0, MAX_FACTS);
      changed = true;
      learned.push(`souvenir : ${f}`);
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

  if (m.goals.length > 0) {
    lines.push(`Objectifs en cours : ${m.goals.slice(0, 5).map(g => `« ${g} »`).join(" · ")}.`);
  }
  if (m.facts.length > 0) {
    const slice = m.facts.slice(0, 8);
    lines.push(`Mémoire utilisateur :\n${slice.map(f => `- ${f}`).join("\n")}`);
  }
  if (hasMcpMemory) {
    lines.push("Outil mémoire long terme : le serveur MCP `memory` est actif — utilise-le pour enregistrer et retrouver les préférences, personnes, objectifs et décisions durables entre les sessions.");
  }
  return lines.join("\n").slice(0, 1200);
}

function isMemoryMcpActive() {
  if (!existsSync(PLUGIN_MCP_FILE)) return false;
  const mcp = readJson(PLUGIN_MCP_FILE, null);
  return Boolean(mcp?.mcpServers?.memory);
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

    if (eventName !== "PreInvocation") emptyOut();
    if (Number(e.invocationNum || 0) !== 0) emptyOut();

    // Auto-apprentissage passif sur le message utilisateur courant
    const userInput = String(e.lastUserInput || "").trim();
    const learnedRes = extractAutoMemory(userInput, mem);
    const effectiveMem = learnedRes.changed ? learnedRes.next : mem;
    if (learnedRes.changed) {
      try { writeAtomic(USER_MEM_FILE, effectiveMem); } catch { }
    }

    // Déduplication par conversationId (réinjecte tout de même si on vient d'apprendre un élément)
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
