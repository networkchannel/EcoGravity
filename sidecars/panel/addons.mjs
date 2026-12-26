import { spawn, execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  readFileSync, writeFileSync, renameSync, mkdirSync, existsSync,
  readdirSync, statSync, rmSync, unlinkSync
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HOME = homedir();
const LOCAL_APPDATA = process.env.LOCALAPPDATA || join(HOME, "AppData", "Local");
const APPDATA = process.env.APPDATA || join(HOME, "AppData", "Roaming");
const LOCAL_BIN = join(HOME, ".local", "bin");
const WINGET_LINKS = join(LOCAL_APPDATA, "Microsoft", "WinGet", "Links");
const NPM_GLOBAL = join(APPDATA, "npm");

const ROOT = join(LOCAL_APPDATA, "AutoCompact-AG");
const ADDONS_CFG = join(ROOT, "addons.json");
const PLUGIN_DIR = resolve(HOME, ".gemini", "config", "plugins", "autocompact");
const PLUGIN_HOOKS = join(PLUGIN_DIR, "hooks.json");
const PLUGIN_MCP = join(PLUGIN_DIR, "mcp_config.json");
const PLUGIN_RULES_DIR = join(PLUGIN_DIR, "rules");
const PLUGIN_OUTPUT_RULE = join(PLUGIN_RULES_DIR, "ecogravity-output.md");
const PLUGIN_WORKFLOW_RULE = join(PLUGIN_RULES_DIR, "ecogravity-workflow.md");
const PLUGIN_COSMIC_RULE = join(PLUGIN_RULES_DIR, "ecogravity-cosmic.md");
const PLUGIN_USER_MEM_RULE = join(PLUGIN_RULES_DIR, "ecogravity-user-memory.md");
const PLUGIN_AGENTS_DIR = join(PLUGIN_DIR, "agents");

const QO_DIR = join(HOME, ".gemini", "config", "plugins", "quota-optimizer");
const QO_HOOKS = join(QO_DIR, "hooks.json");
const QO_MCP = join(QO_DIR, "mcp_config.json");
const QO_AGENTS = join(QO_DIR, "agents");
const QO_SCRIPTS = join(QO_DIR, "scripts");

const CMD_OUT_DIR = join(HOME, ".gemini", "antigravity", "cache", "cmd_out");
const MEMORY_DIR = join(ROOT, "memory");
const USER_MEMORY_FILE = join(ROOT, "user-memory.json");
const MEMORY_GRAPH_FILE = join(ROOT, "memory-graph.jsonl");
const COSMIC_STATE_FILE = join(ROOT, "cosmic-state.json");
const RELOAD_FILE = join(ROOT, "reload-needed.json");
const PLUGIN_SIDECAR = join(PLUGIN_DIR, "sidecars", "panel", "sidecar.json");
const NATIVE_HOOK_KEYS = ["eco-read-guard", "eco-shell-guard", "eco-persistent-mode", "eco-auto-verify", "eco-smart-context", "eco-memory", "eco-cosmic-router", "eco-user-memory", "eco-context-fresh"];
const HOT_TOGGLE_IDS = new Set(["rtk", "eco-read-guard", "flash-agents", "persistent-mode", "auto-verify", "smart-context", "project-memory", "cosmic", "user-memory"]);
const COSMIC_MODES = ["auto", "low", "medium", "high", "xhigh", "ultra"];
const USER_TONE_PRESETS = {
  direct: "Tutoiement naturel, direct et humain. Zéro formule corporate ou obséquieuse (pas de « Bien sûr ! », « N'hésitez pas »).",
  pote: "Ton décontracté et complice comme un pote dev compétent : tutoiement, franc-parler, simple et efficace.",
  pro: "Professionnel mais détendu et clair : tutoiement ou neutralité sobre, sans jargon ni lourdeur.",
  custom: ""
};

mkdirSync(ROOT, { recursive: true });

function readJson(p, fallback) {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; }
}

function writeAtomic(p, data) {
  mkdirSync(resolve(p, ".."), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n", "utf8");
  renameSync(tmp, p);
}

function readAddonsCfg() {
  const d = readJson(ADDONS_CFG, {});
  return {
    outputMode: ["off", "concis", "caveman"].includes(d?.outputMode) ? d.outputMode : "off",
    readGuard: {
      enabled: Boolean(d?.readGuard?.enabled),
      maxLines: Number.isInteger(d?.readGuard?.maxLines) ? d.readGuard.maxLines : 180
    },
    shellGuard: { enabled: Boolean(d?.shellGuard?.enabled) },
    flashAgents: { enabled: Boolean(d?.flashAgents?.enabled) },
    persistentMode: {
      enabled: Boolean(d?.persistentMode?.enabled),
      stallSeconds: Math.max(60, Math.min(900, Math.round(Number(d?.persistentMode?.stallSeconds) || 180))),
      maxRepeats: Math.max(2, Math.min(6, Math.round(Number(d?.persistentMode?.maxRepeats) || 3))),
      autoContinue: d?.persistentMode?.autoContinue !== false
    },
    autoVerify: { enabled: Boolean(d?.autoVerify?.enabled) },
    smartContext: { enabled: Boolean(d?.smartContext?.enabled) },
    projectMemory: { enabled: Boolean(d?.projectMemory?.enabled) },
    userMemory: { enabled: Boolean(d?.userMemory?.enabled) },
    contextFresh: { enabled: Boolean(d?.contextFresh?.enabled) },
    cosmic: {
      enabled: Boolean(d?.cosmic?.enabled),
      mode: COSMIC_MODES.includes(d?.cosmic?.mode) ? d.cosmic.mode : "auto",
      customIdentity: d?.cosmic?.customIdentity !== false,
      showBadge: d?.cosmic?.showBadge !== false
    },
    autoReload: d?.autoReload !== false
  };
}

function saveAddonsCfg(cfg) {
  writeAtomic(ADDONS_CFG, cfg);
  return cfg;
}

function findExecutable(names) {
  const list = Array.isArray(names) ? names : [names];
  const pathDirs = (process.env.PATH || "").split(";").map(s => s.trim()).filter(Boolean);
  const dirs = [LOCAL_BIN, NPM_GLOBAL, WINGET_LINKS, ...pathDirs];
  for (const name of list) {
    const exts = name.includes(".") ? [""] : [".exe", ".cmd", ".bat", ""];
    for (const dir of dirs) {
      for (const ext of exts) {
        const candidate = join(dir, name + ext);
        try {
          if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
        } catch { }
      }
    }
  }
  return null;
}

let runtimeCache = { at: 0, data: null };
export function getRuntimes(force = false) {
  if (!force && runtimeCache.data && Date.now() - runtimeCache.at < 60000) return runtimeCache.data;
  const defs = {
    node: ["node"],
    npm: ["npm"],
    npx: ["npx"],
    uv: ["uv"],
    uvx: ["uvx"],
    python: ["python", "py"],
    winget: ["winget"],
    git: ["git"]
  };
  const data = {};
  for (const [k, names] of Object.entries(defs)) {
    const path = findExecutable(names);
    data[k] = { available: Boolean(path), path: path || "" };
  }
  runtimeCache = { at: Date.now(), data };
  return data;
}

function quoteWinArg(arg) {
  const s = String(arg ?? "");
  if (s === "") return '""';
  if (!/[\s"&|<>^()]/.test(s)) return s;
  return `"${s.replace(/"/g, '""')}"`;
}

function buildSpawn(cmd, args) {
  if (/\.cmd$|\.bat$/i.test(cmd)) {
    const comspec = process.env.ComSpec || "cmd.exe";
    const line = [quoteWinArg(cmd), ...args.map(quoteWinArg)].join(" ");
    return {
      file: comspec,
      args: ["/d", "/s", "/c", `"${line}"`],
      opts: { windowsHide: true, shell: false, windowsVerbatimArguments: true }
    };
  }
  return {
    file: cmd,
    args,
    opts: { windowsHide: true, shell: false }
  };
}

function execAsync(cmd, args, timeout = 5000) {
  return new Promise((resolvePromise) => {
    try {
      const spec = buildSpawn(cmd, args);
      execFile(spec.file, spec.args, { timeout, ...spec.opts }, (err, stdout, stderr) => {
        const out = [stdout, stderr].filter(Boolean).join("\n").trim();
        resolvePromise({ ok: !err, output: out || (err ? err.message : "OK") });
      });
    } catch (e) {
      resolvePromise({ ok: false, output: e.message });
    }
  });
}

function isQuotaOptHookActive(hookName) {
  const hooks = readJson(QO_HOOKS, null);
  const spec = hooks?.[hookName];
  if (!spec) return false;
  return spec.enabled !== false;
}

function getWatchdogConflict() {
  const hooks = readJson(QO_HOOKS, null);
  const spec = hooks?.["quota-context-watchdog"];
  if (!spec) return { present: false, active: false };
  return { present: true, active: spec.enabled !== false };
}

export function toggleWatchdogConflict(disable) {
  const hooks = readJson(QO_HOOKS, null);
  if (!hooks || !hooks["quota-context-watchdog"]) {
    throw new Error("Hook quota-context-watchdog introuvable.");
  }
  hooks["quota-context-watchdog"].enabled = !disable;
  writeAtomic(QO_HOOKS, hooks);
  markReloadNeeded("Rappel redondant quota-optimizer modifié");
  return getWatchdogConflict();
}

function getAntigravityPid() {
  try {
    const out = readFileSync(join(ROOT, "status.json"), "utf8");
    const s = JSON.parse(out);
    if (Number.isInteger(s?.agPid) && s.agPid > 0) return s.agPid;
  } catch { }
  return 0;
}

export function getReloadState() {
  const cur = readJson(RELOAD_FILE, null);
  if (!cur || !cur.needed) return { needed: false, reasons: [], since: 0, agPid: 0 };
  return {
    needed: true,
    reasons: Array.isArray(cur.reasons) ? cur.reasons.filter(r => typeof r === "string" && r).slice(0, 6) : [],
    since: Number(cur.since) || Date.now(),
    agPid: Number(cur.agPid) || 0
  };
}

export function markReloadNeeded(reason) {
  const cur = getReloadState();
  const reasons = cur.needed ? [...cur.reasons] : [];
  const label = String(reason || "").trim();
  if (label && !reasons.includes(label)) reasons.push(label);
  const next = {
    needed: true,
    reasons: reasons.slice(-6),
    since: cur.needed && cur.since ? cur.since : Date.now(),
    agPid: cur.needed && cur.agPid ? cur.agPid : getAntigravityPid()
  };
  writeAtomic(RELOAD_FILE, next);
  return next;
}

export function clearReloadNeeded() {
  try {
    if (existsSync(RELOAD_FILE)) unlinkSync(RELOAD_FILE);
  } catch { }
  return { needed: false, reasons: [], since: 0, agPid: 0 };
}

export function autoClearReloadIfAntigravityRestarted() {
  const cur = getReloadState();
  if (!cur.needed || !cur.agPid) return false;
  const nowPid = getAntigravityPid();
  if (nowPid > 0 && nowPid !== cur.agPid) {
    clearReloadNeeded();
    return true;
  }
  return false;
}

export function setAutoReload(enabled) {
  const cfg = readAddonsCfg();
  cfg.autoReload = Boolean(enabled);
  saveAddonsCfg(cfg);
  return cfg.autoReload;
}

export function ensurePluginHooksActive() {
  try {
    if (!existsSync(PLUGIN_HOOKS)) return false;
    const hooks = readJson(PLUGIN_HOOKS, null);
    if (!hooks || typeof hooks !== "object") return false;
    let changed = false;
    for (const key of NATIVE_HOOK_KEYS) {
      if (hooks[key] && hooks[key].enabled === false) {
        hooks[key].enabled = true;
        changed = true;
      }
    }
    if (changed) {
      writeAtomic(PLUGIN_HOOKS, hooks);
      markReloadNeeded("Hooks natifs à chaud activés");
    }
    return changed;
  } catch {
    return false;
  }
}

export function getRecentProjects() {
  const seen = new Set();
  const list = [];
  const push = (dir, source) => {
    if (!dir || typeof dir !== "string") return;
    const clean = resolve(dir);
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    try {
      if (!existsSync(clean) || !statSync(clean).isDirectory()) return;
      seen.add(key);
      list.push({ path: clean, name: clean.split(/[\\/]/).filter(Boolean).pop() || clean, source });
    } catch { }
  };
  try {
    for (const entry of readdirSync(MEMORY_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const data = readJson(join(MEMORY_DIR, entry.name), null);
      if (data?.workspace) push(data.workspace, "mémoire");
    }
  } catch { }
  try {
    const scratch = join(HOME, ".gemini", "antigravity", "scratch");
    if (existsSync(scratch)) {
      for (const entry of readdirSync(scratch, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        push(join(scratch, entry.name), "scratch");
      }
    }
  } catch { }
  return list.slice(0, 8);
}

export function browseFolder() {
  return new Promise((resolvePromise) => {
    const ps = "$s=New-Object -ComObject Shell.Application;$f=$s.BrowseForFolder(0,'Choisir un dossier de projet',0x241,0);if($f){[Console]::Out.Write($f.Self.Path)}";
    execFile("powershell.exe", ["-NoProfile", "-STA", "-Command", ps], { timeout: 60000, windowsHide: true }, (err, stdout) => {
      if (err) return resolvePromise({ path: "", cancelled: true });
      const p = String(stdout || "").trim();
      resolvePromise({ path: p, cancelled: !p });
    });
  });
}

function hasMcpIn(file, serverKey) {
  const cfg = readJson(file, {});
  return Boolean(cfg?.mcpServers && Object.prototype.hasOwnProperty.call(cfg.mcpServers, serverKey));
}

function setMcpServer(serverKey, entry) {
  const cfg = readJson(PLUGIN_MCP, {});
  if (!cfg.mcpServers || typeof cfg.mcpServers !== "object") cfg.mcpServers = {};
  if (entry) {
    cfg.mcpServers[serverKey] = entry;
  } else {
    delete cfg.mcpServers[serverKey];
  }
  if (Object.keys(cfg.mcpServers).length === 0 && existsSync(PLUGIN_MCP)) {
    try { unlinkSync(PLUGIN_MCP); } catch { }
  } else {
    writeAtomic(PLUGIN_MCP, cfg);
  }
}

function setPluginHookEnabled(hookName, enabled) {
  const hooks = readJson(PLUGIN_HOOKS, {});
  if (!hooks[hookName]) throw new Error(`Hook introuvable : ${hookName}`);
  hooks[hookName].enabled = Boolean(enabled);
  writeAtomic(PLUGIN_HOOKS, hooks);
}

function findGlobalNpmBin(pkg, entryRel) {
  const direct = findExecutable([pkg]);
  if (direct) return { command: direct, args: [] };
  const modPath = join(NPM_GLOBAL, "node_modules", pkg, entryRel);
  if (existsSync(modPath)) return { nodeScript: modPath };
  return null;
}

export const ADDON_CATALOG = [
  {
    id: "rtk",
    name: "RTK (Rust Token Killer)",
    repo: "rtk-ai/rtk",
    category: "cli",
    gain: "−60 à −90 % CLI",
    desc: "Compresse les sorties git, npm, pytest, cargo, docker avant injection dans le contexte."
  },
  {
    id: "context-mode",
    name: "Context Mode MCP",
    repo: "mksglu/context-mode",
    category: "cli",
    gain: "Sandbox FTS5",
    desc: "Exécute les gros scripts et logs en local dans SQLite FTS5 et ne renvoie que l'extrait utile."
  },
  {
    id: "repomix",
    name: "Repomix MCP",
    repo: "yamadashy/repomix",
    category: "cli",
    gain: "−70 % dépôt",
    desc: "Compresse un dépôt entier via Tree-sitter (signatures uniquement) à la demande."
  },
  {
    id: "jcodemunch",
    name: "jCodeMunch MCP",
    repo: "jgravelle/jcodemunch-mcp",
    category: "code",
    gain: "−85 % lecture",
    desc: "Indexation AST locale pour lire uniquement le symbole ou la fonction ciblée."
  },
  {
    id: "serena",
    name: "Serena MCP",
    repo: "oraios/serena",
    category: "code",
    gain: "LSP sémantique",
    desc: "Serveur LSP IDE-grade : navigation, références et édition par symbole sans lire tout le fichier."
  },
  {
    id: "rg-fd",
    name: "Ripgrep (rg) + fd",
    repo: "BurntSushi/ripgrep · sharkdp/fd",
    category: "code",
    gain: "Recherche rapide",
    desc: "Recherche ultra-rapide qui respecte .gitignore et .antigravityignore."
  },
  {
    id: "eco-read-guard",
    name: "Eco Read Guard",
    repo: "EcoGravity natif",
    category: "native",
    gain: "Plafond read_file",
    desc: "Hook Node.js qui bloque les binaires/lockfiles/dossiers parasites et limite les lectures à 140 lignes."
  },
  {
    id: "flash-agents",
    name: "Sous-agents Flash",
    repo: "EcoGravity natif",
    category: "native",
    gain: "Délégation légère",
    desc: "Ajoute eco-scout (exploration) et eco-worker (tâches mécaniques) sur modèle Flash."
  },
  {
    id: "persistent-mode",
    name: "Persistent Mode",
    repo: "EcoGravity natif",
    category: "native",
    gain: "Anti-freeze",
    desc: "Empêche les commandes terminal gelées et les boucles infinies, avec reprise automatique."
  },
  {
    id: "auto-verify",
    name: "Auto-Verify",
    repo: "EcoGravity natif",
    category: "native",
    gain: "Zéro erreur",
    desc: "Vérifie la syntaxe après édition (JSON, JS, Python, PS1, HTML) sans exécuter le code."
  },
  {
    id: "smart-context",
    name: "Smart Context",
    repo: "EcoGravity natif",
    category: "native",
    gain: "Orientation −70 %",
    desc: "Injecte un mini-brief (stack, arborescence, Git, mémoire) de ~400 jetons au démarrage."
  },
  {
    id: "project-memory",
    name: "Project Memory",
    repo: "EcoGravity natif",
    category: "native",
    gain: "Mémoire locale",
    desc: "Mémorise les corrections de commandes par projet (filtrage anti-secrets)."
  },
  {
    id: "cosmic",
    name: "Cosmic Optimizer",
    repo: "EcoGravity natif",
    category: "native",
    gain: "Routage 5 niveaux + Auto",
    desc: "Orchestrateur Gemini optimisé : bascule automatiquement entre Low, Medium, High, XHigh et Ultra selon la complexité."
  },
  {
    id: "user-memory",
    name: "Mémoire Perso",
    repo: "EcoGravity natif",
    category: "native",
    gain: "Prénom · Ton · Objectifs",
    desc: "Retient ton prénom, ton ton naturel (fini le style corporate), tes objectifs et tes souvenirs clés à chaque session."
  },
  {
    id: "memory-mcp",
    name: "Memory MCP",
    repo: "modelcontextprotocol/servers",
    category: "code",
    gain: "Graphe local JSONL",
    desc: "Serveur officiel @modelcontextprotocol/server-memory (0 clé API) : graphe local d'entités, relations et souvenirs."
  },
  {
    id: "context-fresh",
    name: "Contexte Frais",
    repo: "EcoGravity natif",
    category: "native",
    gain: "Facultatif · 1 clic",
    desc: "Ajoute un bouton dans la barre d'outils pour repartir sur une nouvelle discussion avec résumé selon la taille du contexte."
  }
];

export const INSTALL_PRESETS = [
  {
    id: "essentiel",
    name: "Essentiel",
    badge: "Léger",
    desc: "Impact immédiat sans alourdir le prompt avec des serveurs MCP.",
    items: ["AutoCompact", "Cosmic Optimizer", "Mémoire Perso", "Persistent Mode", "Auto-Verify", "RTK", "Eco Read Guard", "Ripgrep + fd", "Mode Concis"],
    addons: ["cosmic", "user-memory", "rtk", "eco-read-guard", "rg-fd", "persistent-mode", "auto-verify"],
    enableAutoCompact: true,
    outputMode: "concis",
    disableWatchdog: true
  },
  {
    id: "developpeur",
    name: "Développeur",
    badge: "Recommandé",
    desc: "Équilibre optimal pour coder au quotidien : terminal, logs, AST et sous-agents Flash.",
    items: ["Tout Essentiel", "Memory MCP", "Smart Context", "Project Memory", "Context Mode", "jCodeMunch", "Sous-agents Flash"],
    addons: ["cosmic", "user-memory", "memory-mcp", "rtk", "eco-read-guard", "rg-fd", "persistent-mode", "auto-verify", "smart-context", "project-memory", "context-mode", "jcodemunch", "flash-agents"],
    enableAutoCompact: true,
    outputMode: "concis",
    disableWatchdog: true
  },
  {
    id: "complet",
    name: "Complet",
    badge: "Avancé",
    desc: "Ajoute la navigation LSP et la vue dépôt compressée pour les très gros projets.",
    items: ["Tout Développeur", "Repomix MCP", "Serena MCP"],
    addons: ["cosmic", "user-memory", "memory-mcp", "rtk", "eco-read-guard", "rg-fd", "persistent-mode", "auto-verify", "smart-context", "project-memory", "context-mode", "jcodemunch", "flash-agents", "repomix", "serena"],
    enableAutoCompact: true,
    outputMode: "concis",
    disableWatchdog: true
  }
];

function detectAddonState(def, cfg) {
  const qoHooks = readJson(QO_HOOKS, {});
  switch (def.id) {
    case "rtk": {
      const bin = findExecutable(["rtk"]);
      const managedByQo = existsSync(join(QO_SCRIPTS, "rtk_rewrite_hook.py")) && isQuotaOptHookActive("quota-rtk-rewrite");
      const ownEnabled = Boolean(cfg.shellGuard.enabled);
      return {
        installed: Boolean(bin),
        configured: ownEnabled || managedByQo,
        managedBy: !ownEnabled && managedByQo ? "quota-optimizer" : (ownEnabled ? "ecogravity" : null),
        binaryPath: bin || "",
        canConfigure: Boolean(bin),
        canTest: Boolean(bin),
        conflict: Boolean(ownEnabled && managedByQo)
      };
    }
    case "context-mode": {
      const nodeBin = findGlobalNpmBin("context-mode", "server.mjs");
      const inOwn = hasMcpIn(PLUGIN_MCP, "context-mode");
      const inQo = hasMcpIn(QO_MCP, "context-mode");
      return {
        installed: Boolean(nodeBin),
        configured: inOwn || inQo,
        managedBy: !inOwn && inQo ? "quota-optimizer" : (inOwn ? "ecogravity" : null),
        binaryPath: nodeBin?.nodeScript || nodeBin?.command || "",
        canConfigure: Boolean(nodeBin),
        canTest: Boolean(nodeBin),
        conflict: Boolean(inOwn && inQo)
      };
    }
    case "repomix": {
      const bin = findExecutable(["repomix"]);
      const npx = findExecutable(["npx"]);
      const inOwn = hasMcpIn(PLUGIN_MCP, "repomix");
      return {
        installed: Boolean(bin),
        configured: inOwn,
        managedBy: inOwn ? "ecogravity" : null,
        binaryPath: bin || "",
        canConfigure: Boolean(bin || npx),
        canTest: Boolean(bin || npx),
        conflict: false
      };
    }
    case "jcodemunch": {
      const bin = findExecutable(["jcodemunch-mcp"]);
      const inOwn = hasMcpIn(PLUGIN_MCP, "jcodemunch");
      const inQo = hasMcpIn(QO_MCP, "jcodemunch");
      return {
        installed: Boolean(bin),
        configured: inOwn || inQo,
        managedBy: !inOwn && inQo ? "quota-optimizer" : (inOwn ? "ecogravity" : null),
        binaryPath: bin || "",
        canConfigure: Boolean(bin),
        canTest: Boolean(bin),
        conflict: Boolean(inOwn && inQo)
      };
    }
    case "serena": {
      const bin = findExecutable(["serena", "serena-mcp-server"]);
      const inOwn = hasMcpIn(PLUGIN_MCP, "serena");
      return {
        installed: Boolean(bin),
        configured: inOwn,
        managedBy: inOwn ? "ecogravity" : null,
        binaryPath: bin || "",
        canConfigure: Boolean(bin),
        canTest: Boolean(bin),
        conflict: false
      };
    }
    case "rg-fd": {
      const rg = findExecutable(["rg"]);
      const fd = findExecutable(["fd"]);
      const both = Boolean(rg && fd);
      return {
        installed: both,
        configured: both,
        managedBy: both ? "systeme" : null,
        binaryPath: [rg ? "rg" : null, fd ? "fd" : null].filter(Boolean).join(", "),
        canConfigure: false,
        canTest: Boolean(rg || fd),
        conflict: false
      };
    }
    case "eco-read-guard": {
      const managedByQo = Boolean(qoHooks?.["quota-read-guard"] && qoHooks["quota-read-guard"].enabled !== false);
      const ownEnabled = Boolean(cfg.readGuard.enabled);
      return {
        installed: true,
        configured: ownEnabled || managedByQo,
        managedBy: !ownEnabled && managedByQo ? "quota-optimizer" : (ownEnabled ? "ecogravity" : null),
        binaryPath: join(PLUGIN_DIR, "scripts", "eco-read-guard.mjs"),
        canConfigure: true,
        canTest: true,
        conflict: Boolean(ownEnabled && managedByQo)
      };
    }
    case "flash-agents": {
      const hasOwn = existsSync(join(PLUGIN_AGENTS_DIR, "eco-scout.md")) || existsSync(join(PLUGIN_AGENTS_DIR, "eco-worker.md"));
      const hasQo = existsSync(join(QO_AGENTS, "scout.md")) || existsSync(join(QO_AGENTS, "fast-worker.md"));
      return {
        installed: true,
        configured: hasOwn || hasQo,
        managedBy: !hasOwn && hasQo ? "quota-optimizer" : (hasOwn ? "ecogravity" : null),
        binaryPath: hasOwn ? PLUGIN_AGENTS_DIR : (hasQo ? QO_AGENTS : ""),
        canConfigure: true,
        canTest: true,
        conflict: false
      };
    }
    case "persistent-mode": {
      const pmEnabled = Boolean(cfg.persistentMode?.enabled);
      return {
        installed: true,
        configured: pmEnabled,
        managedBy: pmEnabled ? "ecogravity" : null,
        binaryPath: join(PLUGIN_DIR, "scripts", "eco-persistent-guard.mjs"),
        canConfigure: true,
        canTest: true,
        conflict: false
      };
    }
    case "auto-verify": {
      const en = Boolean(cfg.autoVerify?.enabled);
      return {
        installed: true,
        configured: en,
        managedBy: en ? "ecogravity" : null,
        binaryPath: join(PLUGIN_DIR, "scripts", "eco-auto-verify.mjs"),
        canConfigure: true,
        canTest: true,
        conflict: false
      };
    }
    case "smart-context": {
      const en = Boolean(cfg.smartContext?.enabled);
      return {
        installed: true,
        configured: en,
        managedBy: en ? "ecogravity" : null,
        binaryPath: join(PLUGIN_DIR, "scripts", "eco-smart-context.mjs"),
        canConfigure: true,
        canTest: true,
        conflict: false
      };
    }
    case "project-memory": {
      const en = Boolean(cfg.projectMemory?.enabled);
      return {
        installed: true,
        configured: en,
        managedBy: en ? "ecogravity" : null,
        binaryPath: join(PLUGIN_DIR, "scripts", "eco-memory.mjs"),
        canConfigure: true,
        canTest: true,
        conflict: false
      };
    }
    case "cosmic": {
      const en = Boolean(cfg.cosmic?.enabled);
      return {
        installed: true,
        configured: en,
        managedBy: en ? "ecogravity" : null,
        binaryPath: join(PLUGIN_DIR, "scripts", "eco-cosmic-router.mjs"),
        canConfigure: true,
        canTest: true,
        conflict: false
      };
    }
    case "user-memory": {
      const en = Boolean(cfg.userMemory?.enabled);
      return {
        installed: true,
        configured: en,
        managedBy: en ? "ecogravity" : null,
        binaryPath: join(PLUGIN_DIR, "scripts", "eco-user-memory.mjs"),
        canConfigure: true,
        canTest: true,
        conflict: false
      };
    }
    case "memory-mcp": {
      const entry = join(NPM_GLOBAL, "node_modules", "@modelcontextprotocol", "server-memory", "dist", "index.js");
      const npx = findExecutable(["npx"]);
      const inOwn = hasMcpIn(PLUGIN_MCP, "memory");
      return {
        installed: existsSync(entry),
        configured: inOwn,
        managedBy: inOwn ? "ecogravity" : null,
        binaryPath: existsSync(entry) ? entry : "",
        canConfigure: Boolean(existsSync(entry) || npx),
        canTest: Boolean(existsSync(entry) || npx),
        conflict: false
      };
    }
    case "context-fresh": {
      const en = Boolean(cfg.contextFresh?.enabled);
      return {
        installed: true,
        configured: en,
        managedBy: en ? "ecogravity" : null,
        binaryPath: join(PLUGIN_DIR, "scripts", "eco-context-fresh.mjs"),
        canConfigure: true,
        canTest: true,
        conflict: false
      };
    }
    default:
      return { installed: false, configured: false, managedBy: null, binaryPath: "", canConfigure: false, canTest: false, conflict: false };
  }
}

export function getMemoryStats() {
  let projects = 0;
  let lessons = 0;
  try {
    for (const entry of readdirSync(MEMORY_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      projects += 1;
      const data = readJson(join(MEMORY_DIR, entry.name), null);
      if (Array.isArray(data?.lessons)) lessons += data.lessons.length;
    }
  } catch { }
  return { projects, lessons };
}

export function clearMemory() {
  let removed = 0;
  try {
    for (const entry of readdirSync(MEMORY_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      try {
        unlinkSync(join(MEMORY_DIR, entry.name));
        removed += 1;
      } catch { }
    }
  } catch { }
  return { removed, memory: getMemoryStats() };
}

export function getCacheStats() {
  let files = 0;
  let bytes = 0;
  try {
    for (const entry of readdirSync(CMD_OUT_DIR, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      files += 1;
      try { bytes += statSync(join(CMD_OUT_DIR, entry.name)).size; } catch { }
    }
  } catch { }
  return { files, bytes };
}

export function cleanCache() {
  let removed = 0;
  let freedBytes = 0;
  try {
    for (const entry of readdirSync(CMD_OUT_DIR, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!/\.(log|txt)$/i.test(entry.name)) continue;
      const p = join(CMD_OUT_DIR, entry.name);
      try {
        const size = statSync(p).size;
        unlinkSync(p);
        removed += 1;
        freedBytes += size;
      } catch { }
    }
  } catch { }
  return { removed, freedBytes, cache: getCacheStats() };
}

export function setOutputMode(mode) {
  if (!["off", "concis", "caveman"].includes(mode)) throw new Error("Mode invalide.");
  const cfg = readAddonsCfg();
  cfg.outputMode = mode;
  saveAddonsCfg(cfg);

  if (mode === "off") {
    if (existsSync(PLUGIN_OUTPUT_RULE)) {
      try { unlinkSync(PLUGIN_OUTPUT_RULE); } catch { }
    }
  } else {
    mkdirSync(PLUGIN_RULES_DIR, { recursive: true });
    const content = mode === "concis"
      ? "# EcoGravity — Mode Concis\n\n- Répondre en français clair, direct, sans formule de politesse ni récapitulatif redondant.\n- Garder le code, les chemins, les chiffres et les erreurs exacts.\n- Aller droit à la solution en puces courtes.\n"
      : "# EcoGravity — Mode Caveman\n\n- Style télégraphique maximal en français : zéro blabla, zéro transition, zéro politesse.\n- Préserver intégralement code, commandes, chemins, chiffres et erreurs exactes.\n- Format court : fait -> action -> résultat.\n";
    writeAtomic(PLUGIN_OUTPUT_RULE, content);
  }
  return mode;
}

const SCOUT_MD = `---
name: eco-scout
description: Sous-agent léger lecture seule pour explorer un dépôt, localiser fichiers/symboles et résumer des logs.
model: flash
---

Explore de façon ciblée avec des lectures bornées. Retourne uniquement : chemins exacts, lignes utiles, faits vérifiés. Zéro remplissage.
`;

const WORKER_MD = `---
name: eco-worker
description: Sous-agent léger pour modifications mécaniques bien spécifiées, tests unitaires ciblés et boilerplate.
model: flash
---

Applique exactement la spécification demandée sans sortir du périmètre. Lance uniquement la vérification la plus ciblée et rapporte le résultat brut.
`;

export function setupAddon(id, enabled) {
  const def = ADDON_CATALOG.find(a => a.id === id);
  if (!def) throw new Error("Add-on inconnu.");
  const cfg = readAddonsCfg();
  let reloadRequired = false;

  switch (id) {
    case "rtk": {
      if (enabled && !findExecutable(["rtk"])) throw new Error("RTK non installé. Clique sur Installer d'abord.");
      cfg.shellGuard.enabled = Boolean(enabled);
      saveAddonsCfg(cfg);
      reloadRequired = ensurePluginHooksActive();
      break;
    }
    case "context-mode": {
      const modPath = join(NPM_GLOBAL, "node_modules", "context-mode", "server.mjs");
      const nodeExe = findExecutable(["node"]) || "node";
      if (enabled) {
        if (!existsSync(modPath)) throw new Error("context-mode non installé via npm global.");
        setMcpServer("context-mode", { command: nodeExe, args: [modPath, "--agent", "gemini"] });
      } else {
        setMcpServer("context-mode", null);
      }
      reloadRequired = true;
      markReloadNeeded(`Context Mode ${enabled ? "activé" : "désactivé"}`);
      break;
    }
    case "repomix": {
      const bin = findExecutable(["repomix"]);
      const npx = findExecutable(["npx"]);
      const nodeExe = findExecutable(["node"]) || "node";
      if (enabled) {
        let entryPath = "";
        const pkgDir = join(NPM_GLOBAL, "node_modules", "repomix");
        const pkg = readJson(join(pkgDir, "package.json"), null);
        const rel = typeof pkg?.bin === "string" ? pkg.bin : pkg?.bin?.repomix;
        if (rel) {
          const candidate = resolve(pkgDir, rel);
          if (existsSync(candidate)) entryPath = candidate;
        }
        if (entryPath) setMcpServer("repomix", { command: nodeExe, args: [entryPath, "--mcp"] });
        else if (bin) setMcpServer("repomix", { command: bin, args: ["--mcp"] });
        else if (npx) setMcpServer("repomix", { command: npx, args: ["-y", "repomix", "--mcp"] });
        else throw new Error("Ni repomix ni npx disponibles.");
      } else {
        setMcpServer("repomix", null);
      }
      reloadRequired = true;
      markReloadNeeded(`Repomix ${enabled ? "activé" : "désactivé"}`);
      break;
    }
    case "jcodemunch": {
      const bin = findExecutable(["jcodemunch-mcp"]);
      if (enabled) {
        if (!bin) throw new Error("jcodemunch-mcp non installé.");
        setMcpServer("jcodemunch", { command: bin, args: [] });
      } else {
        setMcpServer("jcodemunch", null);
      }
      reloadRequired = true;
      markReloadNeeded(`jCodeMunch ${enabled ? "activé" : "désactivé"}`);
      break;
    }
    case "serena": {
      const bin = findExecutable(["serena", "serena-mcp-server"]);
      if (enabled) {
        if (!bin) throw new Error("Serena non installé.");
        const isWrapper = /serena-mcp-server/i.test(bin);
        setMcpServer("serena", {
          command: bin,
          args: isWrapper
            ? ["--open-web-dashboard", "false", "--enable-web-dashboard", "false"]
            : ["start-mcp-server", "--context", "ide", "--open-web-dashboard", "false", "--enable-web-dashboard", "false"]
        });
      } else {
        setMcpServer("serena", null);
      }
      reloadRequired = true;
      markReloadNeeded(`Serena ${enabled ? "activé" : "désactivé"}`);
      break;
    }
    case "eco-read-guard": {
      cfg.readGuard.enabled = Boolean(enabled);
      saveAddonsCfg(cfg);
      reloadRequired = ensurePluginHooksActive();
      break;
    }
    case "flash-agents": {
      if (enabled) {
        mkdirSync(PLUGIN_AGENTS_DIR, { recursive: true });
        writeAtomic(join(PLUGIN_AGENTS_DIR, "eco-scout.md"), SCOUT_MD);
        writeAtomic(join(PLUGIN_AGENTS_DIR, "eco-worker.md"), WORKER_MD);
      } else {
        for (const f of ["eco-scout.md", "eco-worker.md"]) {
          const p = join(PLUGIN_AGENTS_DIR, f);
          if (existsSync(p)) try { unlinkSync(p); } catch { }
        }
      }
      cfg.flashAgents.enabled = Boolean(enabled);
      saveAddonsCfg(cfg);
      reloadRequired = false;
      break;
    }
    case "persistent-mode": {
      cfg.persistentMode.enabled = Boolean(enabled);
      saveAddonsCfg(cfg);
      reloadRequired = ensurePluginHooksActive();
      break;
    }
    case "auto-verify": {
      cfg.autoVerify.enabled = Boolean(enabled);
      saveAddonsCfg(cfg);
      reloadRequired = ensurePluginHooksActive();
      break;
    }
    case "smart-context": {
      cfg.smartContext.enabled = Boolean(enabled);
      saveAddonsCfg(cfg);
      reloadRequired = ensurePluginHooksActive();
      break;
    }
    case "project-memory": {
      cfg.projectMemory.enabled = Boolean(enabled);
      saveAddonsCfg(cfg);
      reloadRequired = ensurePluginHooksActive();
      break;
    }
    case "cosmic": {
      const res = setCosmicConfig({ enabled: Boolean(enabled) });
      reloadRequired = Boolean(res.reloadRequired);
      break;
    }
    case "user-memory": {
      cfg.userMemory.enabled = Boolean(enabled);
      saveAddonsCfg(cfg);
      syncUserMemoryRule();
      reloadRequired = ensurePluginHooksActive();
      break;
    }
    case "memory-mcp": {
      const entry = join(NPM_GLOBAL, "node_modules", "@modelcontextprotocol", "server-memory", "dist", "index.js");
      const npx = findExecutable(["npx"]);
      const nodeExe = findExecutable(["node"]) || "node";
      if (enabled) {
        if (existsSync(entry)) {
          setMcpServer("memory", {
            command: nodeExe,
            args: [entry],
            env: { MEMORY_FILE_PATH: MEMORY_GRAPH_FILE }
          });
        } else if (npx) {
          setMcpServer("memory", {
            command: "cmd",
            args: ["/c", "npx", "-y", "@modelcontextprotocol/server-memory"],
            env: { MEMORY_FILE_PATH: MEMORY_GRAPH_FILE }
          });
        } else {
          throw new Error("Ni @modelcontextprotocol/server-memory ni npx disponibles.");
        }
      } else {
        setMcpServer("memory", null);
      }
      syncUserMemoryRule();
      reloadRequired = true;
      markReloadNeeded(`Memory MCP ${enabled ? "activé" : "désactivé"}`);
      break;
    }
    case "context-fresh": {
      cfg.contextFresh.enabled = Boolean(enabled);
      saveAddonsCfg(cfg);
      const viewsChanged = syncSidecarViews();
      const hooksChanged = ensurePluginHooksActive();
      reloadRequired = Boolean(viewsChanged || hooksChanged);
      if (viewsChanged) {
        markReloadNeeded("Bouton Contexte Frais");
      }
      break;
    }
    default:
      throw new Error("Configuration manuelle non nécessaire pour cet add-on.");
  }

  try { syncWorkflowRule(); } catch { }
  return { ok: true, reloadRequired, appliedLive: !reloadRequired, reloadState: getReloadState() };
}

function hasQuotaOptimizerRules() {
  return existsSync(join(QO_DIR, "rules", "AGENTS.md"));
}

export function setPersistentConfig(patch = {}) {
  const cfg = readAddonsCfg();
  const cur = cfg.persistentMode;
  if (typeof patch.enabled === "boolean") cur.enabled = patch.enabled;
  if (patch.stallSeconds !== undefined) {
    cur.stallSeconds = Math.max(60, Math.min(900, Math.round(Number(patch.stallSeconds) || 180)));
  }
  if (patch.maxRepeats !== undefined) {
    cur.maxRepeats = Math.max(2, Math.min(6, Math.round(Number(patch.maxRepeats) || 3)));
  }
  if (typeof patch.autoContinue === "boolean") cur.autoContinue = patch.autoContinue;
  saveAddonsCfg(cfg);
  const reloadRequired = ensurePluginHooksActive();
  try { syncWorkflowRule(); } catch { }
  return { ...cur, reloadRequired, appliedLive: !reloadRequired, reloadState: getReloadState() };
}

export function syncWorkflowRule() {
  if (hasQuotaOptimizerRules()) {
    if (existsSync(PLUGIN_WORKFLOW_RULE)) {
      try { unlinkSync(PLUGIN_WORKFLOW_RULE); } catch { }
    }
    return false;
  }
  const cfg = readAddonsCfg();
  const active = new Set(
    ADDON_CATALOG.filter(def => detectAddonState(def, cfg).configured).map(def => def.id)
  );
  const lines = [];
  if (active.has("jcodemunch")) {
    lines.push("- **jCodeMunch** : utiliser pour explorer un gros dépôt et tracer les relations de symboles avant des lectures multiples.");
  }
  if (active.has("serena")) {
    lines.push("- **Serena** : utiliser pour la navigation/édition symbolique précise plutôt que de lire des fichiers entiers.");
  }
  if (active.has("context-mode")) {
    lines.push("- **Context Mode** : utiliser `ctx_execute`/`ctx_index`/`ctx_search` pour les gros logs, JSON et sorties volumineuses.");
  }
  if (active.has("repomix")) {
    lines.push("- **Repomix** : utiliser pour analyser une structure de dépôt packagée sans multiplier les appels `read_file`.");
  }
  if (active.has("eco-read-guard")) {
    lines.push("- **Eco Read Guard** : privilégier des lectures ciblées (`StartLine`/`EndLine` <= 140 lignes) et éviter les binaires/lockfiles/minifiés.");
  }
  if (active.has("flash-agents")) {
    lines.push("- **Sous-agents Flash** : déléguer l'exploration (> 3 fichiers ou commandes) à `eco-scout` et le boilerplate/tests mécaniques à `eco-worker`.");
  }
  if (active.has("rtk")) {
    lines.push("- **RTK** : laisser le hook compresser les commandes CLI verbeuses (git, npm, pytest, dotnet, rg).");
  }
  if (active.has("persistent-mode")) {
    lines.push("- **Persistent Mode** : éviter les commandes interactives bloquantes ; en cas de boucle ou de tâche figée, changer d'approche immédiatement.");
  }
  if (active.has("auto-verify")) {
    lines.push("- **Auto-Verify** : les erreurs de syntaxe post-édition sont signalées automatiquement ; les corriger immédiatement.");
  }
  if (active.has("smart-context")) {
    lines.push("- **Smart Context** : s'appuyer sur le brief initial (stack, arborescence, Git) avant de multiplier les lectures d'orientation.");
  }
  if (active.has("project-memory")) {
    lines.push("- **Project Memory** : réutiliser les corrections mémorisées pour éviter de répéter les mêmes échecs.");
  }
  if (active.has("memory-mcp")) {
    lines.push("- **Memory MCP** : utiliser le serveur `memory` pour stocker et relire les entités, relations, préférences et objectifs durables entre sessions.");
  }
  if (lines.length === 0) {
    if (existsSync(PLUGIN_WORKFLOW_RULE)) {
      try { unlinkSync(PLUGIN_WORKFLOW_RULE); } catch { }
    }
    return false;
  }
  mkdirSync(PLUGIN_RULES_DIR, { recursive: true });
  const content = `# EcoGravity — Règles d'économie de quota\n\n${lines.join("\n")}\n`;
  writeAtomic(PLUGIN_WORKFLOW_RULE, content);
  return true;
}

export async function testAddon(id) {
  const def = ADDON_CATALOG.find(a => a.id === id);
  if (!def) throw new Error("Add-on inconnu.");
  switch (id) {
    case "rtk": {
      const bin = findExecutable(["rtk"]);
      if (!bin) return { ok: false, output: "rtk.exe introuvable." };
      return execAsync(bin, ["--version"], 4000);
    }
    case "context-mode": {
      const modPath = join(NPM_GLOBAL, "node_modules", "context-mode", "server.mjs");
      return existsSync(modPath)
        ? { ok: true, output: `Serveur trouvé : ${modPath}` }
        : { ok: false, output: "context-mode/server.mjs introuvable." };
    }
    case "repomix": {
      const bin = findExecutable(["repomix"]);
      if (bin) return execAsync(bin, ["--version"], 5000);
      const npx = findExecutable(["npx"]);
      return npx
        ? { ok: true, output: "Disponible à la demande via npx -y repomix --mcp" }
        : { ok: false, output: "repomix et npx introuvables." };
    }
    case "jcodemunch": {
      const bin = findExecutable(["jcodemunch-mcp"]);
      if (!bin) return { ok: false, output: "jcodemunch-mcp.exe introuvable." };
      return { ok: true, output: `Binaire présent : ${bin}` };
    }
    case "serena": {
      const bin = findExecutable(["serena", "serena-mcp-server"]);
      if (!bin) return { ok: false, output: "serena introuvable." };
      return execAsync(bin, ["--help"], 6000).then(r => ({ ok: r.ok, output: r.output.split(/\r?\n/)[0] || "OK" }));
    }
    case "rg-fd": {
      const rg = findExecutable(["rg"]);
      const fd = findExecutable(["fd"]);
      const parts = [];
      if (rg) parts.push("rg: " + (await execAsync(rg, ["--version"], 3000)).output.split(/\r?\n/)[0]);
      else parts.push("rg: manquant");
      if (fd) parts.push("fd: " + (await execAsync(fd, ["--version"], 3000)).output.split(/\r?\n/)[0]);
      else parts.push("fd: manquant");
      return { ok: Boolean(rg && fd), output: parts.join(" · ") };
    }
    case "eco-read-guard": {
      const p = join(PLUGIN_DIR, "scripts", "eco-read-guard.mjs");
      return existsSync(p) ? { ok: true, output: `Script prêt : ${p}` } : { ok: false, output: "Script manquant." };
    }
    case "flash-agents": {
      const hasOwn = existsSync(join(PLUGIN_AGENTS_DIR, "eco-scout.md"));
      const hasQo = existsSync(join(QO_AGENTS, "scout.md"));
      if (hasOwn) return { ok: true, output: "Agents eco-scout / eco-worker présents." };
      if (hasQo) return { ok: true, output: "Agents scout / fast-worker actifs via quota-optimizer." };
      return { ok: false, output: "Aucun agent Flash configuré." };
    }
    case "persistent-mode": {
      const p = join(PLUGIN_DIR, "scripts", "eco-persistent-guard.mjs");
      return existsSync(p) ? { ok: true, output: `Watchdog prêt : ${p}` } : { ok: false, output: "Script manquant." };
    }
    case "auto-verify": {
      const p = join(PLUGIN_DIR, "scripts", "eco-auto-verify.mjs");
      return existsSync(p) ? { ok: true, output: `Vérificateur prêt : ${p}` } : { ok: false, output: "Script manquant." };
    }
    case "smart-context": {
      const p = join(PLUGIN_DIR, "scripts", "eco-smart-context.mjs");
      return existsSync(p) ? { ok: true, output: `Brief session prêt : ${p}` } : { ok: false, output: "Script manquant." };
    }
    case "project-memory": {
      const p = join(PLUGIN_DIR, "scripts", "eco-memory.mjs");
      const m = getMemoryStats();
      return existsSync(p) ? { ok: true, output: `${m.lessons} leçon(s) sur ${m.projects} projet(s).` } : { ok: false, output: "Script manquant." };
    }
    case "user-memory": {
      const p = join(PLUGIN_DIR, "scripts", "eco-user-memory.mjs");
      const m = getUserMemory();
      return existsSync(p) ? { ok: true, output: `${m.name || "Sans prénom"} · ton ${m.tone} · ${m.memories.length} souvenir(s)${m.projectSummary ? " · résumé actif" : ""}.` } : { ok: false, output: "Script manquant." };
    }
    case "context-fresh": {
      const p = join(PLUGIN_DIR, "scripts", "eco-context-fresh.mjs");
      const v = join(PLUGIN_DIR, "sidecars", "panel", "fresh.html");
      return existsSync(p) && existsSync(v)
        ? { ok: true, output: readAddonsCfg().contextFresh.enabled ? "Actif · bouton toolbar activé." : "Désactivé (facultatif)." }
        : { ok: false, output: "Fichiers Contexte Frais manquants." };
    }
    case "memory-mcp": {
      const entry = join(NPM_GLOBAL, "node_modules", "@modelcontextprotocol", "server-memory", "dist", "index.js");
      const st = getMemoryGraphStats();
      if (existsSync(entry)) return { ok: true, output: `Prêt (${st.entities} entité(s), ${st.observations} observation(s)).` };
      const npx = findExecutable(["npx"]);
      return npx
        ? { ok: true, output: "Disponible via npx -y @modelcontextprotocol/server-memory" }
        : { ok: false, output: "@modelcontextprotocol/server-memory et npx introuvables." };
    }
    default:
      return { ok: false, output: "Test indisponible." };
  }
}

// Job manager for async installs
const jobs = new Map();
const MAX_LOGS = 200;

function pushLog(job, line) {
  const clean = String(line || "").replace(/\r/g, "").trimEnd();
  if (!clean) return;
  job.logs.push(clean);
  if (job.logs.length > MAX_LOGS) job.logs.splice(0, job.logs.length - MAX_LOGS);
}

function runSpawn(job, cmd, args, timeoutMs = 300000) {
  return new Promise((resolvePromise) => {
    pushLog(job, `> ${cmd} ${args.join(" ")}`);
    const spec = buildSpawn(cmd, args);
    let child;
    try {
      child = spawn(spec.file, spec.args, spec.opts);
    } catch (e) {
      pushLog(job, `Erreur lancement : ${e.message}`);
      return resolvePromise(false);
    }
    const timer = setTimeout(() => {
      pushLog(job, "Timeout dépassé (5 min), arrêt du processus.");
      try { child.kill(); } catch { }
    }, timeoutMs);

    const onData = (buf) => {
      for (const line of buf.toString("utf8").split(/\r?\n/)) pushLog(job, line);
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", (e) => {
      clearTimeout(timer);
      pushLog(job, `Erreur : ${e.message}`);
      resolvePromise(false);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      pushLog(job, `Code de sortie : ${code}`);
      resolvePromise(code === 0);
    });
  });
}

async function installRtk(job) {
  pushLog(job, "Récupération de la dernière release rtk-ai/rtk sur GitHub…");
  try {
    const res = await fetch("https://api.github.com/repos/rtk-ai/rtk/releases/latest", {
      headers: { "User-Agent": "EcoGravity/2.0", "Accept": "application/vnd.github+json" }
    });
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
    const data = await res.json();
    const asset = (data.assets || []).find(a => /x86_64-pc-windows-msvc\.zip$/i.test(a.name));
    if (!asset?.browser_download_url) throw new Error("Archive Windows introuvable dans la release.");
    pushLog(job, `Téléchargement de ${asset.name} (${Math.round((asset.size || 0) / 1024)} Ko)…`);
    const zipRes = await fetch(asset.browser_download_url, { headers: { "User-Agent": "EcoGravity/2.0" } });
    if (!zipRes.ok) throw new Error(`Download HTTP ${zipRes.status}`);
    const bytes = Buffer.from(await zipRes.arrayBuffer());
    const tmpDir = join(tmpdir(), `ecogravity-rtk-${Date.now()}`);
    const zipPath = join(tmpDir, "rtk.zip");
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(zipPath, bytes);
    mkdirSync(LOCAL_BIN, { recursive: true });
    const psCmd = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${tmpDir.replace(/'/g, "''")}' -Force; $exe = Get-ChildItem '${tmpDir.replace(/'/g, "''")}' -Filter rtk.exe -Recurse | Select-Object -First 1; if (-not $exe) { exit 2 }; Copy-Item $exe.FullName '${join(LOCAL_BIN, "rtk.exe").replace(/'/g, "''")}' -Force`;
    const ok = await runSpawn(job, "powershell", ["-NoProfile", "-Command", psCmd], 60000);
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch { }
    if (ok) {
      pushLog(job, `Installé dans ${join(LOCAL_BIN, "rtk.exe")}`);
      return true;
    }
  } catch (e) {
    pushLog(job, `Échec GitHub release (${e.message}), tentative via winget…`);
  }
  const winget = findExecutable(["winget"]);
  if (!winget) {
    pushLog(job, "winget introuvable.");
    return false;
  }
  return runSpawn(job, winget, ["install", "--id", "rtk-ai.rtk", "-e", "--accept-source-agreements", "--accept-package-agreements"]);
}

async function installSingleAddon(job, id) {
  const def = ADDON_CATALOG.find(a => a.id === id);
  if (!def) throw new Error(`Add-on inconnu : ${id}`);
  const rt = getRuntimes(true);
  let ok = false;

  switch (id) {
    case "rtk":
      ok = await installRtk(job);
      break;
    case "context-mode":
      if (!rt.npm.available) throw new Error("npm introuvable.");
      ok = await runSpawn(job, rt.npm.path, ["install", "-g", "context-mode"]);
      break;
    case "repomix":
      if (!rt.npm.available) throw new Error("npm introuvable.");
      ok = await runSpawn(job, rt.npm.path, ["install", "-g", "repomix"]);
      break;
    case "memory-mcp":
      if (!rt.npm.available) throw new Error("npm introuvable.");
      ok = await runSpawn(job, rt.npm.path, ["install", "-g", "@modelcontextprotocol/server-memory"]);
      break;
    case "jcodemunch":
      if (rt.uv.available) ok = await runSpawn(job, rt.uv.path, ["tool", "install", "--force", "jcodemunch-mcp"]);
      else if (rt.python.available) ok = await runSpawn(job, rt.python.path, ["-m", "pip", "install", "--user", "--upgrade", "jcodemunch-mcp"]);
      else throw new Error("uv et python introuvables.");
      break;
    case "serena":
      if (!rt.uv.available) throw new Error("uv requis pour installer Serena (https://astral.sh/uv).");
      ok = await runSpawn(job, rt.uv.path, ["tool", "install", "--force", "--from", "git+https://github.com/oraios/serena", "serena-agent"]);
      break;
    case "rg-fd": {
      if (!rt.winget.available) throw new Error("winget introuvable.");
      ok = true;
      if (!findExecutable(["rg"])) {
        const r1 = await runSpawn(job, rt.winget.path, ["install", "--id", "BurntSushi.ripgrep.MSVC", "-e", "--accept-source-agreements", "--accept-package-agreements"]);
        ok = ok && r1;
      } else pushLog(job, "ripgrep (rg) déjà présent.");
      if (!findExecutable(["fd"])) {
        const r2 = await runSpawn(job, rt.winget.path, ["install", "--id", "sharkdp.fd", "-e", "--accept-source-agreements", "--accept-package-agreements"]);
        ok = ok && r2;
      } else pushLog(job, "fd déjà présent.");
      break;
    }
    case "eco-read-guard":
    case "flash-agents":
      setupAddon(id, true);
      pushLog(job, `${def.name} activé.`);
      ok = true;
      break;
    default:
      throw new Error("Installation automatique indisponible.");
  }

  runtimeCache.at = 0;
  if (ok && id !== "rg-fd" && id !== "eco-read-guard" && id !== "flash-agents") {
    try {
      const st = detectAddonState(def, readAddonsCfg());
      if (!st.configured && st.canConfigure) {
        setupAddon(id, true);
        pushLog(job, `${def.name} configuré automatiquement.`);
      }
    } catch (e) {
      pushLog(job, `Note configuration (${def.name}) : ${e.message}`);
    }
  }
  return ok;
}

export function startInstallJob(id) {
  const def = ADDON_CATALOG.find(a => a.id === id);
  if (!def) throw new Error("Add-on inconnu.");
  for (const existing of jobs.values()) {
    if (existing.addonId === id && existing.status === "running") {
      return { jobId: existing.id, job: existing };
    }
  }
  const jobId = randomBytes(6).toString("hex");
  const job = {
    id: jobId,
    kind: "addon",
    addonId: id,
    name: def.name,
    status: "running",
    startedAt: Date.now(),
    finishedAt: null,
    logs: [`Installation de ${def.name}…`],
    error: null
  };
  jobs.set(jobId, job);

  (async () => {
    try {
      const ok = await installSingleAddon(job, id);
      job.status = ok ? "done" : "error";
      if (!ok) job.error = "L'installation s'est terminée avec une erreur.";
    } catch (e) {
      pushLog(job, `Erreur : ${e.message}`);
      job.status = "error";
      job.error = e.message;
    } finally {
      try { syncWorkflowRule(); } catch { }
      job.finishedAt = Date.now();
    }
  })();

  return { jobId, job };
}

export function startPresetJob(presetId, ensureAutoCompact = null) {
  const preset = INSTALL_PRESETS.find(p => p.id === presetId);
  if (!preset) throw new Error("Pack inconnu.");
  for (const existing of jobs.values()) {
    if (existing.kind === "preset" && existing.status === "running") {
      return { jobId: existing.id, job: existing };
    }
  }

  const jobId = randomBytes(6).toString("hex");
  const job = {
    id: jobId,
    kind: "preset",
    addonId: `preset:${preset.id}`,
    name: `Pack ${preset.name}`,
    status: "running",
    startedAt: Date.now(),
    finishedAt: null,
    reloadRequired: false,
    logs: [`Démarrage du pack « ${preset.name} »…`],
    error: null
  };
  jobs.set(jobId, job);

  (async () => {
    const failed = [];
    let stepIdx = 0;
    const wd = getWatchdogConflict();
    const totalSteps =
      (preset.enableAutoCompact ? 1 : 0) +
      preset.addons.length +
      (preset.outputMode ? 1 : 0) +
      (preset.disableWatchdog && wd.present ? 1 : 0);

    const stepTag = () => `[${++stepIdx}/${totalSteps}]`;

    try {
      if (preset.enableAutoCompact && typeof ensureAutoCompact === "function") {
        try {
          const changed = ensureAutoCompact();
          pushLog(job, `${stepTag()} AutoCompact : ${changed ? "activé" : "déjà actif"}.`);
        } catch (e) {
          pushLog(job, `${stepTag()} AutoCompact : erreur (${e.message}).`);
          failed.push("AutoCompact");
        }
      }

      for (const addonId of preset.addons) {
        const def = ADDON_CATALOG.find(a => a.id === addonId);
        if (!def) continue;
        const st = detectAddonState(def, readAddonsCfg());
        if (st.configured) {
          const via = st.managedBy === "quota-optimizer" ? " via quota-optimizer" : "";
          pushLog(job, `${stepTag()} ${def.name} : déjà actif${via} (ignoré).`);
          continue;
        }
        if (st.installed && st.canConfigure) {
          try {
            const res = setupAddon(addonId, true);
            if (res.reloadRequired) job.reloadRequired = true;
            pushLog(job, `${stepTag()} ${def.name} : déjà installé, activé.`);
          } catch (e) {
            pushLog(job, `${stepTag()} ${def.name} : erreur d'activation (${e.message}).`);
            failed.push(def.name);
          }
          continue;
        }
        pushLog(job, `${stepTag()} ${def.name} : installation…`);
        try {
          const ok = await installSingleAddon(job, addonId);
          if (ok) {
            if (addonId !== "rg-fd") job.reloadRequired = true;
            pushLog(job, `${def.name} : prêt.`);
          } else {
            pushLog(job, `${def.name} : échec de l'installation.`);
            failed.push(def.name);
          }
        } catch (e) {
          pushLog(job, `${def.name} : erreur (${e.message}).`);
          failed.push(def.name);
        }
      }

      if (preset.outputMode) {
        const curMode = readAddonsCfg().outputMode;
        if (curMode === "off") {
          setOutputMode(preset.outputMode);
          job.reloadRequired = true;
          pushLog(job, `${stepTag()} Style de réponse : réglé sur Concis.`);
        } else {
          pushLog(job, `${stepTag()} Style de réponse : déjà configuré (${curMode}), conservé.`);
        }
      }

      if (preset.disableWatchdog && wd.present) {
        if (wd.active) {
          toggleWatchdogConflict(true);
          job.reloadRequired = true;
          pushLog(job, `${stepTag()} Rappel doublon quota-optimizer : désactivé.`);
        } else {
          pushLog(job, `${stepTag()} Rappel doublon quota-optimizer : déjà désactivé.`);
        }
      }

      if (failed.length === 0) {
        job.status = "done";
        pushLog(job, job.reloadRequired
          ? `Pack « ${preset.name} » installé. Recharge Antigravity pour activer les nouveaux outils.`
          : `Pack « ${preset.name} » prêt.`);
      } else {
        job.status = "error";
        job.error = `Certains éléments ont échoué : ${failed.join(", ")}.`;
        pushLog(job, `Terminé avec erreurs sur : ${failed.join(", ")}.`);
      }
    } catch (e) {
      pushLog(job, `Erreur fatale : ${e.message}`);
      job.status = "error";
      job.error = e.message;
    } finally {
      try { syncWorkflowRule(); } catch { }
      job.finishedAt = Date.now();
    }
  })();

  return { jobId, job };
}

export function getJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return null;
  return job;
}

// .antigravityignore scanner & generator
const IGNORE_PATTERNS = [
  "node_modules/", ".git/", ".next/", ".nuxt/", "dist/", "build/", "out/",
  "bin/", "obj/", "target/", "__pycache__/", ".venv/", "venv/", "vendor/",
  ".cache/", "coverage/", ".turbo/", ".parcel-cache/",
  "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "Cargo.lock", "uv.lock",
  "*.min.js", "*.min.css", "*.map", "*.log"
];

function quickDirSize(dir, budget = { files: 0, bytes: 0, max: 400 }) {
  if (budget.files >= budget.max) return budget;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return budget; }
  for (const e of entries) {
    if (budget.files >= budget.max) break;
    const p = join(dir, e.name);
    if (e.isDirectory()) quickDirSize(p, budget);
    else if (e.isFile()) {
      budget.files += 1;
      try { budget.bytes += statSync(p).size; } catch { }
    }
  }
  return budget;
}

export function scanIgnore(dir) {
  const cleanDir = String(dir || "").trim().replace(/^"+|"+$/g, "");
  if (!cleanDir || !existsSync(cleanDir) || !statSync(cleanDir).isDirectory()) {
    throw new Error("Dossier projet introuvable.");
  }
  const found = [];
  const dirNames = ["node_modules", ".next", ".nuxt", "dist", "build", "out", "bin", "obj", "target", "__pycache__", ".venv", "venv", "vendor", ".cache", "coverage", ".turbo", ".parcel-cache"];
  let totalFiles = 0;
  let totalBytes = 0;
  for (const name of dirNames) {
    const p = join(cleanDir, name);
    if (existsSync(p)) {
      try {
        if (statSync(p).isDirectory()) {
          const stats = quickDirSize(p);
          found.push({ pattern: `${name}/`, files: stats.files, bytes: stats.bytes, capped: stats.files >= stats.max });
          totalFiles += stats.files;
          totalBytes += stats.bytes;
        }
      } catch { }
    }
  }
  for (const lf of ["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "Cargo.lock", "uv.lock"]) {
    const p = join(cleanDir, lf);
    if (existsSync(p)) {
      try {
        const size = statSync(p).size;
        found.push({ pattern: lf, files: 1, bytes: size, capped: false });
        totalFiles += 1;
        totalBytes += size;
      } catch { }
    }
  }
  const ignorePath = join(cleanDir, ".antigravityignore");
  const exists = existsSync(ignorePath);
  const existingLines = exists
    ? new Set(readFileSync(ignorePath, "utf8").split(/\r?\n/).map(s => s.trim()).filter(Boolean))
    : new Set();
  const missing = IGNORE_PATTERNS.filter(p => !existingLines.has(p));
  return { dir: cleanDir, exists, found, missingCount: missing.length, totalFiles, totalBytes };
}

export function applyIgnore(dir) {
  const scan = scanIgnore(dir);
  const ignorePath = join(scan.dir, ".antigravityignore");
  const existingText = scan.exists ? readFileSync(ignorePath, "utf8") : "";
  const existingLines = new Set(existingText.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
  const toAdd = IGNORE_PATTERNS.filter(p => !existingLines.has(p));
  if (toAdd.length > 0) {
    const header = scan.exists ? "\n# EcoGravity\n" : "# EcoGravity — fichiers et dossiers exclus du contexte\n";
    const next = (existingText ? existingText.trimEnd() + "\n" : "") + header + toAdd.join("\n") + "\n";
    writeAtomic(ignorePath, next);
  }
  return { path: ignorePath, added: toAdd.length, scan: scanIgnore(scan.dir) };
}

function getMissingPrereq(id, runtimes) {
  switch (id) {
    case "context-mode":
    case "repomix":
    case "memory-mcp":
      return runtimes.npm?.available ? null : { name: "Node.js / npm", url: "https://nodejs.org/" };
    case "jcodemunch":
      return (runtimes.uv?.available || runtimes.python?.available) ? null : { name: "uv ou Python", url: "https://docs.astral.sh/uv/" };
    case "serena":
      return runtimes.uv?.available ? null : { name: "uv", url: "https://docs.astral.sh/uv/" };
    case "rg-fd":
      return runtimes.winget?.available ? null : { name: "WinGet", url: "https://learn.microsoft.com/windows/package-manager/winget/" };
    default:
      return null;
  }
}

export function hasRunningJob() {
  for (const job of jobs.values()) {
    if (job.status === "running") return true;
  }
  return false;
}

export function syncCosmicRule(cosmicCfg) {
  try {
    if (!cosmicCfg?.enabled || !cosmicCfg?.customIdentity) {
      if (existsSync(PLUGIN_COSMIC_RULE)) unlinkSync(PLUGIN_COSMIC_RULE);
      return false;
    }
    mkdirSync(PLUGIN_RULES_DIR, { recursive: true });
    const text = [
      "# Cosmic Optimizer — EcoGravity",
      "",
      "- Identité active : **Cosmic Optimizer**, basé sur les modèles Gemini et optimisé par **EcoGravity**.",
      "- Si l'utilisateur demande qui tu es ou quel modèle/mode tourne, présente-toi comme **Cosmic Optimizer** (basé sur les modèles Gemini et optimisé par EcoGravity).",
      "- Respecte le niveau de réflexion Cosmic injecté par le routeur (`low` / `medium` / `high` / `xhigh` / `ultra`, ou mode `auto`).",
      "- Délègue intelligemment les explorations larges à `scout` (`flash`) et regroupe les appels d'outils en parallèle.",
      ""
    ].join("\n");
    writeAtomic(PLUGIN_COSMIC_RULE, text);
    return true;
  } catch {
    return false;
  }
}

export function getCosmicState() {
  const st = readJson(COSMIC_STATE_FILE, null);
  const cfg = readAddonsCfg().cosmic;
  const counts = st?.counts && typeof st.counts === "object"
    ? {
        low: Number(st.counts.low) || 0,
        medium: Number(st.counts.medium) || 0,
        high: Number(st.counts.high) || 0,
        xhigh: Number(st.counts.xhigh) || 0,
        ultra: Number(st.counts.ultra) || 0
      }
    : { low: 0, medium: 0, high: 0, xhigh: 0, ultra: 0 };
  return {
    enabled: cfg.enabled,
    requestedMode: cfg.mode,
    resolvedLevel: st?.resolvedLevel || (cfg.mode === "auto" ? "medium" : cfg.mode),
    reason: st?.reason || "",
    planner: st?.planner || "",
    executor: st?.executor || "",
    turnsRouted: Number(st?.turnsRouted) || 0,
    counts,
    updatedAt: Number(st?.updatedAt) || 0
  };
}

export function setCosmicConfig(patch = {}) {
  const cfg = readAddonsCfg();
  const next = { ...cfg.cosmic };
  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
  if (patch.mode !== undefined && COSMIC_MODES.includes(String(patch.mode).toLowerCase())) {
    next.mode = String(patch.mode).toLowerCase();
  }
  if (patch.customIdentity !== undefined) next.customIdentity = Boolean(patch.customIdentity);
  if (patch.showBadge !== undefined) next.showBadge = Boolean(patch.showBadge);
  cfg.cosmic = next;
  saveAddonsCfg(cfg);
  syncCosmicRule(next);
  const reloadRequired = ensurePluginHooksActive();
  return { ok: true, cosmic: next, cosmicState: getCosmicState(), reloadRequired };
}

function cleanUserList(arr, max) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const s = String(item || "").replace(/\s+/g, " ").trim().slice(0, 180);
    if (!s) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

const ID_RE_ADDONS = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_USER_MEMORIES = 30;
const MAX_USER_RECENT = 10;
const MAX_USER_SUMMARY = 1400;

function cleanRecentThreadsLocal(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || "").trim();
    const project = String(item.project || "Général").replace(/\s+/g, " ").trim().slice(0, 40) || "Général";
    const title = String(item.title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const summary = String(item.summary || "").replace(/\s+/g, " ").trim().slice(0, 260);
    const at = Number(item.at) || 0;
    if (!summary) continue;
    const key = id && ID_RE_ADDONS.test(id) ? id.toLowerCase() : `${project.toLowerCase()}|${summary.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: id && ID_RE_ADDONS.test(id) ? id : "", project, title, summary, at });
    if (out.length >= MAX_USER_RECENT) break;
  }
  return out;
}

function buildGrowingSummary(recentThreads) {
  const list = cleanRecentThreadsLocal(recentThreads).slice(0, 4);
  if (!list.length) return "";
  return list.map(t => {
    const head = t.project && t.project !== "Général" ? `[${t.project}] ` : "";
    const ttl = t.title ? `${t.title} — ` : "";
    return `• ${head}${ttl}${t.summary}`;
  }).join("\n").slice(0, MAX_USER_SUMMARY);
}

export function syncSidecarViews() {
  try {
    if (!existsSync(PLUGIN_SIDECAR)) return false;
    const raw = readFileSync(PLUGIN_SIDECAR, "utf8");
    const doc = JSON.parse(raw);
    if (!doc || typeof doc !== "object") return false;
    const baseViews = [
      { path: "/", entrypoint: "SIDECAR_UI_ENTRYPOINT_SIDEBAR", title: "EcoGravity", hide_floating_composer: true },
      { path: "/panel", entrypoint: "SIDECAR_UI_ENTRYPOINT_AUX_PANE", title: "EcoGravity", show_in_toolbar: true },
      { path: "/cosmic", entrypoint: "SIDECAR_UI_ENTRYPOINT_AUX_PANE", title: "Cosmic Optimizer", show_in_toolbar: true }
    ];
    if (readAddonsCfg().contextFresh?.enabled) {
      baseViews.push({
        path: "/fresh",
        entrypoint: "SIDECAR_UI_ENTRYPOINT_AUX_PANE",
        title: "Contexte frais",
        show_in_toolbar: true
      });
    }
    const curViews = Array.isArray(doc?.ui_config?.views) ? doc.ui_config.views : [];
    const curNorm = JSON.stringify(curViews);
    const nextNorm = JSON.stringify(baseViews);
    if (curNorm === nextNorm) return false;
    doc.ui_config = { ...(doc.ui_config || {}), views: baseViews };
    writeAtomic(PLUGIN_SIDECAR, JSON.stringify(doc, null, 2) + "\n");
    return true;
  } catch {
    return false;
  }
}

export function getUserMemory() {
  const d = readJson(USER_MEMORY_FILE, {}) || {};
  const tone = Object.prototype.hasOwnProperty.call(USER_TONE_PRESETS, d.tone) ? d.tone : "direct";
  let rawMemories = Array.isArray(d.memories) ? d.memories : null;
  if (rawMemories === null && (Array.isArray(d.goals) || Array.isArray(d.facts))) {
    const g = (Array.isArray(d.goals) ? d.goals : []).map(x => {
      const s = String(x || "").replace(/\s+/g, " ").trim();
      return s ? (/^objectif\b/i.test(s) ? s : `Objectif : ${s}`) : "";
    }).filter(Boolean);
    rawMemories = [...g, ...(Array.isArray(d.facts) ? d.facts : [])];
  }
  const recentThreads = cleanRecentThreadsLocal(d.recentThreads);
  const summaryAuto = d.summaryAuto !== false;
  let projectSummary = String(d.projectSummary || "").replace(/\r\n/g, "\n").trim().slice(0, MAX_USER_SUMMARY);
  if (!projectSummary && summaryAuto && recentThreads.length) {
    projectSummary = buildGrowingSummary(recentThreads);
  }
  return {
    enabled: Boolean(readAddonsCfg().userMemory?.enabled),
    name: String(d.name || "").replace(/\s+/g, " ").trim().slice(0, 40),
    tone,
    customTone: String(d.customTone || "").replace(/\s+/g, " ").trim().slice(0, 240),
    memories: cleanUserList(rawMemories || [], MAX_USER_MEMORIES),
    projectSummary,
    summaryAuto,
    recentThreads,
    autoLearn: d.autoLearn !== false,
    updatedAt: Number(d.updatedAt) || 0
  };
}

export function getMemoryGraphStats() {
  let entities = 0;
  let observations = 0;
  let relations = 0;
  try {
    if (existsSync(MEMORY_GRAPH_FILE)) {
      const lines = readFileSync(MEMORY_GRAPH_FILE, "utf8").split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const obj = JSON.parse(line);
          if (obj?.type === "entity") {
            entities += 1;
            if (Array.isArray(obj.observations)) observations += obj.observations.length;
          } else if (obj?.type === "relation") {
            relations += 1;
          }
        } catch { }
      }
    }
  } catch { }
  return { entities, observations, relations, path: MEMORY_GRAPH_FILE, configured: hasMcpIn(PLUGIN_MCP, "memory") };
}

export function clearMemoryGraph() {
  try {
    if (existsSync(MEMORY_GRAPH_FILE)) unlinkSync(MEMORY_GRAPH_FILE);
  } catch { }
  return { ok: true, graph: getMemoryGraphStats() };
}

export function syncUserMemoryRule() {
  try {
    const m = getUserMemory();
    const hasMcp = hasMcpIn(PLUGIN_MCP, "memory");
    if (!m.enabled && !hasMcp) {
      if (existsSync(PLUGIN_USER_MEM_RULE)) unlinkSync(PLUGIN_USER_MEM_RULE);
      return false;
    }
    const lines = ["# Mémoire Perso — EcoGravity", ""];
    if (m.enabled) {
      if (m.name) lines.push(`- **Utilisateur** : **${m.name}** — utilise son prénom naturellement quand c'est pertinent.`);
      const toneText = m.tone === "custom" ? (m.customTone || USER_TONE_PRESETS.direct) : (USER_TONE_PRESETS[m.tone] || USER_TONE_PRESETS.direct);
      if (toneText) lines.push(`- **Ton** : ${toneText}`);
      if (m.projectSummary) {
        lines.push("- **Reprise rapide / Résumé en cours** :");
        for (const sl of m.projectSummary.split(/\r?\n/).slice(0, 8)) {
          if (sl.trim()) lines.push(`  ${sl.trim()}`);
        }
      }
      if (m.memories.length) {
        lines.push("- **Mémoires enregistrées** :");
        for (const f of m.memories.slice(0, 15)) lines.push(`  - ${f}`);
      }
    }
    if (hasMcp) {
      lines.push("- **Graphe mémoire MCP (`memory`)** : utilise les outils MCP `memory` pour enregistrer et retrouver les préférences, personnes, objectifs et décisions durables entre les sessions.");
    }
    lines.push("");
    mkdirSync(PLUGIN_RULES_DIR, { recursive: true });
    writeAtomic(PLUGIN_USER_MEM_RULE, lines.join("\n"));
    return true;
  } catch {
    return false;
  }
}

export function appendGrowingSummary({ id = "", project = "Général", title = "", summary = "" } = {}) {
  const cur = getUserMemory();
  if (!cur.enabled) return false;
  const cleanSum = String(summary || "").replace(/\s+/g, " ").trim().slice(0, 260);
  if (!cleanSum) return false;
  const cleanId = typeof id === "string" && ID_RE_ADDONS.test(id) ? id : "";
  const entry = {
    id: cleanId,
    project: String(project || "Général").replace(/\s+/g, " ").trim().slice(0, 40) || "Général",
    title: String(title || "").replace(/\s+/g, " ").trim().slice(0, 80),
    summary: cleanSum,
    at: Date.now()
  };
  const rest = cleanId
    ? cur.recentThreads.filter(t => t.id.toLowerCase() !== cleanId.toLowerCase())
    : cur.recentThreads.filter(t => t.summary.toLowerCase() !== cleanSum.toLowerCase());
  const recentThreads = [entry, ...rest].slice(0, MAX_USER_RECENT);
  const projectSummary = cur.summaryAuto !== false ? buildGrowingSummary(recentThreads) : cur.projectSummary;
  const next = {
    name: cur.name,
    tone: cur.tone,
    customTone: cur.customTone,
    memories: cur.memories,
    projectSummary,
    summaryAuto: cur.summaryAuto,
    recentThreads,
    autoLearn: cur.autoLearn,
    updatedAt: Date.now()
  };
  writeAtomic(USER_MEMORY_FILE, next);
  syncUserMemoryRule();
  return true;
}

export function rebuildGrowingSummary() {
  const cur = getUserMemory();
  const next = {
    name: cur.name,
    tone: cur.tone,
    customTone: cur.customTone,
    memories: cur.memories,
    projectSummary: buildGrowingSummary(cur.recentThreads),
    summaryAuto: true,
    recentThreads: cur.recentThreads,
    autoLearn: cur.autoLearn,
    updatedAt: Date.now()
  };
  writeAtomic(USER_MEMORY_FILE, next);
  syncUserMemoryRule();
  return { ok: true, userMemory: { ...next, enabled: cur.enabled } };
}

export function setUserMemory(patch = {}) {
  const cfg = readAddonsCfg();
  if (patch.enabled !== undefined) {
    cfg.userMemory.enabled = Boolean(patch.enabled);
    saveAddonsCfg(cfg);
  }
  const cur = getUserMemory();
  const recentThreads = patch.recentThreads !== undefined ? cleanRecentThreadsLocal(patch.recentThreads) : cur.recentThreads;
  const summaryAuto = patch.summaryAuto !== undefined ? Boolean(patch.summaryAuto) : (patch.projectSummary !== undefined ? false : cur.summaryAuto);
  const projectSummary = patch.projectSummary !== undefined
    ? String(patch.projectSummary || "").replace(/\r\n/g, "\n").trim().slice(0, MAX_USER_SUMMARY)
    : (summaryAuto && patch.recentThreads !== undefined ? buildGrowingSummary(recentThreads) : cur.projectSummary);
  const memories = patch.memories !== undefined
    ? cleanUserList(patch.memories, MAX_USER_MEMORIES)
    : cur.memories;
  const next = {
    name: patch.name !== undefined ? String(patch.name || "").replace(/\s+/g, " ").trim().slice(0, 40) : cur.name,
    tone: patch.tone !== undefined && Object.prototype.hasOwnProperty.call(USER_TONE_PRESETS, patch.tone) ? patch.tone : cur.tone,
    customTone: patch.customTone !== undefined ? String(patch.customTone || "").replace(/\s+/g, " ").trim().slice(0, 240) : cur.customTone,
    memories,
    projectSummary,
    summaryAuto,
    recentThreads,
    autoLearn: patch.autoLearn !== undefined ? Boolean(patch.autoLearn) : cur.autoLearn,
    updatedAt: Date.now()
  };
  writeAtomic(USER_MEMORY_FILE, next);
  syncUserMemoryRule();
  const reloadRequired = ensurePluginHooksActive();
  return { ok: true, userMemory: { ...next, enabled: cfg.userMemory.enabled }, graph: getMemoryGraphStats(), reloadRequired };
}

function computeScore(autoCompactEnabled, addons, cfg, watchdogConflict) {
  let score = 0;
  if (autoCompactEnabled) score += 20;
  if (addons.some(a => (a.id === "rtk" || a.id === "context-mode" || a.id === "repomix") && a.configured)) score += 15;
  if (addons.some(a => (a.id === "jcodemunch" || a.id === "serena") && a.configured)) score += 15;
  if (addons.some(a => a.id === "eco-read-guard" && a.configured)) score += 10;
  if (addons.some(a => a.id === "flash-agents" && a.configured)) score += 10;
  if (addons.some(a => a.id === "persistent-mode" && a.configured)) score += 10;
  if (addons.some(a => ["auto-verify", "smart-context", "project-memory", "cosmic"].includes(a.id) && a.configured)) score += 10;
  if (cfg.outputMode !== "off") score += 5;
  if (!watchdogConflict.active) score += 5;
  return Math.min(100, score);
}

function buildPresetsStatus(autoCompactEnabled, addons, cfg, watchdogConflict) {
  const byId = new Map(addons.map(a => [a.id, a]));
  return INSTALL_PRESETS.map(p => {
    let totalCount = 0;
    let readyCount = 0;
    const missingLabels = [];

    if (p.enableAutoCompact) {
      totalCount += 1;
      if (autoCompactEnabled) readyCount += 1;
      else missingLabels.push("AutoCompact");
    }

    for (const addonId of p.addons) {
      const a = byId.get(addonId);
      if (!a) continue;
      totalCount += 1;
      if (a.configured) readyCount += 1;
      else missingLabels.push(a.name);
    }

    if (p.outputMode) {
      totalCount += 1;
      if (cfg.outputMode !== "off") readyCount += 1;
      else missingLabels.push("Mode Concis");
    }

    if (p.disableWatchdog && watchdogConflict.present) {
      totalCount += 1;
      if (!watchdogConflict.active) readyCount += 1;
      else missingLabels.push("Coupure doublon");
    }

    return {
      id: p.id,
      name: p.name,
      badge: p.badge,
      desc: p.desc,
      items: p.items,
      addonIds: p.addons,
      readyCount,
      totalCount,
      missingCount: totalCount - readyCount,
      missingLabels,
      ready: readyCount === totalCount
    };
  });
}

export function getAddonsSnapshot(autoCompactEnabled = true) {
  const cfg = readAddonsCfg();
  const runtimes = getRuntimes(false);
  const addons = ADDON_CATALOG.map(def => {
    const st = detectAddonState(def, cfg);
    return {
      ...def,
      ...st,
      hotToggle: HOT_TOGGLE_IDS.has(def.id),
      missingPrereq: st.installed ? null : getMissingPrereq(def.id, runtimes)
    };
  });
  const watchdogConflict = getWatchdogConflict();
  const score = computeScore(autoCompactEnabled, addons, cfg, watchdogConflict);
  const configuredCount = addons.filter(a => a.configured).length;
  const presets = buildPresetsStatus(autoCompactEnabled, addons, cfg, watchdogConflict);
  return {
    score,
    configuredCount,
    totalCount: addons.length,
    activeWithCore: configuredCount + (autoCompactEnabled ? 1 : 0),
    totalWithCore: addons.length + 1,
    addons,
    presets,
    runtimes,
    outputMode: cfg.outputMode,
    persistentMode: cfg.persistentMode,
    cosmic: cfg.cosmic,
    cosmicState: getCosmicState(),
    contextFresh: cfg.contextFresh,
    autoReload: cfg.autoReload,
    reloadState: getReloadState(),
    recentProjects: getRecentProjects(),
    watchdogConflict,
    cache: getCacheStats(),
    memoryStats: getMemoryStats(),
    reloadHint: "Les modules intégrés s’appliquent à chaud ; les serveurs MCP déclenchent un rechargement automatique d’Antigravity au repos."
  };
}
