#!/usr/bin/env node
// EcoGravity v3.0.0 — eco-read-guard.mjs
// Hook PreToolUse (read_file) + PreInvocation (injection Smart Outline 1-shot).
// - Bloque binaires, archives, lockfiles, minifiés, dossiers parasites et .antigravityignore.
// - Read-Once Deduplication (compaction-aware, mtime+size, TTL 20 min, override auto au 2e essai).
// - Seuil intelligent (passe <= 220 l. / 20 Ko ; borne à 180 l. au-delà + génère un Smart Outline).

import { readFileSync, writeFileSync, renameSync, mkdirSync, openSync, readSync, closeSync, statSync, existsSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, extname, basename, resolve, sep } from "node:path";

const DEFAULT_MAX_LINES = 180;
const PASS_THROUGH_LINES = 220;
const MAX_UNBOUNDED_BYTES = 20 * 1024;
const MAX_DATA_BYTES = 10 * 1024;
const MAX_AVG_LINE_BYTES = 350;
const READ_FILE_CAP_BYTES = 46080;
const READ_ONCE_TTL_MS = 20 * 60 * 1000;
const OVERRIDE_WINDOW_MS = 90 * 1000;
const ID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

const DATA_ROOT = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
const STATS_FILE = join(DATA_ROOT, "guard-stats.json");
const GUARD_DIR = join(homedir(), ".gemini", "autocompact");

function recordStat(kind, savedBytes) {
  try {
    mkdirSync(DATA_ROOT, { recursive: true });
    let cur = { blocked: 0, capped: 0, deduped: 0, distilled: 0, savedBytes: 0, updatedAt: 0 };
    try {
      const parsed = JSON.parse(readFileSync(STATS_FILE, "utf8"));
      if (parsed && typeof parsed === "object") {
        cur.blocked = Number(parsed.blocked) || 0;
        cur.capped = Number(parsed.capped) || 0;
        cur.deduped = Number(parsed.deduped) || 0;
        cur.distilled = Number(parsed.distilled) || 0;
        cur.savedBytes = Number(parsed.savedBytes) || 0;
      }
    } catch { }
    if (kind === "blocked") cur.blocked += 1;
    else if (kind === "capped") cur.capped += 1;
    else if (kind === "deduped") cur.deduped += 1;
    cur.savedBytes += Math.max(0, Math.round(Number(savedBytes) || 0));
    cur.updatedAt = Date.now();
    const tmp = `${STATS_FILE}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(cur), "utf8");
    renameSync(tmp, STATS_FILE);
  } catch { }
}

function readJsonSafe(p, fallback) {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; }
}

function writeAtomic(p, data) {
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), "utf8");
  renameSync(tmp, p);
}

function safeFileSize(filePath) {
  try {
    const st = statSync(filePath);
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

const DATA_EXTS = new Set([".json", ".log", ".jsonl", ".ndjson", ".csv", ".tsv", ".xml", ".html", ".htm", ".txt"]);
const MEDIA_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".ico", ".svg", ".pdf", ".mp3", ".wav", ".ogg", ".flac", ".mp4", ".webm", ".mov"]);
const BINARY_EXTS = new Set([
  ".exe", ".dll", ".pdb", ".rar", ".zip", ".7z", ".tar", ".gz", ".xz", ".zst",
  ".wasm", ".o", ".obj", ".lib", ".so", ".dylib", ".sqlite", ".sqlite3", ".db",
  ".bin", ".dmp", ".pb", ".wal", ".shm", ".idx", ".pack", ".pyc", ".pyo",
  ".class", ".jar", ".whl", ".msi", ".cab", ".iso", ".rlib", ".rmeta"
]);
const NOISE_DIRS = new Set([
  "node_modules", ".git", ".next", ".nuxt", "dist", "build", "out",
  ".svelte-kit", ".astro", ".output", ".gradle", ".terraform",
  "storybook-static", "__pycache__", ".venv", "venv", "vendor", ".cache",
  ".pytest_cache", ".mypy_cache", ".ruff_cache", "coverage", ".turbo",
  ".parcel-cache", "site-packages"
]);
const NOISE_FILES = new Set([
  "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "cargo.lock",
  "poetry.lock", "uv.lock", "composer.lock", "gemfile.lock",
  "go.sum", "bun.lock", "bun.lockb", "pipfile.lock", "flake.lock",
  "shrinkwrap.json", "npm-shrinkwrap.json"
]);
const NOISE_SUFFIXES = [".min.js", ".min.css", ".bundle.js", ".chunk.js", ".js.map", ".css.map"];

function allow(overwrite) {
  const out = { decision: "allow" };
  if (overwrite && Object.keys(overwrite).length > 0) out.overwrite = overwrite;
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

function deny(reason, savedBytes = 0, statKind = "blocked") {
  recordStat(statKind, savedBytes);
  process.stdout.write(JSON.stringify({ decision: "deny", reason }));
  process.exit(0);
}

function readConfig() {
  try {
    const raw = JSON.parse(readFileSync(join(DATA_ROOT, "addons.json"), "utf8"));
    return raw?.readGuard || { enabled: false, maxLines: DEFAULT_MAX_LINES };
  } catch {
    return { enabled: false, maxLines: DEFAULT_MAX_LINES };
  }
}

function globToRegex(pattern) {
  let s = pattern.trim().replace(/^\/+|\/+$/g, "");
  s = s.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*").replace(/\?/g, ".");
  return new RegExp(`(^|/)${s}(/|$)`, "i");
}

function isIgnoredByFile(filePath) {
  let dir = dirname(filePath);
  const normFile = filePath.replace(/\\/g, "/");
  for (let depth = 0; depth < 8; depth++) {
    const ignoreFile = join(dir, ".antigravityignore");
    if (existsSync(ignoreFile)) {
      try {
        const normRoot = dir.replace(/\\/g, "/").replace(/\/+$/, "");
        const rel = normFile.startsWith(normRoot + "/") ? normFile.slice(normRoot.length + 1) : basename(filePath);
        const lines = readFileSync(ignoreFile, "utf8").split(/\r?\n/);
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || line.startsWith("#") || line.startsWith("!")) continue;
          if (globToRegex(line).test(rel)) return line;
        }
      } catch { }
      return null;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function isWideLineFile(filePath) {
  let fd;
  try {
    fd = openSync(filePath, "r");
    const buf = Buffer.alloc(8192);
    const bytes = readSync(fd, buf, 0, 8192, 0);
    if (bytes <= 1024) return false;
    let nl = 0;
    for (let i = 0; i < bytes; i++) if (buf[i] === 10) nl++;
    if (nl === 0) return true;
    return bytes / nl > MAX_AVG_LINE_BYTES;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { }
  }
}

function extractOutline(content, ext, maxSymbols = 26) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const patterns = [];

  if ([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx"].includes(ext)) {
    patterns.push(
      /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/,
      /^\s*(?:export\s+)?(?:abstract\s+)?(?:class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
      /^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/
    );
  } else if (ext === ".py") {
    patterns.push(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/, /^\s*class\s+([A-Za-z_]\w*)/);
  } else if ([".cs", ".java", ".kt", ".swift"].includes(ext)) {
    patterns.push(
      /^\s*(?:public|private|protected|internal|static|sealed|abstract|partial|\s)*(?:class|struct|interface|record|enum)\s+([A-Za-z_]\w*)/,
      /^\s*(?:public|private|protected|internal|static|async|override|virtual|\s)+[\w<>\[\]?]+\s+([A-Za-z_]\w*)\s*\(/
    );
  } else if (ext === ".go") {
    patterns.push(/^\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_]\w*)\s*\(/, /^\s*type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/);
  } else if (ext === ".rs") {
    patterns.push(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/, /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|impl)\s+([A-Za-z_]\w*)/);
  } else if (ext === ".ps1") {
    patterns.push(/^\s*function\s+([A-Za-z_][\w-]*)/i);
  } else if (ext === ".md") {
    patterns.push(/^\s*(#{1,3}\s+.{2,50})/);
  } else if (ext === ".html" || ext === ".htm") {
    patterns.push(/^\s*function\s+([A-Za-z_$][\w$]*)\s*\(/, /id=["']([A-Za-z][\w-]{2,30})["']/);
  }

  if (patterns.length === 0) return { totalLines: lines.length, symbols: [] };

  const seen = new Set();
  for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
    const line = lines[i];
    if (!line || line.length > 260) continue;
    for (const re of patterns) {
      const m = line.match(re);
      if (m && m[1]) {
        const name = m[1].trim();
        const key = `${i + 1}:${name}`;
        if (!seen.has(key)) {
          seen.add(key);
          symbols.push(`L${i + 1} ${name}`);
        }
        break;
      }
    }
  }
  return { totalLines: lines.length, symbols };
}

function getCachePath(convId) {
  return join(GUARD_DIR, `read-cache-${convId}.json`);
}

function getOutlinePath(convId) {
  return join(GUARD_DIR, `outline-${convId}.json`);
}

function checkAndRecordReadOnce(convId, absPath, mtimeMs, size, reqStart, reqEnd, finalStart, finalEnd) {
  if (!convId || !ID_RE.test(convId)) return { duplicate: false };
  const cachePath = getCachePath(convId);
  const now = Date.now();
  const data = readJsonSafe(cachePath, { entries: {}, lastDeny: null });
  const entries = data.entries && typeof data.entries === "object" ? data.entries : {};
  const key = absPath.toLowerCase();

  // Purger les entrées expirées (> 20 min)
  for (const [k, v] of Object.entries(entries)) {
    if (!v || now - (Number(v.at) || 0) > READ_ONCE_TTL_MS) delete entries[k];
  }

  const prev = entries[key];
  const isSameFile = prev && prev.mtimeMs === mtimeMs && prev.size === size;
  const effStart = reqStart || 1;
  const effEnd = reqEnd || Number.MAX_SAFE_INTEGER;
  const covered = isSameFile && Array.isArray(prev.ranges) && prev.ranges.some(
    (r) => effStart >= r.start && effEnd <= r.end
  );

  if (covered) {
    // Override automatique au 2e essai consécutif (garantie anti-perte de raisonnement)
    const ld = data.lastDeny;
    if (ld && ld.key === key && now - (Number(ld.at) || 0) <= OVERRIDE_WINDOW_MS) {
      data.lastDeny = null;
      prev.at = now;
      try { writeAtomic(cachePath, { entries, lastDeny: null }); } catch { }
      return { duplicate: false, overridden: true };
    }
    try {
      writeAtomic(cachePath, { entries, lastDeny: { key, at: now } });
    } catch { }
    return { duplicate: true, prevRange: prev.ranges[prev.ranges.length - 1] };
  }

  // Enregistrer cette lecture (ou fusionner si même fichier inchangé)
  const range = { start: finalStart || 1, end: finalEnd || Number.MAX_SAFE_INTEGER };
  if (isSameFile && Array.isArray(prev.ranges)) {
    prev.ranges = [...prev.ranges.slice(-7), range];
    prev.at = now;
  } else {
    entries[key] = { mtimeMs, size, ranges: [range], at: now };
  }
  try { writeAtomic(cachePath, { entries, lastDeny: null }); } catch { }
  return { duplicate: false };
}

function handlePreInvocation(payload) {
  const id = typeof payload.conversationId === "string" && ID_RE.test(payload.conversationId) ? payload.conversationId : "";
  if (!id) {
    process.stdout.write("{}");
    process.exit(0);
  }
  const op = getOutlinePath(id);
  if (!existsSync(op)) {
    process.stdout.write("{}");
    process.exit(0);
  }
  const info = readJsonSafe(op, null);
  try { unlinkSync(op); } catch { }
  if (!info || !Array.isArray(info.symbols) || info.symbols.length === 0) {
    process.stdout.write("{}");
    process.exit(0);
  }
  const msg = `[EcoGravity Smart Outline — ${info.file} (${info.totalLines} l., tranche affichée L${info.shownStart}-L${info.shownEnd})] ${info.symbols.join(" | ")}`;
  process.stdout.write(JSON.stringify({
    injectSteps: [{ systemMessage: { systemMessage: msg } }]
  }));
  process.exit(0);
}

try {
  const raw = readFileSync(0, "utf8");
  if (!raw || !raw.trim()) allow();
  const payload = JSON.parse(raw);

  if (payload.hookEventName === "PreInvocation") {
    handlePreInvocation(payload);
  }

  const cfg = readConfig();
  if (cfg.enabled === false) allow();

  const input = payload.tool_input || payload.toolInput || payload.args || payload.arguments || payload;
  const filePath = input?.Path || input?.path || "";
  if (typeof filePath !== "string" || !filePath) allow();

  const lower = filePath.toLowerCase();
  const ext = extname(lower);
  const base = basename(lower);

  if (MEDIA_EXTS.has(ext)) allow();
  if (BINARY_EXTS.has(ext)) deny(`EcoGravity Read Guard : fichier binaire/archive ignoré (${ext}).`, Math.min(safeFileSize(filePath), READ_FILE_CAP_BYTES));
  if (NOISE_FILES.has(base)) deny(`EcoGravity Read Guard : lockfile ignoré (${base}).`, Math.min(safeFileSize(filePath), READ_FILE_CAP_BYTES));
  if (NOISE_SUFFIXES.some(s => lower.endsWith(s))) deny(`EcoGravity Read Guard : fichier minifié/map ignoré (${base}).`, Math.min(safeFileSize(filePath), READ_FILE_CAP_BYTES));

  const parts = filePath.split(/[\\/]+/).map(p => p.toLowerCase());
  const noiseDir = parts.slice(0, -1).find(p => NOISE_DIRS.has(p));
  if (noiseDir && !lower.includes(`${sep}plugins${sep}`)) {
    deny(`EcoGravity Read Guard : dossier parasite ignoré (${noiseDir}).`, Math.min(safeFileSize(filePath), READ_FILE_CAP_BYTES));
  }

  const matchedRule = isIgnoredByFile(filePath);
  if (matchedRule) {
    deny(`EcoGravity Read Guard : exclu par .antigravityignore (${matchedRule}).`, Math.min(safeFileSize(filePath), READ_FILE_CAP_BYTES));
  }

  let st;
  try {
    st = statSync(filePath);
    if (!st.isFile()) allow();
  } catch {
    allow();
  }
  const size = st.size;
  const absPath = resolve(filePath);
  const convId = typeof payload.conversationId === "string" && ID_RE.test(payload.conversationId) ? payload.conversationId : "";

  const cfgLines = Number(cfg.maxLines) || DEFAULT_MAX_LINES;
  const maxLines = Math.max(80, Math.min(400, cfgLines === 140 ? DEFAULT_MAX_LINES : cfgLines));
  const passThroughLines = Math.max(PASS_THROUGH_LINES, maxLines + 40);
  const startLine = Number(input?.StartLine);
  const endLine = Number(input?.EndLine);
  const hasStart = Number.isInteger(startLine) && startLine >= 1;
  const hasEnd = Number.isInteger(endLine) && endLine >= 1;

  if (isWideLineFile(filePath) && size > MAX_DATA_BYTES && !(hasStart && hasEnd && endLine - startLine <= 25)) {
    deny(`EcoGravity Read Guard : fichier à lignes très longues/minifié (${Math.round(size / 1024)} Ko). Utilise une recherche ciblée.`, Math.min(size, READ_FILE_CAP_BYTES));
  }

  const isData = DATA_EXTS.has(ext);
  const maxBytes = isData ? MAX_DATA_BYTES : MAX_UNBOUNDED_BYTES;

  // Déterminer si un clamp est nécessaire et lire le contenu une seule fois si <= 512 Ko
  let content = null;
  let totalLines = 0;
  if (size <= 512 * 1024) {
    try {
      content = readFileSync(absPath, "utf8");
      totalLines = content.split(/\r?\n/).length;
    } catch { }
  }

  const reqStart = hasStart ? startLine : 1;
  const reqEnd = hasEnd ? endLine : (totalLines || Number.MAX_SAFE_INTEGER);

  let clamped = false;
  let finalStart = reqStart;
  let finalEnd = reqEnd;
  let estSaved = 0;

  if (hasStart && hasEnd && endLine - startLine + 1 > maxLines) {
    const origLines = endLine - startLine + 1;
    finalEnd = startLine + maxLines - 1;
    clamped = true;
    estSaved = Math.max(0, Math.round(((origLines - maxLines) / origLines) * Math.min(size, READ_FILE_CAP_BYTES)));
  } else if (!hasEnd && ((totalLines > 0 && totalLines > passThroughLines) || (totalLines === 0 && size > maxBytes) || (isData && size > maxBytes))) {
    finalStart = reqStart;
    finalEnd = reqStart + maxLines - 1;
    clamped = true;
    estSaved = Math.max(0, Math.min(size, READ_FILE_CAP_BYTES) - maxLines * 55);
  }

  // Read-Once Deduplication (vérifie si la tranche demandée est déjà en contexte inchangée)
  const dedup = checkAndRecordReadOnce(convId, absPath, Math.trunc(st.mtimeMs), size, reqStart, clamped ? finalEnd : reqEnd, finalStart, finalEnd);
  if (dedup.duplicate) {
    const rangeTxt = finalEnd < 1e9 ? `L${finalStart}-${finalEnd}` : "complet";
    deny(
      `EcoGravity Read-Once : « ${base} » (${rangeTxt}) est déjà en contexte et inchangé. Réutilise le contenu déjà lu (ou relance immédiatement ce read_file pour forcer une relecture).`,
      Math.min(size, READ_FILE_CAP_BYTES),
      "deduped"
    );
  }

  if (clamped) {
    recordStat("capped", estSaved);
    if (convId && content) {
      const outline = extractOutline(content, ext);
      if (outline.symbols.length > 0) {
        try {
          writeAtomic(getOutlinePath(convId), {
            file: base,
            totalLines: outline.totalLines,
            shownStart: finalStart,
            shownEnd: finalEnd,
            symbols: outline.symbols,
            at: Date.now()
          });
        } catch { }
      }
    }
    allow({ ...input, StartLine: finalStart, EndLine: finalEnd });
  }

  allow();
} catch {
  allow();
}
