#!/usr/bin/env node
// EcoGravity — eco-memory.mjs
// Mémoire passive locale par projet (PostToolUse run_command + PreInvocation).
// Apprend les corrections outil (commande échouée -> commande réussie) sans jamais stocker de secret.

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const ID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_LESSONS = 15;
const KNOWN_TOOLS = new Set(["git", "dotnet", "cargo", "npm", "pnpm", "yarn", "pytest", "python", "node", "rg", "gh", "pwsh", "powershell"]);
const GUARD_DIR = join(homedir(), ".gemini", "autocompact");
const DATA_DIR = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
const ADDONS_FILE = join(DATA_DIR, "addons.json");
const STATS_FILE = join(DATA_DIR, "intel-stats.json");
const MEM_DIR = join(DATA_DIR, "memory");

function readJson(p, fallback) {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; }
}

function writeAtomic(p, data) {
  mkdirSync(join(p, ".."), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), "utf8");
  renameSync(tmp, p);
}

function bumpStat(key) {
  try {
    const cur = readJson(STATS_FILE, {}) || {};
    const next = {
      verifyCatches: Number(cur.verifyCatches) || 0,
      contextBriefs: Number(cur.contextBriefs) || 0,
      lessonsLearned: Number(cur.lessonsLearned) || 0,
      updatedAt: Date.now()
    };
    next[key] = (next[key] || 0) + 1;
    writeAtomic(STATS_FILE, next);
  } catch { }
}

function out(obj) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}

function hasSensitiveData(text) {
  const s = String(text || "");
  if (/(token|secret|password|passwd|apikey|api_key|authorization|bearer|csrf|ghp_|gho_|github_pat_|sk-[a-z0-9]|key=|--password)/i.test(s)) {
    return true;
  }
  if (/[A-Za-z0-9+/=_-]{32,}/.test(s)) return true;
  return false;
}

function extractTool(cmd) {
  const first = String(cmd || "").trim().replace(/^rtk(\.exe)?\s+/i, "").split(/\s+/)[0] || "";
  const base = first.toLowerCase().replace(/\.exe$|\.cmd$/i, "");
  return KNOWN_TOOLS.has(base) ? base : "";
}

function shortCmd(cmd) {
  return String(cmd || "").replace(/\s+/g, " ").trim().slice(0, 52);
}

function memFileFor(ws) {
  const key = createHash("sha1").update(resolve(ws).toLowerCase()).digest("hex").slice(0, 12);
  return join(MEM_DIR, `${key}.json`);
}

function isValidWs(dir) {
  if (!dir || !existsSync(dir)) return false;
  const norm = resolve(dir).toLowerCase();
  const home = resolve(homedir()).toLowerCase();
  if (norm === home || /^[a-z]:\\?$/i.test(norm)) return false;
  if (norm.includes("\\.gemini\\antigravity\\brain\\")) return false;
  return true;
}

try {
  const addons = readJson(ADDONS_FILE, {}) || {};
  if (!addons?.projectMemory?.enabled) out({});
  const raw = readFileSync(0, "utf8");
  if (!raw || !raw.trim()) out({});
  const e = JSON.parse(raw);
  const id = typeof e.conversationId === "string" && ID_RE.test(e.conversationId) ? e.conversationId : "";
  const ws = (Array.isArray(e.workspacePaths) && e.workspacePaths[0]) || e.cwd || "";
  if (!id || !isValidWs(ws)) out({});

  const lastPath = join(GUARD_DIR, `mem-last-${id}.json`);
  const last = readJson(lastPath, {}) || {};
  const memPath = memFileFor(ws);

  if (e.hookEventName === "PostToolUse") {
    const args = e?.toolCall?.args || e?.tool_input || e?.toolInput || e?.args || {};
    const cmd = typeof args.CommandLine === "string" ? args.CommandLine.trim() : "";
    if (!cmd || cmd.includes("\n") || hasSensitiveData(cmd)) out({});
    const tool = extractTool(cmd);
    if (!tool) out({});
    const now = Date.now();

    if (e.error) {
      last.failed = { cmd: shortCmd(cmd), tool, at: now };
      writeAtomic(lastPath, last);
      out({});
    }

    const prev = last.failed;
    if (prev && prev.tool === tool && now - (prev.at || 0) <= 10 * 60 * 1000) {
      const good = shortCmd(cmd);
      if (good && good !== prev.cmd) {
        const text = `${tool}: éviter « ${prev.cmd} » → préférer « ${good} »`.slice(0, 140);
        const store = readJson(memPath, { workspace: resolve(ws), lessons: [], updatedAt: 0 });
        const existing = Array.isArray(store.lessons) ? store.lessons : [];
        if (!existing.some(l => l.text === text)) {
          store.lessons = [{ text, tool, at: now }, ...existing].slice(0, MAX_LESSONS);
          store.updatedAt = now;
          writeAtomic(memPath, store);
          bumpStat("lessonsLearned");
        }
      }
      delete last.failed;
      writeAtomic(lastPath, last);
    }
    out({});
  }

  if (e.hookEventName === "PreInvocation") {
    if (addons?.smartContext?.enabled || e.invocationNum !== 0 || last.injected) out({});
    const store = readJson(memPath, null);
    const list = Array.isArray(store?.lessons) ? store.lessons.slice(0, 5) : [];
    if (!list.length) out({});
    last.injected = true;
    writeAtomic(lastPath, last);
    const body = list.map(l => `- ${String(l.text || "").slice(0, 110)}`).join("\n").slice(0, 600);
    out({
      injectSteps: [{
        systemMessage: {
          systemMessage: `EcoGravity Project Memory (leçons apprises sur ce projet) :\n${body}`
        }
      }]
    });
  }

  out({});
} catch {
  out({});
}
