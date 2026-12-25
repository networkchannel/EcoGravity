#!/usr/bin/env node
// EcoGravity — eco-shell-guard.mjs
// Hook PreToolUse pour run_command (100 % Node.js, fail-open).
// Préfixe les commandes CLI verbeuses sûres par RTK et calme robocopy.

import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SAFE_COMMANDS = new Set([
  "git", "cargo", "rg", "gh", "glab", "npm", "pnpm", "yarn", "npx",
  "pytest", "pip", "pip3", "docker", "kubectl", "go", "tsc",
  "eslint", "vitest", "jest", "ctest", "ruff", "mypy",
  "dotnet", "mvn", "gradle", "psql", "prisma"
]);

const FORBIDDEN_SUB = new Set([
  "ls", "wc", "find", "head", "tail", "cat", "read", "echo", "dir",
  "diff", "grep", "tree", "wget"
]);

function allow(overwriteCmd) {
  const out = { decision: "allow" };
  if (overwriteCmd) out.overwrite = { CommandLine: overwriteCmd };
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

function isEnabled() {
  const root = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
  try {
    const raw = JSON.parse(readFileSync(join(root, "addons.json"), "utf8"));
    return Boolean(raw?.shellGuard?.enabled);
  } catch {
    return false;
  }
}

function findRtk() {
  const local = join(homedir(), ".local", "bin", "rtk.exe");
  if (existsSync(local)) return local;
  const winget = join(homedir(), "AppData", "Local", "Microsoft", "WinGet", "Links", "rtk.exe");
  if (existsSync(winget)) return winget;
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(";")) {
    if (!dir) continue;
    const candidate = join(dir.trim(), "rtk.exe");
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function rewriteSegment(seg, hasRtk) {
  const trimmed = seg.trim();
  if (!trimmed) return seg;
  if (/[|<>]|\$\(|`/.test(trimmed)) return seg;
  if (/^rtk(\.exe)?\s/i.test(trimmed)) return seg;

  if (/^robocopy(\.exe)?\s/i.test(trimmed)) {
    let next = trimmed;
    for (const flag of ["/NP", "/NFL", "/NDL", "/NJH"]) {
      if (!new RegExp(`\\s${flag}(\\s|$)`, "i").test(next)) next += ` ${flag}`;
    }
    return next;
  }

  if (!hasRtk) return seg;
  const parts = trimmed.split(/\s+/);
  const cmd = parts[0].toLowerCase().replace(/\.exe$/, "");
  const sub = (parts[1] || "").toLowerCase();
  if (!SAFE_COMMANDS.has(cmd) || FORBIDDEN_SUB.has(sub)) return seg;
  if (cmd === "git" && ["commit", "push", "pull", "rebase", "merge", "checkout", "switch", "reset", "add", "rm"].includes(sub)) {
    return seg;
  }
  return `rtk ${trimmed}`;
}

try {
  if (!isEnabled()) allow();
  const raw = readFileSync(0, "utf8");
  if (!raw || !raw.trim()) allow();
  const payload = JSON.parse(raw);
  const input = payload.tool_input || payload.toolInput || payload.args || payload.arguments || payload;
  const cmd = input?.CommandLine || input?.commandLine || input?.command || "";
  if (typeof cmd !== "string" || !cmd.trim() || cmd.includes("\n") || cmd.includes("@'") || cmd.includes('@"')) {
    allow();
  }

  const hasRtk = Boolean(findRtk());
  const segments = cmd.split(/(\s*;\s*)/);
  let changed = false;
  for (let i = 0; i < segments.length; i += 2) {
    const next = rewriteSegment(segments[i], hasRtk);
    if (next !== segments[i]) {
      segments[i] = next;
      changed = true;
    }
  }
  if (changed) allow(segments.join(""));
  allow();
} catch {
  allow();
}
