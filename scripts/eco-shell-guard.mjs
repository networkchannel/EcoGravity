#!/usr/bin/env node
// EcoGravity v3.0.0 — eco-shell-guard.mjs
// Hook PreToolUse pour run_command (100 % Node.js, fail-open).
// - Préfixe les commandes CLI verbeuses sûres par RTK et calme robocopy.
// - Utilise eco-distill.mjs (distillateur intelligent préservant 100 % des erreurs + stack traces)
//   sur les runners de tests/builds/linters non gérés par RTK et sorties PowerShell verbeuses.

import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ECO_CAP_PS1 = resolve(HERE, "eco-cap.ps1");
const ECO_DISTILL_MJS = resolve(HERE, "eco-distill.mjs");

const SAFE_COMMANDS = new Set([
  "git", "cargo", "rg", "gh", "glab", "npm", "pnpm", "yarn", "npx",
  "pytest", "pip", "pip3", "docker", "kubectl", "go", "tsc",
  "eslint", "vitest", "jest", "ctest", "ruff", "mypy",
  "dotnet", "mvn", "gradle", "psql", "prisma"
]);

const DISTILL_COMMANDS = new Set([
  "pytest", "jest", "vitest", "tsc", "eslint", "ruff", "mypy",
  "dotnet", "cargo", "mvn", "gradle", "ctest", "npm", "pnpm", "yarn", "npx", "go"
]);

const VERBOSE_PS_COMMANDS = new Set([
  "get-childitem", "gci", "dir", "select-string", "sls",
  "get-content", "gc", "type", "get-process", "get-service",
  "netstat", "tasklist", "ipconfig", "systeminfo",
  "dotnet", "npm", "npx", "pytest", "node", "python", "cargo", "go", "git"
]);

const FORBIDDEN_SUB = new Set([
  "ls", "wc", "find", "head", "tail", "cat", "read", "echo", "dir",
  "diff", "grep", "tree", "wget"
]);

const GIT_READ_SUB = new Set(["status", "log", "diff", "show", "branch", "tag", "blame", "grep", "ls-files", "rev-parse"]);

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
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(";")) {
    if (!dir) continue;
    const candidate = join(dir.trim(), "rtk.exe");
    if (existsSync(candidate)) return { path: candidate, inPath: true };
  }
  const local = join(homedir(), ".local", "bin", "rtk.exe");
  if (existsSync(local)) return { path: local, inPath: false };
  const winget = join(homedir(), "AppData", "Local", "Microsoft", "WinGet", "Links", "rtk.exe");
  if (existsSync(winget)) return { path: winget, inPath: false };
  return null;
}

function hasQuotaOptimizerShellHook() {
  const qoDir = join(homedir(), ".gemini", "config", "plugins", "quota-optimizer");
  const script = join(qoDir, "scripts", "rtk_rewrite_hook.py");
  if (!existsSync(script)) return false;
  try {
    const hooks = JSON.parse(readFileSync(join(qoDir, "hooks.json"), "utf8"));
    for (const [key, entry] of Object.entries(hooks || {})) {
      if (/rtk/i.test(key) || JSON.stringify(entry).includes("rtk_rewrite_hook")) {
        return entry?.enabled !== false;
      }
    }
    return true;
  } catch {
    return true;
  }
}

function rewriteSegment(seg, rtkInfo) {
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

  if (!rtkInfo) return seg;
  const parts = trimmed.split(/\s+/);
  const cmd = parts[0].toLowerCase().replace(/\.exe$/, "");
  const sub = (parts[1] || "").toLowerCase();
  if (!SAFE_COMMANDS.has(cmd) || FORBIDDEN_SUB.has(sub)) return seg;
  if (cmd === "git" && ["commit", "push", "pull", "rebase", "merge", "checkout", "switch", "reset", "add", "rm"].includes(sub)) {
    return seg;
  }
  const prefix = rtkInfo.inPath ? "rtk" : `& '${rtkInfo.path.replace(/'/g, "''")}'`;
  return `${prefix} ${trimmed}`;
}

function shouldWrapWithDistill(cmd) {
  if (!existsSync(ECO_DISTILL_MJS)) return false;
  const trimmed = cmd.trim();
  if (!trimmed || /[;|<>=`]|\$\(|eco-distill\.mjs|eco-cap\.ps1/i.test(trimmed)) return false;
  const parts = trimmed.split(/\s+/);
  const first = parts[0].toLowerCase().replace(/\.exe$/, "");
  if (DISTILL_COMMANDS.has(first)) return true;
  if (VERBOSE_PS_COMMANDS.has(first)) {
    if (first === "git") {
      const sub = (parts[1] || "").toLowerCase();
      return GIT_READ_SUB.has(sub);
    }
    return true;
  }
  return false;
}

function shouldWrapWithEcoCap(cmd) {
  if (!existsSync(ECO_CAP_PS1)) return false;
  const trimmed = cmd.trim();
  if (!trimmed || /[;|<>=`]|\$\(|eco-cap\.ps1/i.test(trimmed)) return false;
  const parts = trimmed.split(/\s+/);
  const first = parts[0].toLowerCase().replace(/\.exe$/, "");
  if (!VERBOSE_PS_COMMANDS.has(first)) return false;
  if (first === "git") {
    const sub = (parts[1] || "").toLowerCase();
    return GIT_READ_SUB.has(sub);
  }
  return true;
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

  const rtkInfo = findRtk();
  const segments = cmd.split(/(\s*;\s*)/);
  let changed = false;
  for (let i = 0; i < segments.length; i += 2) {
    const next = rewriteSegment(segments[i], rtkInfo);
    if (next !== segments[i]) {
      segments[i] = next;
      changed = true;
    }
  }
  if (changed) allow(segments.join(""));

  if (!hasQuotaOptimizerShellHook()) {
    if (shouldWrapWithDistill(cmd)) {
      const escapedDistill = ECO_DISTILL_MJS.replace(/'/g, "''");
      allow(`& { ${cmd.trim()} } 2>&1 | Out-String -Stream -Width 240 | node '${escapedDistill}' --stdin`);
    }
    if (shouldWrapWithEcoCap(cmd)) {
      const escapedCap = ECO_CAP_PS1.replace(/'/g, "''");
      allow(`(${cmd.trim()}) 2>&1 | & '${escapedCap}'`);
    }
  }
  allow();
} catch {
  allow();
}
