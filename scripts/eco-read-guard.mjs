#!/usr/bin/env node
// EcoGravity — eco-read-guard.mjs
// Hook PreToolUse pour read_file (100 % Node.js, fail-open).
// Bloque les binaires/archives/lockfiles/fichiers minifiés/dossiers parasites,
// respecte .antigravityignore et plafonne les tranches de lecture.

import { readFileSync, openSync, readSync, closeSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, extname, basename, sep } from "node:path";

const DEFAULT_MAX_LINES = 140;
const MAX_UNBOUNDED_BYTES = 16 * 1024;
const MAX_DATA_BYTES = 8 * 1024;
const MAX_AVG_LINE_BYTES = 350;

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

function deny(reason) {
  process.stdout.write(JSON.stringify({ decision: "deny", reason }));
  process.exit(0);
}

function readConfig() {
  const root = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
  try {
    const raw = JSON.parse(readFileSync(join(root, "addons.json"), "utf8"));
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

try {
  const cfg = readConfig();
  if (cfg.enabled === false) allow();

  const raw = readFileSync(0, "utf8");
  if (!raw || !raw.trim()) allow();
  const payload = JSON.parse(raw);
  const input = payload.tool_input || payload.toolInput || payload.args || payload.arguments || payload;
  const filePath = input?.Path || input?.path || "";
  if (typeof filePath !== "string" || !filePath) allow();

  const lower = filePath.toLowerCase();
  const ext = extname(lower);
  const base = basename(lower);

  if (MEDIA_EXTS.has(ext)) allow();
  if (BINARY_EXTS.has(ext)) deny(`EcoGravity Read Guard : fichier binaire/archive ignoré (${ext}).`);
  if (NOISE_FILES.has(base)) deny(`EcoGravity Read Guard : lockfile ignoré (${base}).`);
  if (NOISE_SUFFIXES.some(s => lower.endsWith(s))) deny(`EcoGravity Read Guard : fichier minifié/map ignoré (${base}).`);

  const parts = filePath.split(/[\\/]+/).map(p => p.toLowerCase());
  const noiseDir = parts.slice(0, -1).find(p => NOISE_DIRS.has(p));
  if (noiseDir && !lower.includes(`${sep}plugins${sep}`)) {
    deny(`EcoGravity Read Guard : dossier parasite ignoré (${noiseDir}).`);
  }

  const matchedRule = isIgnoredByFile(filePath);
  if (matchedRule) {
    deny(`EcoGravity Read Guard : exclu par .antigravityignore (${matchedRule}).`);
  }

  let size = 0;
  try {
    const st = statSync(filePath);
    if (!st.isFile()) allow();
    size = st.size;
  } catch {
    allow();
  }

  const maxLines = Math.max(40, Math.min(400, Number(cfg.maxLines) || DEFAULT_MAX_LINES));
  const startLine = Number(input?.StartLine);
  const endLine = Number(input?.EndLine);
  const hasStart = Number.isInteger(startLine) && startLine >= 1;
  const hasEnd = Number.isInteger(endLine) && endLine >= 1;

  if (isWideLineFile(filePath) && size > MAX_DATA_BYTES && !(hasStart && hasEnd && endLine - startLine <= 20)) {
    deny(`EcoGravity Read Guard : fichier à lignes très longues/minifié (${Math.round(size / 1024)} Ko). Utilise une recherche ciblée.`);
  }

  const isData = DATA_EXTS.has(ext);
  const maxBytes = isData ? MAX_DATA_BYTES : MAX_UNBOUNDED_BYTES;

  if (hasStart && hasEnd && endLine - startLine + 1 > maxLines) {
    allow({ ...input, EndLine: startLine + maxLines - 1 });
  }
  if (!hasEnd && size > maxBytes) {
    const from = hasStart ? startLine : 1;
    allow({ ...input, StartLine: from, EndLine: from + maxLines - 1 });
  }
  allow();
} catch {
  allow();
}
