#!/usr/bin/env node
// EcoGravity — eco-auto-verify.mjs
// Vérifie la syntaxe d'un fichier juste après edit_file/write_file sans jamais l'exécuter.
// Zéro jeton si le fichier est valide ; injecte l'erreur exacte au PreInvocation suivant sinon.

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, unlinkSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, extname, basename, resolve } from "node:path";

const ID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_FILE_BYTES = 512 * 1024;
const GUARD_DIR = join(homedir(), ".gemini", "autocompact");
const DATA_DIR = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
const ADDONS_FILE = join(DATA_DIR, "addons.json");
const STATS_FILE = join(DATA_DIR, "intel-stats.json");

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

function isEnabled() {
  return Boolean(readJson(ADDONS_FILE, {})?.autoVerify?.enabled);
}

function trimError(msg) {
  return String(msg || "").replace(/\s+/g, " ").trim().slice(0, 350);
}

function checkFileSyntax(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".json") {
    try {
      JSON.parse(readFileSync(filePath, "utf8"));
      return null;
    } catch (err) {
      return trimError(err.message);
    }
  }
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
    const r = spawnSync(process.execPath, ["--check", filePath], { timeout: 3000, encoding: "utf8", windowsHide: true });
    if (r.status !== 0 && r.status !== null) return trimError(r.stderr || r.stdout || "Erreur de syntaxe JS.");
    return null;
  }
  if (ext === ".py") {
    const r = spawnSync("python", ["-m", "py_compile", filePath], { timeout: 3000, encoding: "utf8", windowsHide: true });
    if (!r.error && r.status !== 0 && r.status !== null) return trimError(r.stderr || r.stdout || "Erreur de syntaxe Python.");
    return null;
  }
  if (ext === ".ps1") {
    try {
      const content = readFileSync(filePath, "utf8");
      if (/(?:^|[^\w$"'`])(&&|\|\|)(?:$|[^\w$"'`])/.test(content.replace(/#.*/g, ""))) {
        return "Opérateur && ou || détecté (incompatible Windows PowerShell 5.1 ; utiliser ';').";
      }
      const escaped = filePath.replace(/'/g, "''");
      const psScript = `$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${escaped}',[ref]$t,[ref]$e);if($e.Count -gt 0){$e[0].Message;exit 1}`;
      const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psScript], { timeout: 4000, encoding: "utf8", windowsHide: true });
      if (!r.error && r.status === 1) return trimError(r.stdout || r.stderr || "Erreur de syntaxe PowerShell.");
    } catch { }
    return null;
  }
  if (ext === ".html" || ext === ".htm") {
    try {
      const html = readFileSync(filePath, "utf8");
      const m = html.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/i);
      if (!m || !m[1].trim()) return null;
      const tmpJs = join(tmpdir(), `eco_av_${process.pid}_${Date.now()}.mjs`);
      try {
        writeFileSync(tmpJs, m[1], "utf8");
        const r = spawnSync(process.execPath, ["--check", tmpJs], { timeout: 3000, encoding: "utf8", windowsHide: true });
        if (r.status !== 0 && r.status !== null) return trimError(`Script inline : ${r.stderr || r.stdout}`);
      } finally {
        try { unlinkSync(tmpJs); } catch { }
      }
    } catch { }
    return null;
  }
  return null;
}

function invalidateReadCache(convId, filePath) {
  try {
    if (!convId || !filePath) return;
    const cachePath = join(GUARD_DIR, `read-cache-${convId}.json`);
    if (!existsSync(cachePath)) return;
    const data = readJson(cachePath, null);
    if (!data?.entries || typeof data.entries !== "object") return;
    const key = resolve(filePath).toLowerCase();
    if (key in data.entries) {
      delete data.entries[key];
      if (data.lastDeny?.key === key) data.lastDeny = null;
      writeAtomic(cachePath, data);
    }
  } catch { }
}

try {
  const raw = readFileSync(0, "utf8");
  if (!raw || !raw.trim()) out({});
  const e = JSON.parse(raw);
  const id = typeof e.conversationId === "string" && ID_RE.test(e.conversationId) ? e.conversationId : "";
  if (!id) out({});

  // Toujours invalider le cache Read-Once dès qu'un fichier est édité/écrit
  if (e.hookEventName === "PostToolUse" && !e.error) {
    const args0 = e?.toolCall?.args || e?.tool_input || e?.toolInput || e?.args || {};
    const fp0 = args0.Path || args0.path || "";
    if (typeof fp0 === "string" && fp0) invalidateReadCache(id, fp0);
  }

  if (!isEnabled()) out({});
  const verifyPath = join(GUARD_DIR, `verify-${id}.json`);

  if (e.hookEventName === "PreInvocation") {
    if (!existsSync(verifyPath)) out({});
    const data = readJson(verifyPath, null);
    try { unlinkSync(verifyPath); } catch { }
    if (!data?.error) out({});
    const name = basename(String(data.file || "fichier"));
    out({
      injectSteps: [{
        systemMessage: {
          systemMessage: `EcoGravity Auto-Verify : erreur de syntaxe détectée juste après modification de « ${name} » : ${data.error}. Corrige ce fichier immédiatement avant toute autre action.`
        }
      }]
    });
  }

  if (e.hookEventName === "PostToolUse") {
    if (e.error) out({});
    const args = e?.toolCall?.args || e?.tool_input || e?.toolInput || e?.args || {};
    const filePath = args.Path || args.path || "";
    if (typeof filePath !== "string" || !filePath || !existsSync(filePath)) out({});
    let st;
    try { st = statSync(filePath); } catch { out({}); }
    if (!st.isFile() || st.size > MAX_FILE_BYTES) out({});

    const err = checkFileSyntax(filePath);
    if (err) {
      writeAtomic(verifyPath, { file: filePath, error: err, at: Date.now() });
      bumpStat("verifyCatches");
    } else if (existsSync(verifyPath)) {
      const cur = readJson(verifyPath, null);
      if (cur?.file && cur.file.toLowerCase() === filePath.toLowerCase()) {
        try { unlinkSync(verifyPath); } catch { }
      }
    }
    out({});
  }

  out({});
} catch {
  out({});
}
