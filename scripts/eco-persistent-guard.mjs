#!/usr/bin/env node
// EcoGravity — eco-persistent-guard.mjs
// Hooks PreToolUse + PostToolUse + PreInvocation + Stop pour empêcher
// les commandes terminal bloquantes et les boucles infinies (100 % Node.js, fail-open).

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, unlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

const ID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const GUARD_DIR = join(homedir(), ".gemini", "autocompact");
const DATA_DIR = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
const ADDONS_FILE = join(DATA_DIR, "addons.json");
const SETTINGS_FILE = join(DATA_DIR, "settings.json");
const STATS_FILE = join(DATA_DIR, "persist-stats.json");

const EXEMPT_TOOLS = new Set(["update_steps", "update_focus"]);

function readJson(path, fallback) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return fallback; }
}

function writeAtomic(path, data) {
  mkdirSync(join(path, ".."), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), "utf8");
  renameSync(tmp, path);
}

function readPersistentCfg() {
  const raw = readJson(ADDONS_FILE, {})?.persistentMode;
  const stall = Math.max(60, Math.min(900, Math.round(Number(raw?.stallSeconds) || 180)));
  const repeats = Math.max(2, Math.min(6, Math.round(Number(raw?.maxRepeats) || 3)));
  return {
    enabled: Boolean(raw?.enabled),
    stallSeconds: stall,
    maxRepeats: repeats,
    autoContinue: raw?.autoContinue !== false
  };
}

function readThresholdRatio() {
  const t = Number(readJson(SETTINGS_FILE, {})?.threshold);
  return Number.isFinite(t) && t > 0 && t <= 100 ? t / 100 : 0.50;
}

function recordStat(kind, lastEvent) {
  try {
    const cur = readJson(STATS_FILE, {}) || {};
    const next = {
      tasksUnstuck: Number(cur.tasksUnstuck) || 0,
      loopsBroken: Number(cur.loopsBroken) || 0,
      autoContinues: Number(cur.autoContinues) || 0,
      lastEvent: String(lastEvent || cur.lastEvent || "").slice(0, 120),
      updatedAt: Date.now()
    };
    if (kind === "task") next.tasksUnstuck += 1;
    else if (kind === "loop") next.loopsBroken += 1;
    else if (kind === "continue") next.autoContinues += 1;
    writeAtomic(STATS_FILE, next);
  } catch { }
}

function out(obj) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}

function normalizeArgs(obj) {
  if (obj === null || obj === undefined) return "";
  if (typeof obj === "string") return obj.replace(/\s+/g, " ").trim();
  if (typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(normalizeArgs);
  const sorted = {};
  for (const k of Object.keys(obj).sort()) {
    if (k === "NotificationTimeoutSeconds" || k === "WaitMsBeforeAsync" || k === "toolSummary") continue;
    sorted[k] = normalizeArgs(obj[k]);
  }
  return sorted;
}

function fingerprint(toolName, args) {
  const raw = `${toolName}:${JSON.stringify(normalizeArgs(args))}`;
  return createHash("sha1").update(raw).digest("hex").slice(0, 16);
}

function isBlockingInteractive(cmd) {
  const t = String(cmd || "").trim();
  if (!t) return null;
  if (/^\s*(pause|read-host|cmd(\.exe)?\s+\/k|python3?|node|irb)\s*$/i.test(t)) {
    return "commande interactive bloquante";
  }
  if (/^ssh(\.exe)?\s+\S+$/i.test(t) && !/BatchMode=yes/i.test(t)) {
    return "session SSH interactive sans BatchMode=yes";
  }
  return null;
}

function addNonInteractiveFlags(cmd) {
  const t = String(cmd || "").trim();
  if (!t || /[;|<>]/.test(t)) return t;
  if (/^winget(\.exe)?\s+install\b/i.test(t)) {
    let next = t;
    if (!/--accept-source-agreements\b/i.test(next)) next += " --accept-source-agreements";
    if (!/--accept-package-agreements\b/i.test(next)) next += " --accept-package-agreements";
    return next;
  }
  if (/^pip3?(\.exe)?\s+install\b/i.test(t) && !/--no-input\b/i.test(t)) {
    return `${t} --no-input`;
  }
  if (/^npm(\.cmd)?\s+(install|i|ci)\b/i.test(t)) {
    let next = t;
    if (!/--no-audit\b/i.test(next)) next += " --no-audit";
    if (!/--no-fund\b/i.test(next)) next += " --no-fund";
    return next;
  }
  return t;
}

function handlePreToolUse(e, cfg, state, statePath) {
  const toolName = String(e?.toolCall?.name || e?.tool_name || e?.toolName || "").toLowerCase();
  const args = e?.toolCall?.args || e?.tool_input || e?.toolInput || e?.args || {};
  if (!toolName || typeof args !== "object") return {};

  const isDaemon = args.IsDaemon === true || String(args.IsDaemon).toLowerCase() === "true";
  const overwrite = {};

  if (toolName === "run_command" && !isDaemon) {
    const cmd = typeof args.CommandLine === "string" ? args.CommandLine : "";
    const blockedReason = isBlockingInteractive(cmd);
    if (blockedReason) {
      recordStat("loop", `Commande bloquante bloquée (${blockedReason})`);
      return {
        decision: "deny",
        reason: `EcoGravity Persistent Mode : ${blockedReason} bloquée pour éviter un freeze. Utilise une variante non interactive.`
      };
    }
    const nextCmd = addNonInteractiveFlags(cmd);
    if (nextCmd !== cmd) overwrite.CommandLine = nextCmd;
    if (args.NotificationTimeoutSeconds === undefined || args.NotificationTimeoutSeconds === null) {
      overwrite.NotificationTimeoutSeconds = Math.min(cfg.stallSeconds, 180);
    }
  }

  const exemptManage = toolName === "manage_task" && ["list", "status"].includes(String(args.Action || "").toLowerCase());
  if (!EXEMPT_TOOLS.has(toolName) && !exemptManage) {
    const fp = fingerprint(toolName, args);
    const history = Array.isArray(state.history) ? state.history : [];
    const nextHist = [...history, fp].slice(-10);
    state.history = nextHist;

    let consecutive = 0;
    for (let i = nextHist.length - 1; i >= 0; i--) {
      if (nextHist[i] === fp) consecutive += 1;
      else break;
    }

    const len = nextHist.length;
    const pingPong = len >= 4 &&
      nextHist[len - 1] === nextHist[len - 3] &&
      nextHist[len - 2] === nextHist[len - 4] &&
      nextHist[len - 1] !== nextHist[len - 2];

    if (consecutive >= cfg.maxRepeats || pingPong) {
      if (statePath) try { writeAtomic(statePath, state); } catch { }
      const why = pingPong
        ? `oscillation détectée sur ${toolName} (motif A-B-A-B)`
        : `${consecutive} appels identiques consécutifs sur ${toolName}`;
      recordStat("loop", `Boucle coupée : ${toolName}`);
      return {
        decision: "deny",
        reason: `EcoGravity Persistent Mode : ${why}. Change d'approche ou diagnostique la cause avant de réessayer.`
      };
    }
  }

  if (statePath) try { writeAtomic(statePath, state); } catch { }
  if (Object.keys(overwrite).length > 0) return { decision: "allow", overwrite };
  return { decision: "allow" };
}

function handlePostToolUse(e, state, statePath) {
  const toolName = String(e?.toolCall?.name || e?.tool_name || e?.toolName || "");
  if (e?.error) {
    state.consecutiveErrors = (Number(state.consecutiveErrors) || 0) + 1;
    state.lastErrorTool = toolName;
  } else {
    state.consecutiveErrors = 0;
    state.nudgeSent = false;
  }
  if (statePath) try { writeAtomic(statePath, state); } catch { }
  return {};
}

function handlePreInvocation(e, cfg, id, state, statePath) {
  if (e.invocationNum === 0) state.autoContinues = 0;
  const injectSteps = [];

  if (id) {
    const unstuckPath = join(GUARD_DIR, `unstuck-${id}.json`);
    if (existsSync(unstuckPath)) {
      let info = {};
      try { info = JSON.parse(readFileSync(unstuckPath, "utf8")) || {}; } catch { }
      try { unlinkSync(unstuckPath); } catch { }
      const summary = String(info.summary || "commande terminal").slice(0, 80);
      injectSteps.push({
        systemMessage: {
          systemMessage: `EcoGravity Persistent Mode : la tâche bloquée « ${summary} » a été interrompue automatiquement après inactivité. Contourne la cause (timeout plus court, option non interactive ou autre commande) et termine la tâche en cours.`,
          metadata: { user_markdown: "> ✦　**Persistent Mode · tâche terminal bloquée libérée**" }
        }
      });
    }
  }

  if ((Number(state.consecutiveErrors) || 0) >= cfg.maxRepeats && !state.nudgeSent) {
    state.nudgeSent = true;
    const tool = state.lastErrorTool || "outil";
    recordStat("loop", `Recadrage après erreurs répétées (${tool})`);
    injectSteps.push({
      systemMessage: {
        systemMessage: `EcoGravity Persistent Mode : ${state.consecutiveErrors} erreurs consécutives détectées (dernière sur ${tool}). Arrête de répéter la même tentative, inspecte l'erreur racine et change de méthode.`
      }
    });
  }

  if (statePath) try { writeAtomic(statePath, state); } catch { }
  if (injectSteps.length > 0) return { injectSteps };
  return {};
}

function handleStop(e, cfg, id, state, statePath) {
  if (!cfg.autoContinue) return {};
  if (e.continuationActive) return {};
  if (!["MAX_INVOCATIONS", "ERROR"].includes(e.terminationReason)) return {};
  const count = Number(state.autoContinues) || 0;
  if (count >= 2) return {};

  if (id) {
    const tokens = readJson(join(GUARD_DIR, "tokens.json"), {})[id];
    if (tokens?.used && tokens?.max) {
      const ratio = tokens.used / tokens.max;
      if (ratio >= readThresholdRatio() - 0.05) return {};
    }
  }

  state.autoContinues = count + 1;
  if (statePath) try { writeAtomic(statePath, state); } catch { }
  recordStat("continue", `Reprise auto après ${e.terminationReason}`);
  return {
    decision: "continue",
    reason: "EcoGravity Persistent Mode : reprise automatique après interruption. Contourne l'obstacle avec une autre approche et termine proprement."
  };
}

try {
  const cfg = readPersistentCfg();
  if (!cfg.enabled) out({});
  const raw = readFileSync(0, "utf8");
  if (!raw || !raw.trim()) out({});
  const e = JSON.parse(raw);
  const id = typeof e.conversationId === "string" && ID_RE.test(e.conversationId) ? e.conversationId : "";
  const statePath = id ? join(GUARD_DIR, `persist-${id}.json`) : "";
  const state = statePath ? readJson(statePath, { history: [], consecutiveErrors: 0, autoContinues: 0, nudgeSent: false }) : { history: [], consecutiveErrors: 0, autoContinues: 0, nudgeSent: false };

  switch (e.hookEventName) {
    case "PreToolUse": out(handlePreToolUse(e, cfg, state, statePath)); break;
    case "PostToolUse": out(handlePostToolUse(e, state, statePath)); break;
    case "PreInvocation": out(handlePreInvocation(e, cfg, id, state, statePath)); break;
    case "Stop": out(handleStop(e, cfg, id, state, statePath)); break;
    default: out({});
  }
} catch {
  out({});
}
