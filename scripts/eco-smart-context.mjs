#!/usr/bin/env node
// EcoGravity — eco-smart-context.mjs
// Hook SessionStart : injecte un mini-brief structuré (stack, arborescence, git, leçons mémoire)
// strictement plafonné à 1 600 caractères (~400 jetons max) pour réduire les lectures d'orientation.

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, basename, resolve } from "node:path";

const MAX_BRIEF_CHARS = 1600;
const IGNORE_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "target", "bin", "obj", ".venv", "venv", ".cache", "__pycache__"]);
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

function isProjectRoot(dir) {
  if (!dir || !existsSync(dir)) return false;
  const norm = resolve(dir).toLowerCase();
  const home = resolve(homedir()).toLowerCase();
  if (norm === home || /^[a-z]:\\?$/i.test(norm)) return false;
  if (norm.includes("\\.gemini\\antigravity\\brain\\")) return false;
  return true;
}

function runGit(dir, args) {
  const r = spawnSync("git", args, { cwd: dir, timeout: 1500, encoding: "utf8", windowsHide: true });
  if (r.error || r.status !== 0) return "";
  return String(r.stdout || "").trim();
}

function detectStack(dir) {
  const bits = [];
  const pkgPath = join(dir, "package.json");
  if (existsSync(pkgPath)) {
    const pkg = readJson(pkgPath, {});
    const scripts = Object.keys(pkg?.scripts || {}).slice(0, 6);
    bits.push(`Node (${pkg?.name || "app"})${scripts.length ? ` · scripts: ${scripts.join(", ")}` : ""}`);
  }
  if (existsSync(join(dir, "Cargo.toml"))) bits.push("Rust (Cargo)");
  if (existsSync(join(dir, "pyproject.toml"))) bits.push("Python (pyproject)");
  if (existsSync(join(dir, "go.mod"))) bits.push("Go");
  try {
    const entries = readdirSync(dir);
    const csproj = entries.find(n => n.endsWith(".csproj")) ||
      (existsSync(join(dir, "launcher")) ? readdirSync(join(dir, "launcher")).find(n => n.endsWith(".csproj")) : null);
    if (csproj) {
      const full = existsSync(join(dir, csproj)) ? join(dir, csproj) : join(dir, "launcher", csproj);
      const xml = readFileSync(full, "utf8");
      const tfm = xml.match(/<TargetFramework>([^<]+)<\/TargetFramework>/i)?.[1];
      bits.push(`.NET${tfm ? ` (${tfm})` : ""}`);
    }
  } catch { }
  return bits;
}

function compactTree(dir) {
  const items = [];
  try {
    const entries = readdirSync(dir, { withFileTypes: true })
      .filter(d => !IGNORE_DIRS.has(d.name))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const d of entries) {
      if (items.length >= 20) break;
      items.push(d.isDirectory() ? `${d.name}/` : d.name);
    }
  } catch { }
  return items;
}

function readLessons(dir) {
  try {
    const key = createHash("sha1").update(resolve(dir).toLowerCase()).digest("hex").slice(0, 12);
    const data = readJson(join(MEM_DIR, `${key}.json`), null);
    const list = Array.isArray(data?.lessons) ? data.lessons.slice(0, 5) : [];
    const lines = list.map(l => `- ${String(l.text || "").slice(0, 110)}`).filter(Boolean);
    return lines.join("\n").slice(0, 500);
  } catch {
    return "";
  }
}

try {
  const cfg = readJson(ADDONS_FILE, {}) || {};
  if (!cfg?.smartContext?.enabled) out({});
  const raw = readFileSync(0, "utf8");
  if (!raw || !raw.trim()) out({});
  const e = JSON.parse(raw);
  const ws = (Array.isArray(e.workspacePaths) && e.workspacePaths[0]) || e.cwd || "";
  if (!isProjectRoot(ws)) out({});

  const parts = [`EcoGravity Smart Context — ${basename(ws)}`];
  const stack = detectStack(ws);
  if (stack.length) parts.push(`Stack : ${stack.join(" | ")}`);

  const tree = compactTree(ws);
  if (tree.length) parts.push(`Racine : ${tree.join(", ")}`);

  if (existsSync(join(ws, ".git"))) {
    const branch = runGit(ws, ["branch", "--show-current"]);
    const status = runGit(ws, ["status", "--short"]).split(/\r?\n/).filter(Boolean).slice(0, 6);
    const log = runGit(ws, ["log", "-n", "3", "--oneline"]);
    if (branch) parts.push(`Git : ${branch}${status.length ? ` (${status.length} modifs)` : " (propre)"}`);
    if (log) parts.push(`Derniers commits :\n${log}`);
  }

  if (cfg?.projectMemory?.enabled) {
    const lessons = readLessons(ws);
    if (lessons) parts.push(`Mémoire projet :\n${lessons}`);
  }

  if (parts.length <= 1) out({});
  const brief = parts.join("\n").slice(0, MAX_BRIEF_CHARS);
  bumpStat("contextBriefs");
  out({ injectSteps: [{ systemMessage: { systemMessage: brief } }] });
} catch {
  out({});
}
