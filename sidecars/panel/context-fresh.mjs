#!/usr/bin/env node
// EcoGravity — context-fresh.mjs
// Moteur du module facultatif Contexte Frais :
// - Détection automatique de la taille du contexte (4 paliers couleur)
// - Synthèse propre & sans secrets d'une conversation depuis transcript.jsonl
// - Création d'une nouvelle conversation Antigravity (ConversationService ou AutoCompact.exe --create-conversation)

import { execFile } from "node:child_process";
import {
  readFileSync, writeFileSync, existsSync, readdirSync, statSync,
  openSync, readSync, closeSync, unlinkSync
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const defaultExe = resolve(here, "../../AutoCompact.exe");

const ID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_TAIL_BYTES = 512 * 1024;
const MAX_PROMPT_CHARS = 4200;

const HOME = homedir();
const GUARD_DIR = join(HOME, ".gemini", "autocompact");
const BRAIN_DIR = join(HOME, ".gemini", "antigravity", "brain");
const TOKENS_FILE = join(GUARD_DIR, "tokens.json");
const THREADS_META_FILE = join(GUARD_DIR, "threads-meta.json");

function readJson(p, fallback) {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; }
}

export function sanitizeSummaryText(text) {
  let s = String(text || "");
  s = s.replace(/\b(ghp_|gho_|github_pat_|sk-|AIza|shpat_)[A-Za-z0-9_-]{8,}\b/g, "[masqué]");
  s = s.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [masqué]");
  s = s.replace(/\b(token|secret|password|passwd|apikey|api_key|csrf)\s*[:=]\s*["']?[^\s"'&,;]{4,}["']?/gi, "$1=[masqué]");
  s = s.replace(/\b[A-Za-z0-9+/=_-]{36,}\b/g, (m) => {
    if (/[\\/]/.test(m)) return m;
    return "[masqué]";
  });
  return s;
}

export function computeFreshRecommendation(used, max, transcriptBytes = 0) {
  const u = Number(used) || 0;
  const m = Number(max) || 0;
  let pct = 0;
  let estimated = false;

  if (m > 0 && u > 0) {
    pct = Math.min(100, Math.round((u * 1000) / m) / 10);
  } else if (transcriptBytes > 0) {
    estimated = true;
    pct = Math.min(95, Math.round((transcriptBytes / 4 / 512000) * 100));
  }

  let rec;
  if (pct < 40) {
    rec = {
      level: "fresh",
      color: "#4caf78",
      label: "Contexte léger",
      badge: "Frais",
      hint: "Pas besoin pour l'instant, le contexte est encore propre.",
      cta: "Créer une nouvelle discussion"
    };
  } else if (pct < 60) {
    rec = {
      level: "moderate",
      color: "#c9a84c",
      label: "Optionnel",
      badge: "Modéré",
      hint: "Tu peux continuer tranquillement ou repartir à neuf quand tu veux.",
      cta: "Repartir sur un contexte frais"
    };
  } else if (pct < 80) {
    rec = {
      level: "recommended",
      color: "#e08a3c",
      label: "Recommandé",
      badge: "Recommandé",
      hint: "Le contexte grossit : repartir à neuf garde des réponses rapides et nettes.",
      cta: "Passer en contexte frais"
    };
  } else {
    rec = {
      level: "urgent",
      color: "#e05a5a",
      label: "Fortement conseillé",
      badge: "Critique",
      hint: "Contexte saturé : crée une nouvelle discussion avec résumé maintenant.",
      cta: "Contexte frais maintenant"
    };
  }

  return { ...rec, pct, used: u, max: m, estimated };
}

function transcriptPathFor(id) {
  return join(BRAIN_DIR, id, ".system_generated", "logs", "transcript.jsonl");
}

function getFileSize(p) {
  try { return statSync(p).size; } catch { return 0; }
}

function getFileMtime(p) {
  try { return statSync(p).mtimeMs; } catch { return 0; }
}

function readTranscriptTail(filePath, maxBytes = MAX_TAIL_BYTES) {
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

function cleanUserText(raw) {
  let s = String(raw || "");
  const reqMatch = s.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) s = reqMatch[1];
  s = s.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, " ");
  s = s.replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, " ");
  s = s.replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, " ");
  return sanitizeSummaryText(s).replace(/\s+/g, " ").trim();
}

function cleanAssistantText(raw, maxLen = 380) {
  const s = sanitizeSummaryText(raw)
    .replace(/```[\s\S]*?```/g, " [bloc de code] ")
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > maxLen ? s.slice(0, maxLen - 1).trimEnd() + "…" : s;
}

function extractEditedFiles(toolCalls) {
  if (!Array.isArray(toolCalls)) return [];
  const files = [];
  for (const tc of toolCalls) {
    const name = String(tc?.name || "");
    if (name !== "edit_file" && name !== "write_file") continue;
    const args = tc?.args || tc?.arguments || tc?.input || {};
    const p = args?.Path || args?.path || "";
    if (typeof p === "string" && p.trim()) {
      files.push(p.trim());
    }
  }
  return files;
}

export function listConversationsForFresh() {
  const tokens = readJson(TOKENS_FILE, {}) || {};
  const metaFile = readJson(THREADS_META_FILE, {}) || {};
  const metaList = Array.isArray(metaFile.threads) ? metaFile.threads : [];

  const byId = new Map();

  for (const item of metaList) {
    const id = String(item?.id || "");
    if (!ID_RE.test(id)) continue;
    const tp = transcriptPathFor(id);
    const tBytes = getFileSize(tp);
    const tk = tokens[id] || {};
    const used = Number(item.used) || Number(tk.used) || 0;
    const max = Number(item.max) || Number(tk.max) || 0;
    const updatedAt = Number(item.updatedAt) || getFileMtime(tp) || 0;
    byId.set(id, {
      id,
      shortId: id.slice(0, 8),
      title: String(item.title || "").trim() || `Discussion ${id.slice(0, 8)}`,
      projectId: String(item.projectId || ""),
      environmentId: String(item.environmentId || ""),
      state: String(item.state || ""),
      updatedAt,
      used,
      max,
      hasTranscript: tBytes > 0,
      transcriptBytes: tBytes,
      recommendation: computeFreshRecommendation(used, max, tBytes)
    });
  }

  for (const [id, tk] of Object.entries(tokens)) {
    if (!ID_RE.test(id) || byId.has(id)) continue;
    const tp = transcriptPathFor(id);
    const tBytes = getFileSize(tp);
    const used = Number(tk?.used) || 0;
    const max = Number(tk?.max) || 0;
    const updatedAt = getFileMtime(tp) || 0;
    byId.set(id, {
      id,
      shortId: id.slice(0, 8),
      title: `Discussion ${id.slice(0, 8)}`,
      projectId: "",
      environmentId: "",
      state: "",
      updatedAt,
      used,
      max,
      hasTranscript: tBytes > 0,
      transcriptBytes: tBytes,
      recommendation: computeFreshRecommendation(used, max, tBytes)
    });
  }

  try {
    if (existsSync(BRAIN_DIR)) {
      const dirs = readdirSync(BRAIN_DIR, { withFileTypes: true });
      for (const d of dirs) {
        if (!d.isDirectory() || !ID_RE.test(d.name) || byId.has(d.name)) continue;
        const tp = transcriptPathFor(d.name);
        const tBytes = getFileSize(tp);
        if (tBytes <= 0) continue;
        byId.set(d.name, {
          id: d.name,
          shortId: d.name.slice(0, 8),
          title: `Discussion ${d.name.slice(0, 8)}`,
          projectId: "",
          environmentId: "",
          state: "",
          updatedAt: getFileMtime(tp),
          used: 0,
          max: 0,
          hasTranscript: true,
          transcriptBytes: tBytes,
          recommendation: computeFreshRecommendation(0, 0, tBytes)
        });
      }
    }
  } catch { }

  return Array.from(byId.values())
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 12);
}

export function buildConversationSummary(conversationId, options = {}) {
  const id = String(conversationId || "").trim();
  if (!ID_RE.test(id)) throw new Error("Identifiant de conversation invalide.");

  const tokens = readJson(TOKENS_FILE, {}) || {};
  const metaFile = readJson(THREADS_META_FILE, {}) || {};
  const metaList = Array.isArray(metaFile.threads) ? metaFile.threads : [];
  const meta = metaList.find(t => String(t?.id || "").toLowerCase() === id.toLowerCase()) || null;
  const tk = tokens[id] || {};
  const used = Number(meta?.used) || Number(tk?.used) || 0;
  const max = Number(meta?.max) || Number(tk?.max) || 0;

  const tp = transcriptPathFor(id);
  const tBytes = getFileSize(tp);
  const tail = readTranscriptTail(tp, MAX_TAIL_BYTES);
  const lines = tail ? tail.split(/\r?\n/) : [];

  let lastCheckpoint = "";
  let lastCheckpointIdx = -1;
  const userMsgs = [];
  const assistantMsgs = [];
  const editedSet = new Set();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    if (obj?.type === "CHECKPOINT" && typeof obj.content === "string" && obj.content.trim()) {
      lastCheckpoint = sanitizeSummaryText(obj.content).trim();
      lastCheckpointIdx = i;
    }
  }

  for (let i = Math.max(0, lastCheckpointIdx + 1); i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    if (obj?.type === "USER_INPUT" && typeof obj.content === "string") {
      const cleaned = cleanUserText(obj.content);
      if (cleaned && !/^\/compact\b/i.test(cleaned)) {
        userMsgs.push(cleaned.slice(0, 260));
      }
    } else if (obj?.type === "PLANNER_RESPONSE") {
      if (typeof obj.content === "string" && obj.content.trim()) {
        const cleaned = cleanAssistantText(obj.content, 380);
        if (cleaned) assistantMsgs.push(cleaned);
      }
      for (const f of extractEditedFiles(obj.tool_calls)) {
        editedSet.add(f);
      }
    }
  }

  const recentUsers = userMsgs.slice(-6);
  const recentAssistants = assistantMsgs.slice(-3);
  const files = Array.from(editedSet).slice(-8);

  const rawBaseTitle = String(options.title || meta?.title || "").trim()
    || (recentUsers[recentUsers.length - 1] || "").slice(0, 48)
    || `Discussion ${id.slice(0, 8)}`;
  const cleanTitle = sanitizeSummaryText(rawBaseTitle).replace(/\s+/g, " ").trim();
  const baseNoPrefix = cleanTitle.replace(/^Suite\s*:\s*/i, "").trim();
  const suggestedTitle = `Suite : ${baseNoPrefix}`.slice(0, 64);

  const sections = [];
  sections.push(`# Reprise de « ${baseNoPrefix} »`);

  if (lastCheckpoint) {
    const cpSnippet = lastCheckpoint
      .replace(/^#\s*Resuming from a compaction\s*/i, "")
      .trim()
      .slice(0, 1200);
    if (cpSnippet) {
      sections.push(`## Contexte consolidé\n${cpSnippet}`);
    }
  }

  if (recentUsers.length) {
    sections.push(`## Contexte & demandes\n${recentUsers.map(u => `- ${u}`).join("\n")}`);
  }

  if (recentAssistants.length) {
    sections.push(`## Avancement\n${recentAssistants.map(a => `- ${a}`).join("\n")}`);
  }

  if (files.length) {
    sections.push(`## Fichiers clés\n${files.map(f => `- ${f}`).join("\n")}`);
  }

  sections.push(
    "## Consigne de reprise\nOn repart sur un contexte frais à partir de ce résumé. Confirme brièvement où on en est puis attends ou poursuis ma prochaine demande."
  );

  const handoffPrompt = sanitizeSummaryText(sections.join("\n\n")).slice(0, MAX_PROMPT_CHARS);
  const lastUserShort = (recentUsers[recentUsers.length - 1] || baseNoPrefix).slice(0, 95);
  const lastReplyShort = (recentAssistants[recentAssistants.length - 1] || "").slice(0, 120);
  const memoryNote = sanitizeSummaryText(
    lastReplyShort ? `${lastUserShort} → ${lastReplyShort}` : lastUserShort
  ).replace(/\s+/g, " ").trim().slice(0, 240);

  const recommendation = computeFreshRecommendation(used, max, tBytes);
  const estimatedPromptTokens = Math.max(1, Math.round(handoffPrompt.length / 4));
  const savedPct = recommendation.used > 0
    ? Math.max(0, Math.min(99, Math.round((1 - estimatedPromptTokens / recommendation.used) * 100)))
    : 0;

  return {
    id,
    title: cleanTitle,
    suggestedTitle,
    projectId: String(meta?.projectId || ""),
    environmentId: String(meta?.environmentId || ""),
    handoffPrompt,
    memoryNote,
    recommendation,
    stats: {
      messageCount: recentUsers.length + recentAssistants.length,
      hasCheckpoint: Boolean(lastCheckpoint),
      filesCount: files.length,
      estimatedPromptTokens,
      used: recommendation.used,
      max: recommendation.max,
      pct: recommendation.pct,
      savedPct
    }
  };
}

function runExeCreateConversation(exePath, payload) {
  return new Promise((resolvePromise, rejectPromise) => {
    const tmpPath = join(tmpdir(), `eco-fresh-${Date.now()}-${process.pid}.json`);
    try {
      writeFileSync(tmpPath, JSON.stringify(payload), "utf8");
    } catch (err) {
      rejectPromise(err);
      return;
    }

    const cleanup = () => { try { if (existsSync(tmpPath)) unlinkSync(tmpPath); } catch { } };
    execFile(exePath, ["--create-conversation", tmpPath], { timeout: 12000, windowsHide: true }, (err, stdout, stderr) => {
      cleanup();
      const rawOut = String(stdout || "").trim();
      let parsed = null;
      if (rawOut) {
        try { parsed = JSON.parse(rawOut); } catch { }
      }
      if (parsed && parsed.ok) {
        resolvePromise(parsed);
        return;
      }
      if (parsed && !parsed.ok) {
        rejectPromise(new Error(parsed.error || "Création de la conversation refusée."));
        return;
      }
      if (err) {
        rejectPromise(new Error(String(stderr || err.message || "Erreur lors de la création.")));
        return;
      }
      rejectPromise(new Error("Réponse invalide du launcher."));
    });
  });
}

export async function createFreshConversation(params = {}, deps = {}) {
  const sourceId = String(params.sourceId || "").trim();
  const prompt = String(params.prompt || "").trim().slice(0, MAX_PROMPT_CHARS);
  if (!prompt) throw new Error("Le résumé de reprise est vide.");

  const model = ["flash", "pro", "flash_lite"].includes(String(params.model || ""))
    ? String(params.model)
    : "pro";

  const metaFile = readJson(THREADS_META_FILE, {}) || {};
  const metaList = Array.isArray(metaFile.threads) ? metaFile.threads : [];
  const meta = sourceId
    ? metaList.find(t => String(t?.id || "").toLowerCase() === sourceId.toLowerCase()) || null
    : null;

  const title = sanitizeSummaryText(String(params.title || "").trim()).slice(0, 64)
    || (meta?.title ? `Suite : ${String(meta.title).replace(/^Suite\s*:\s*/i, "").trim()}`.slice(0, 64) : "Nouvelle discussion");

  const projectId = String(meta?.projectId || params.projectId || "").trim();
  const environmentId = String(meta?.environmentId || params.environmentId || "").trim();

  const lsAddress = deps.lsAddress || process.env.ANTIGRAVITY_LS_ADDRESS || "";
  const csrfToken = deps.csrfToken || process.env.ANTIGRAVITY_CSRF_TOKEN || "";

  let convId = "";
  let finalTitle = title;

  const body = {
    title,
    tags: ["ecogravity-fresh"],
    model,
    prompt: [{ text: prompt }]
  };
  if (projectId && projectId.toLowerCase() !== "outside-of-project") {
    body.projectId = projectId;
    if (environmentId) body.environmentId = environmentId;
  }

  if (lsAddress && csrfToken) {
    const fetchFn = deps.fetch || globalThis.fetch;
    const url = `http://${lsAddress}/product.v1.ConversationService/CreateConversation`;
    const res = await fetchFn(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrfToken
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      throw new Error(`Erreur ConversationService (HTTP ${res.status})`);
    }
    const data = await res.json();
    convId = String(data?.conversation?.id || "");
    finalTitle = String(data?.conversation?.annotations?.title || title);
  } else {
    const exePath = deps.exePath || defaultExe;
    if (!existsSync(exePath)) throw new Error("AutoCompact.exe introuvable.");
    const res = await runExeCreateConversation(exePath, {
      title,
      projectId: body.projectId || "",
      environmentId: body.environmentId || "",
      tags: body.tags,
      model,
      prompt
    });
    convId = String(res.conversationId || "");
    finalTitle = String(res.title || title);
  }

  let savedToMemory = false;
  if (params.saveToMemory !== false && typeof deps.appendMemory === "function") {
    const projectLabel = body.projectId ? basename(body.projectId) : "Général";
    const note = sanitizeSummaryText(params.memoryNote || finalTitle).replace(/\s+/g, " ").trim().slice(0, 240);
    try {
      savedToMemory = Boolean(deps.appendMemory({
        id: sourceId && ID_RE.test(sourceId) ? sourceId : "",
        project: projectLabel,
        title: finalTitle.replace(/^Suite\s*:\s*/i, "").trim(),
        summary: note
      }));
    } catch { }
  }

  return {
    ok: true,
    conversationId: convId,
    title: finalTitle,
    savedToMemory,
    estimatedPromptTokens: Math.max(1, Math.round(prompt.length / 4))
  };
}
