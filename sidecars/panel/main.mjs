import { SidecarApp, Response } from "sidecar_sdk";
import { spawn, execFile } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync, statSync } from "node:fs";
import {
  getAddonsSnapshot, startInstallJob, startPresetJob, getJob, setupAddon, testAddon,
  setOutputMode, setPersistentConfig, toggleWatchdogConflict, scanIgnore, applyIgnore,
  cleanCache, getMemoryStats, clearMemory, syncWorkflowRule,
  setCosmicConfig, getCosmicState,
  getUserMemory, setUserMemory, syncUserMemoryRule, getMemoryGraphStats, clearMemoryGraph,
  syncSidecarViews, appendGrowingSummary, rebuildGrowingSummary,
  ensurePluginHooksActive, getReloadState, clearReloadNeeded, autoClearReloadIfAntigravityRestarted,
  setAutoReload, getRecentProjects, browseFolder, hasRunningJob
} from "./addons.mjs";
import {
  listConversationsForFresh, buildConversationSummary, createFreshConversation, computeFreshRecommendation
} from "./context-fresh.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = resolve(here, "../..");
const root = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
const guardDir = join(homedir(), ".gemini", "autocompact");
const quotaOptDir = join(homedir(), ".gemini", "config", "plugins", "quota-optimizer");
const cmdOutDir = join(homedir(), ".gemini", "antigravity", "cache", "cmd_out");
const exe = resolve(here, "../../AutoCompact.exe");

mkdirSync(root, { recursive: true });
const config = join(root, "settings.json");
const state = join(root, "status.json");
const historyFile = join(root, "history.json");
const guardStatsFile = join(root, "guard-stats.json");
const persistStatsFile = join(root, "persist-stats.json");
const intelStatsFile = join(root, "intel-stats.json");

const read = (p, other) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return other; } };

function writeAtomic(p, data) {
  const temp = `${p}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(data));
  renameSync(temp, p);
}

function check(x) {
  return x && Number.isInteger(x.threshold) && x.threshold >= 30 && x.threshold <= 95 && x.threshold % 5 === 0 &&
    typeof x.enabled === "boolean" && typeof x.notify === "boolean";
}

function fileStamp(files) {
  return files.map(f => {
    try {
      const st = statSync(f);
      return `${Math.round(st.mtimeMs)}:${st.size}`;
    } catch {
      return "0:0";
    }
  }).join("|");
}

const bootId = `${Date.now()}-${process.pid}`;
const codeFiles = [join(here, "main.mjs"), join(here, "addons.mjs")];
const uiFiles = [join(here, "index.html"), join(here, "cosmic.html"), join(here, "fresh.html"), join(pluginDir, "plugin.json")];
const initialCodeStamp = fileStamp(codeFiles);
let lastAutoLaunchAt = 0;

function getVersion() {
  const manifest = read(join(pluginDir, "plugin.json"), null);
  return typeof manifest?.version === "string" && manifest.version ? manifest.version : "2.7.0";
}

function getHooksActive() {
  const hooks = read(join(pluginDir, "hooks.json"), null);
  return Boolean(hooks?.["compact-guard"] && existsSync(join(pluginDir, "scripts", "compact-guard.mjs")));
}

function getReservePct(growth) {
  if (!Array.isArray(growth) || growth.length < 3) return 15;
  const sorted = growth.filter(n => typeof n === "number" && Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (sorted.length < 3) return 15;
  const p80 = sorted[Math.floor(0.8 * (sorted.length - 1))];
  return Math.round(Math.min(0.25, Math.max(0.10, p80)) * 100);
}

function parseIntLoose(s) {
  const digits = String(s || "").replace(/\D+/g, "");
  return digits ? Number(digits) : null;
}

function recordHistory(latest) {
  const loaded = read(historyFile, []);
  const list = Array.isArray(loaded) ? loaded : [];
  const raw = typeof latest?.last === "string" ? latest.last.trim() : "";
  if (raw && list[0]?.raw !== raw) {
    const timeMatch = raw.match(/^(\d{2}:\d{2})\s+(.*)$/);
    const time = timeMatch ? timeMatch[1] : "";
    const arrowMatch = raw.match(/(\d[\d\s\u00a0\u202f]*)\s*→\s*(\d[\d\s\u00a0\u202f]*)/);
    const before = arrowMatch ? parseIntLoose(arrowMatch[1]) : null;
    const after = arrowMatch ? parseIntLoose(arrowMatch[2]) : null;
    const saved = before != null && after != null ? Math.max(0, before - after) : null;
    const pct = before && saved != null ? Math.round((saved * 1000) / before) / 10 : null;
    const ts = typeof latest?.time === "number" && Number.isFinite(latest.time) ? latest.time : Date.now();
    list.unshift({ ts, time, raw, before, after, saved, pct });
    const trimmed = list.slice(0, 50);
    try { writeAtomic(historyFile, trimmed); } catch { }
    return trimmed;
  }
  return list;
}

function computeTotals(history) {
  let compactions = 0;
  let savedTokens = 0;
  for (const item of history) {
    if (typeof item?.saved === "number" && Number.isFinite(item.saved) && item.saved > 0) {
      compactions += 1;
      savedTokens += item.saved;
    }
  }
  return { compactions, savedTokens };
}

function getThreads() {
  const tokens = read(join(guardDir, "tokens.json"), {});
  if (!tokens || typeof tokens !== "object") return [];
  const out = [];
  for (const [id, entry] of Object.entries(tokens)) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) continue;
    const used = Number(entry?.used) || 0;
    const max = Number(entry?.max) || 0;
    if (used <= 0 || max <= 0) continue;
    const stPath = join(guardDir, `state-${id}.json`);
    const st = read(stPath, {});
    const rawGrowth = Array.isArray(st?.growth) ? st.growth : [];
    const growth = rawGrowth
      .filter(n => typeof n === "number" && Number.isFinite(n) && n >= 0)
      .slice(-12)
      .map(n => Math.round(n * 1000) / 10);
    const reserve = getReservePct(rawGrowth);
    const pct = Math.min(100, Math.round((used * 1000) / max) / 10);
    const floor = typeof st?.floor === "number" && Number.isFinite(st.floor) && st.floor < 1
      ? Math.round(st.floor * 1000) / 10
      : null;
    let updatedAt = null;
    try { updatedAt = statSync(stPath).mtimeMs; } catch { }
    out.push({
      id,
      shortId: id.slice(0, 8),
      used,
      max,
      pct,
      reserve,
      samples: rawGrowth.length,
      growth,
      resume: Boolean(st?.resume),
      floor,
      updatedAt
    });
  }
  out.sort((a, b) => b.used - a.used);
  return out;
}

function getCmdOutCount() {
  try {
    return readdirSync(cmdOutDir, { withFileTypes: true }).filter(d => d.isFile()).length;
  } catch {
    return 0;
  }
}

function getEcosystem() {
  return {
    rtk: existsSync(join(quotaOptDir, "scripts", "rtk_rewrite_hook.py")),
    readGuard: existsSync(join(quotaOptDir, "scripts", "read_guard_hook.py")),
    watchdog: existsSync(join(quotaOptDir, "scripts", "context_watchdog_hook.py")),
    agents: existsSync(join(quotaOptDir, "agents", "scout.md")) || existsSync(join(quotaOptDir, "agents", "fast-worker.md")),
    cmdOutCount: getCmdOutCount()
  };
}

let rtkCache = { at: 0, data: { available: false } };
let rtkPending = false;

function getIntelStats() {
  const s = read(intelStatsFile, null);
  return {
    verifyCatches: Number(s?.verifyCatches) || 0,
    contextBriefs: Number(s?.contextBriefs) || 0,
    lessonsLearned: Number(s?.lessonsLearned) || 0,
    updatedAt: Number(s?.updatedAt) || 0
  };
}

function getPersistentStats() {
  const s = read(persistStatsFile, null);
  return {
    tasksUnstuck: Number(s?.tasksUnstuck) || 0,
    loopsBroken: Number(s?.loopsBroken) || 0,
    autoContinues: Number(s?.autoContinues) || 0,
    lastEvent: typeof s?.lastEvent === "string" ? s.lastEvent : "",
    updatedAt: Number(s?.updatedAt) || 0
  };
}

function getReadGuardStats() {
  const s = read(guardStatsFile, null);
  const blocked = Number(s?.blocked) || 0;
  const capped = Number(s?.capped) || 0;
  const deduped = Number(s?.deduped) || 0;
  const distilled = Number(s?.distilled) || 0;
  const savedBytes = Math.max(0, Number(s?.savedBytes) || 0);
  return {
    blocked,
    capped,
    deduped,
    distilled,
    savedBytes,
    savedTokens: Math.round(savedBytes / 4),
    updatedAt: Number(s?.updatedAt) || 0
  };
}

function findRtkBin() {
  const local = join(homedir(), ".local", "bin", "rtk.exe");
  if (existsSync(local)) return local;
  const winget = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Microsoft", "WinGet", "Links", "rtk.exe");
  if (existsSync(winget)) return winget;
  return "rtk";
}

function refreshRtk(force = false) {
  if (rtkPending) return;
  if (!force && Date.now() - rtkCache.at < 30000) return;
  rtkPending = true;
  try {
    execFile(findRtkBin(), ["gain", "--format", "json"], { timeout: 2500, windowsHide: true }, (err, stdout) => {
      try {
        if (err || !stdout) {
          rtkCache = { at: Date.now(), data: { available: false } };
        } else {
          const parsed = JSON.parse(stdout);
          const s = parsed?.summary;
          if (s && typeof s === "object") {
            rtkCache = {
              at: Date.now(),
              data: {
                available: true,
                commands: Number(s.total_commands) || 0,
                input: Number(s.total_input) || 0,
                output: Number(s.total_output) || 0,
                saved: Number(s.total_saved) || 0,
                pct: Math.round((Number(s.avg_savings_pct) || 0) * 10) / 10
              }
            };
          } else {
            rtkCache = { at: Date.now(), data: { available: false } };
          }
        }
      } catch {
        rtkCache = { at: Date.now(), data: { available: false } };
      } finally {
        rtkPending = false;
      }
    });
  } catch {
    rtkCache = { at: Date.now(), data: { available: false } };
    rtkPending = false;
  }
}

function info() {
  refreshRtk(false);
  const cfg = read(config, null);
  const validCfg = check(cfg) ? cfg : { enabled: true, threshold: 50, notify: true };
  const latest = read(state, {});
  const history = recordHistory(latest);
  const totals = computeTotals(history);
  const snap = getAddonsSnapshot(validCfg.enabled);
  const online = Date.now() - latest.time < 30000;
  return {
    config: validCfg,
    online,
    busy: Boolean(latest.busy),
    used: latest.used || 0,
    max: latest.max || 0,
    last: latest.last || "",
    connected: !!latest.connected,
    version: getVersion(),
    uiVersion: fileStamp(uiFiles),
    bootId,
    reloadState: getReloadState(),
    autoReload: snap.autoReload,
    recentProjects: getRecentProjects(),
    hooksActive: getHooksActive(),
    threads: getThreads(),
    ecosystem: getEcosystem(),
    history,
    totals,
    rtk: rtkCache.data,
    readGuardStats: getReadGuardStats(),
    persistentMode: snap.persistentMode,
    cosmic: snap.cosmic,
    cosmicState: snap.cosmicState,
    contextFresh: snap.contextFresh,
    activeThread: {
      id: typeof latest.threadId === "string" ? latest.threadId : "",
      title: typeof latest.threadTitle === "string" ? latest.threadTitle : "",
      projectId: typeof latest.threadProjectId === "string" ? latest.threadProjectId : ""
    },
    freshStatus: computeFreshRecommendation(latest.used || 0, latest.max || 0, 0),
    userMemory: getUserMemory(),
    memoryGraphStats: getMemoryGraphStats(),
    persistentStats: getPersistentStats(),
    intelStats: getIntelStats(),
    memoryStats: getMemoryStats(),
    addonsSummary: {
      score: snap.score,
      configuredCount: snap.configuredCount,
      totalCount: snap.totalCount,
      activeWithCore: snap.activeWithCore,
      totalWithCore: snap.totalWithCore,
      activeAddons: snap.addons.filter(a => a.configured).map(a => ({ id: a.id, name: a.name, managedBy: a.managedBy })),
      watchdogConflict: snap.watchdogConflict,
      outputMode: snap.outputMode
    }
  };
}

function launch() {
  if (!existsSync(exe)) return;
  const child = spawn(exe, ["--hosted", String(process.pid)], { cwd: here, windowsHide: true, stdio: "ignore" });
  child.on("error", () => console.warn("Démarrage du moniteur impossible."));
  child.unref();
}

function ensureAutoCompact() {
  const cfg = read(config, null);
  const validCfg = check(cfg) ? cfg : { enabled: true, threshold: 50, notify: true };
  if (!validCfg.enabled) {
    writeAtomic(config, { ...validCfg, enabled: true });
    if (!info().online) launch();
    return true;
  }
  return false;
}

const app = new SidecarApp();
for (const name of ["latin.woff2", "latin-ext.woff2"]) {
  const fp = join(here, name);
  if (!existsSync(fp)) continue;
  const bytes = readFileSync(fp);
  app.page("/" + name, () => new Response(bytes, { contentType: "font/woff2", headers: { "Cache-Control": "private, max-age=86400" } }));
}
app.page("/assets/cosmic-logo.svg", () => {
  const fp = join(pluginDir, "assets", "cosmic-logo.svg");
  if (!existsSync(fp)) return new Response("not found", { status: 404, contentType: "text/plain" });
  return new Response(readFileSync(fp), { contentType: "image/svg+xml", headers: { "Cache-Control": "private, max-age=86400" } });
});
for (const path of ["/", "/panel"]) app.page(path, () => readFileSync(join(here, "index.html"), "utf8"));
app.page("/cosmic", () => readFileSync(join(here, "cosmic.html"), "utf8"));
app.page("/fresh", () => readFileSync(join(here, "fresh.html"), "utf8"));
app.api("/status", () => info());
app.api("/apply", (x) => {
  if (!check(x)) throw new Error("Paramètres invalides");
  writeAtomic(config, { enabled: x.enabled, threshold: x.threshold, notify: x.notify });
  if (x.enabled && !info().online) launch();
  return info();
});
app.api("/start", () => { launch(); return info(); });
app.api("/addons/list", () => {
  const cfg = read(config, null);
  return getAddonsSnapshot(check(cfg) ? cfg.enabled : true);
});
app.api("/addons/install", (x) => startInstallJob(String(x?.id || "")));
app.api("/addons/preset", (x) => startPresetJob(String(x?.id || ""), ensureAutoCompact));
app.api("/addons/job", (x) => {
  const job = getJob(String(x?.jobId || ""));
  if (!job) throw new Error("Job introuvable");
  return job;
});
app.api("/addons/setup", (x) => {
  const res = setupAddon(String(x?.id || ""), Boolean(x?.enabled));
  const cfg = read(config, null);
  return { ...res, snapshot: getAddonsSnapshot(check(cfg) ? cfg.enabled : true) };
});
app.api("/addons/test", (x) => testAddon(String(x?.id || "")));
app.api("/tools/output-mode", (x) => {
  setOutputMode(String(x?.mode || "off"));
  const cfg = read(config, null);
  return getAddonsSnapshot(check(cfg) ? cfg.enabled : true);
});
app.api("/tools/persistent-config", (x) => {
  setPersistentConfig(x || {});
  const cfg = read(config, null);
  return { snapshot: getAddonsSnapshot(check(cfg) ? cfg.enabled : true), status: info() };
});
app.api("/tools/cosmic-config", (x) => {
  setCosmicConfig(x || {});
  const cfg = read(config, null);
  return { snapshot: getAddonsSnapshot(check(cfg) ? cfg.enabled : true), status: info() };
});
app.api("/tools/user-memory", (x) => {
  setUserMemory(x || {});
  const cfg = read(config, null);
  return { snapshot: getAddonsSnapshot(check(cfg) ? cfg.enabled : true), status: info() };
});
app.api("/tools/clear-memory-graph", () => clearMemoryGraph());
app.api("/tools/fresh/list", () => {
  const latest = read(state, {});
  const cfg = read(config, null);
  const snap = getAddonsSnapshot(check(cfg) ? cfg.enabled : true);
  return {
    enabled: Boolean(snap.contextFresh?.enabled),
    activeId: typeof latest.threadId === "string" ? latest.threadId : "",
    conversations: listConversationsForFresh()
  };
});
app.api("/tools/fresh/preview", (x) => {
  const id = String(x?.conversationId || "").trim();
  const latest = read(state, {});
  const fallbackId = typeof latest.threadId === "string" ? latest.threadId : "";
  return buildConversationSummary(id || fallbackId);
});
app.api("/tools/fresh/create", async (x) => {
  return await createFreshConversation(
    {
      sourceId: x?.sourceId || "",
      title: x?.title || "",
      prompt: x?.prompt || "",
      model: x?.model || "pro",
      memoryNote: x?.memoryNote || "",
      saveToMemory: x?.saveToMemory !== false
    },
    { appendMemory: (entry) => appendGrowingSummary(entry) }
  );
});
app.api("/tools/memory/sync-from-thread", (x) => {
  const latest = read(state, {});
  const convId = String(x?.conversationId || latest.threadId || "").trim();
  if (!convId) throw new Error("Aucune discussion active détectée.");
  const summary = buildConversationSummary(convId);
  const projectLabel = summary.projectId && summary.projectId !== "outside-of-project"
    ? summary.projectId.split(/[\\/]/).filter(Boolean).pop() || "Général"
    : "Général";
  appendGrowingSummary({
    id: summary.id,
    project: projectLabel,
    title: summary.title.replace(/^Suite\s*:\s*/i, "").trim(),
    summary: summary.memoryNote
  });
  return { ok: true, status: info(), summary };
});
app.api("/tools/memory/rebuild-summary", () => {
  const res = rebuildGrowingSummary();
  return { ...res, status: info() };
});
app.api("/tools/watchdog-fix", (x) => {
  toggleWatchdogConflict(Boolean(x?.disable));
  const cfg = read(config, null);
  return getAddonsSnapshot(check(cfg) ? cfg.enabled : true);
});
app.api("/tools/ignore-scan", (x) => scanIgnore(String(x?.dir || "")));
app.api("/tools/ignore-apply", (x) => applyIgnore(String(x?.dir || "")));
app.api("/tools/clean-cache", () => cleanCache());
app.api("/tools/clear-memory", () => clearMemory());
app.api("/reload/antigravity", () => {
  if (!existsSync(exe)) throw new Error("Launcher introuvable.");
  const child = spawn(exe, ["--restart-antigravity"], { cwd: here, windowsHide: true, stdio: "ignore", detached: true });
  child.unref();
  return { ok: true };
});
app.api("/reload/dismiss", () => ({ ok: true, reloadState: clearReloadNeeded() }));
app.api("/tools/auto-reload", (x) => ({ ok: true, autoReload: setAutoReload(Boolean(x?.enabled)) }));
app.api("/tools/open-launcher", () => {
  if (!existsSync(exe)) throw new Error("Launcher introuvable.");
  const child = spawn(exe, ["--show"], { cwd: here, windowsHide: true, stdio: "ignore", detached: true });
  child.unref();
  return { ok: true };
});
app.api("/tools/open-config", () => {
  const child = spawn("explorer.exe", [root], { windowsHide: false, stdio: "ignore", detached: true });
  child.unref();
  return { ok: true };
});
app.api("/tools/browse-folder", () => browseFolder());
app.api("/tools/recent-projects", () => ({ projects: getRecentProjects() }));

ensurePluginHooksActive();
syncSidecarViews();
autoClearReloadIfAntigravityRestarted();
syncWorkflowRule();
syncUserMemoryRule();
refreshRtk(true);

const supervisor = setInterval(() => {
  try {
    autoClearReloadIfAntigravityRestarted();
    if (!hasRunningJob() && fileStamp(codeFiles) !== initialCodeStamp) {
      clearInterval(supervisor);
      setTimeout(() => process.exit(0), 250);
      return;
    }
    const cfg = read(config, null);
    const enabled = check(cfg) ? cfg.enabled : true;
    const latest = read(state, {});
    const offlineFor = Date.now() - (Number(latest?.time) || 0);
    if (enabled && offlineFor > 45000 && Date.now() - lastAutoLaunchAt > 60000) {
      lastAutoLaunchAt = Date.now();
      launch();
    }
  } catch { }
}, 4000);
supervisor.unref?.();

await app.run();
launch();
