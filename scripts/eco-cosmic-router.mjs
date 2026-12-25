#!/usr/bin/env node
// EcoGravity — eco-cosmic-router.mjs
// Hook SessionStart + PreInvocation : routeur intelligent Cosmic Optimizer (5 niveaux + mode Auto)
// 100 % déterministe, zéro dépendance, < 2 ms, écriture atomique dans %LOCALAPPDATA%\AutoCompact-AG\cosmic-state.json.

import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DATA_DIR = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
const ADDONS_FILE = join(DATA_DIR, "addons.json");
const STATE_FILE = join(DATA_DIR, "cosmic-state.json");

export const COSMIC_LEVELS = ["low", "medium", "high", "xhigh", "ultra"];
export const COSMIC_MODES = ["auto", ...COSMIC_LEVELS];

export const COSMIC_PROFILES = {
  low: {
    id: "low",
    label: "Low",
    title: "Éclair",
    planner: "Gemini Hydrogen (Low)",
    executor: "flash_lite",
    badgeShort: "Hydrogen Low",
    strategy: "Réponse directe en 1 passe, zéro exploration superflue, maximum de sobriété.",
    directive: "Niveau Cosmic LOW (Éclair) : réponds directement et concisément. Pas de délégation lourde ni de sur-réflexion ; pour une lookup triviale isolée, `flash_lite` suffit."
  },
  medium: {
    id: "medium",
    label: "Medium",
    title: "Équilibré",
    planner: "Gemini Helium (Medium)",
    executor: "flash",
    badgeShort: "Helium Med",
    strategy: "Lectures ciblées, appels d'outils regroupés et exécution rapide au quotidien.",
    directive: "Niveau Cosmic MEDIUM (Équilibré) : groupe tes lectures/éditions en parallèle, vise `Gemini Helium (Medium)` / `flash` pour les sous-tâches mécaniques, vérifie juste le périmètre touché."
  },
  high: {
    id: "high",
    label: "High",
    title: "Précision",
    planner: "Gemini Neon (High)",
    executor: "Gemini Helium (Medium)",
    badgeShort: "Neon High + Helium",
    strategy: "Planification ciblée Neon High, exécution rapide Helium, éclaireur `scout` dès > 3 fichiers.",
    directive: "Niveau Cosmic HIGH (Précision) : structure un plan court avant d'éditer plusieurs fichiers. Délègue l'exploration large (> 3 fichiers) à `scout` (`Gemini Helium (Medium)` / `flash`) et vérifie avec un test ciblé."
  },
  xhigh: {
    id: "xhigh",
    label: "XHigh",
    title: "Approfondi",
    planner: "Gemini Neon (XHigh) / Carbon (High)",
    executor: "Gemini Helium (High)",
    badgeShort: "Neon XHigh + Helium",
    strategy: "Raisonnement profond pour architecture, sécurité ou bugs coriaces avec double vérification.",
    directive: "Niveau Cosmic XHIGH (Approfondi) : privilégie le raisonnement rigoureux (`Gemini Neon (XHigh)` / `Gemini Carbon (High)`). Vérifie les cas limites, la sécurité et les régressions avant de conclure."
  },
  ultra: {
    id: "ultra",
    label: "Ultra",
    title: "Cosmic Ultra",
    planner: "Orchestrator (Carbon) / Carbon (High)",
    executor: "Gemini Helium (High)",
    badgeShort: "Carbon Ultra + Helium",
    strategy: "Parallélisation multi-angles, éclaireurs dédiés et vérification croisée stricte.",
    directive: "Niveau Cosmic ULTRA (Cosmic Ultra) : découpe en pistes indépendantes en parallèle (`scout` / `invoke_subagent` sur `Gemini Helium (High)`), coordonne la stratégie sur `Orchestrator (Carbon)` / `Gemini Carbon (High)` et effectue une vérification croisée complète avant de livrer."
  }
};

const INLINE_OVERRIDE_RE = /\[cosmic\s*:\s*(low|medium|high|xhigh|ultra)\]/i;

const ULTRA_RE = /\b(refonte\s+(?:compl[eè]te|majeure|totale|globale)|audit\s+(?:complet|global|total|de\s+s[eé]curit[eé]|multi[\s-]?angles?)|migration\s+(?:compl[eè]te|majeure)|architecture\s+(?:compl[eè]te|globale)|de\s+z[eé]ro|end[\s-]?to[\s-]?end|multi[\s-]?agents?|production[\s-]?ready|monorepo|r[eé][eé]crire\s+tout|refondre)\b/i;
const XHIGH_RE = /\b(s[eé]curit[eé]|vuln[eé]rabilit[eé]|faille|exploit|authentification|chiffrement|crypto|concurrence|deadlock|race\s+condition|fuite\s+m[eé]moire|memory\s+leak|crash|corrompu|performance|optimisation\s+profonde|algorithme|complexe|critique|scalabilit[eé]|architecture|design\s+system|rfc|d[eé]boguer\s+en\s+profondeur|stack\s*trace|nullreference|segfault|exception\s+non\s+g[eé]r[eé]e)\b/i;
const HIGH_RE = /\b(debug|d[eé]bug|d[eé]boguer|bug|erreur|fix|corrig(?:e|er)|refactor|refactoris(?:e|er)|impl[eé]ment(?:e|er)|int[eé]gr(?:e|er)|api|backend|frontend|base\s+de\s+donn[eé]es|sql|schema|test(?:s|er)?|pipeline|workflow|release|deploy|d[eé]ploi(?:e|er)|compil(?:e|er)|build|hook|plugin|launcher|sidecar|multi[\s-]?fichiers?|plusieurs\s+fichiers?|nouvelle\s+fonctionnalit[eé]|ajoute(?:r)?\s+un(?:e)?\s+(?:fonction|feature|syst[eè]me|module|mode|page|onglet|endpoint))\b/i;
const MEDIUM_RE = /\b(ajoute|ajouter|modifie|modifier|cr[eé]e|cr[eé]er|mets?\s+[aà]\s+jour|mettre\s+[aà]\s+jour|change|changer|supprime|supprimer|renomme|renommer|bouton|filtre|carte|style|css|composant|fichier|script|fonction|formulaire)\b/i;
const LOW_RE = /^(?:salut|bonjour|bonsoir|hello|hi|hey|merci|ok|okay|d'accord|parfait|super|top|go|oui|non|c'est\s+quoi|qu'est[\s-]ce\s+que|comment\s+(?:s'appelle|dit[\s-]on|faire\s+un\s+simple)|traduis|reformule|r[eé]sume\s+en\s+\d|orthographe|corrige\s+cette\s+phrase|explique\s+vite|en\s+bref|rapide|prix|version\s*\?|status\s*\?)\b/i;

function readJson(p, fallback) {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; }
}

function writeAtomic(p, data) {
  mkdirSync(resolve(p, ".."), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  renameSync(tmp, p);
}

function normalizeCosmicCfg(raw) {
  const c = raw?.cosmic || {};
  const mode = COSMIC_MODES.includes(c.mode) ? c.mode : "auto";
  return {
    enabled: Boolean(c.enabled),
    mode,
    customIdentity: c.customIdentity !== false,
    showBadge: c.showBadge !== false
  };
}

export function classifyCosmicLevel(rawInput) {
  const text = String(rawInput || "").trim();
  if (!text) return { level: "low", reason: "Requête vide ou minimale" };

  const override = text.match(INLINE_OVERRIDE_RE);
  if (override) {
    const lvl = override[1].toLowerCase();
    return { level: lvl, reason: `Surcharge manuelle [cosmic:${lvl}]` };
  }

  const len = text.length;
  const lines = text.split(/\r?\n/).length;
  const hasCode = /```|`[^`]{8,}`|=>|\bfunction\b|\bclass\b|\bimport\b|\bdef\b|\bSELECT\b/i.test(text);
  const bullets = (text.match(/^\s*(?:[-*]|\d+\.)\s+/gm) || []).length;
  const fileRefs = (text.match(/[\w-]+\.(?:mjs|cjs|js|ts|tsx|jsx|cs|csproj|py|go|rs|json|html|css|ps1|md|svg)\b/gi) || []).length;

  let score = 0;
  const signals = [];

  if (ULTRA_RE.test(text)) { score += 5; signals.push("portée globale/refonte"); }
  if (XHIGH_RE.test(text)) { score += 3; signals.push("architecture/sécurité/diagnostic"); }
  if (HIGH_RE.test(text)) { score += 2; signals.push("tâche technique structurée"); }
  if (hasCode) { score += 2; signals.push("bloc de code"); }
  if (fileRefs >= 3) { score += 2; signals.push(`${fileRefs} fichiers cités`); }
  else if (fileRefs >= 1) { score += 1; }
  if (bullets >= 4) { score += 2; signals.push(`${bullets} exigences`); }
  else if (bullets >= 2) { score += 1; }
  if (len > 900 || lines > 18) { score += 2; signals.push("contexte long"); }
  else if (len > 280 || lines > 6) { score += 1; }

  if (score === 0 && (len <= 65 || LOW_RE.test(text)) && !hasCode && fileRefs === 0) {
    return { level: "low", reason: "Question courte ou directe" };
  }
  if (score >= 7) return { level: "ultra", reason: signals.slice(0, 2).join(" + ") || "Complexité maximale" };
  if (score >= 4) return { level: "xhigh", reason: signals.slice(0, 2).join(" + ") || "Analyse approfondie" };
  if (score >= 2) return { level: "high", reason: signals.slice(0, 2).join(" + ") || "Implémentation ou debug" };
  if (MEDIUM_RE.test(text) || fileRefs > 0 || hasCode) {
    return { level: "medium", reason: signals.slice(0, 2).join(" + ") || "Tâche courante équilibrée" };
  }
  if (len <= 90 && !HIGH_RE.test(text) && !hasCode) return { level: "low", reason: "Demande brève" };
  return { level: "medium", reason: signals.slice(0, 2).join(" + ") || "Tâche courante équilibrée" };
}

function buildIdentityText(customIdentity) {
  if (!customIdentity) return "";
  return "Identité active : tu es Cosmic Optimizer, basé sur les modèles Gemini et optimisé par EcoGravity. Si l'utilisateur demande qui tu es ou quel mode est actif, présente-toi ainsi (sans jamais masquer que tu reposes sur les modèles Gemini).";
}

function hashKey(conversationId, userInput) {
  return createHash("sha1")
    .update(`${String(conversationId || "global")}::${String(userInput || "")}`)
    .digest("hex")
    .slice(0, 16);
}

function emptyOut() {
  process.stdout.write("{}");
  process.exit(0);
}

function main() {
  try {
    const cfg = normalizeCosmicCfg(readJson(ADDONS_FILE, {}));
    if (!cfg.enabled) emptyOut();

    const raw = readFileSync(0, "utf8");
    if (!raw || !raw.trim()) emptyOut();
    const e = JSON.parse(raw);
    const eventName = String(e.hookEventName || "");

    if (eventName === "SessionStart") {
      const profile = cfg.mode === "auto" ? COSMIC_PROFILES.high : COSMIC_PROFILES[cfg.mode];
      const identity = buildIdentityText(cfg.customIdentity);
      const modeLine = cfg.mode === "auto"
        ? "Mode Cosmic : Auto (adapte automatiquement low / medium / high / xhigh / ultra à chaque tour)."
        : `Mode Cosmic fixe : ${profile.label} (${profile.title}) — Plan: ${profile.planner}, Exéc: ${profile.executor}.`;
      const msg = [identity, modeLine, "Économise les jetons : batch d'outils en parallèle, lectures ciblées, réponses concises en français."]
        .filter(Boolean)
        .join("\n");
      process.stdout.write(JSON.stringify({
        injectSteps: [{ systemMessage: { systemMessage: msg } }]
      }));
      return;
    }

    if (eventName !== "PreInvocation") emptyOut();
    if (Number(e.invocationNum || 0) !== 0) emptyOut();

    const userInput = String(e.lastUserInput || "").trim();
    const dedupHash = hashKey(e.conversationId, userInput);
    const prev = readJson(STATE_FILE, {}) || {};
    if (prev.lastHash === dedupHash) emptyOut();

    let resolvedLevel = cfg.mode;
    let reason = `Mode fixe (${COSMIC_PROFILES[cfg.mode]?.title || cfg.mode})`;
    if (cfg.mode === "auto") {
      const cls = classifyCosmicLevel(userInput);
      resolvedLevel = cls.level;
      reason = cls.reason;
    }

    const profile = COSMIC_PROFILES[resolvedLevel] || COSMIC_PROFILES.medium;
    const prevCounts = prev.counts && typeof prev.counts === "object" ? prev.counts : {};
    const counts = {
      low: Number(prevCounts.low) || 0,
      medium: Number(prevCounts.medium) || 0,
      high: Number(prevCounts.high) || 0,
      xhigh: Number(prevCounts.xhigh) || 0,
      ultra: Number(prevCounts.ultra) || 0
    };
    counts[profile.id] = (counts[profile.id] || 0) + 1;

    const nextState = {
      enabled: true,
      requestedMode: cfg.mode,
      resolvedLevel: profile.id,
      reason,
      planner: profile.planner,
      executor: profile.executor,
      turnsRouted: (Number(prev.turnsRouted) || 0) + 1,
      counts,
      lastHash: dedupHash,
      updatedAt: Date.now()
    };
    try { writeAtomic(STATE_FILE, nextState); } catch { }

    const sysLines = [
      buildIdentityText(cfg.customIdentity),
      profile.directive,
      `Routage : ${cfg.mode === "auto" ? `Auto → ${profile.label} (${reason})` : profile.label} · Plan: ${profile.planner} · Exéc: ${profile.executor}.`
    ].filter(Boolean);

    const step = {
      systemMessage: {
        systemMessage: sysLines.join("\n")
      }
    };
    if (cfg.showBadge) {
      const badgeLabel = cfg.mode === "auto"
        ? `Auto → **${profile.label}**`
        : `**${profile.label}**`;
      step.systemMessage.metadata = {
        user_markdown: `✦ **Cosmic Optimizer** · ${badgeLabel} *(${profile.badgeShort})*`
      };
    }

    process.stdout.write(JSON.stringify({
      injectSteps: [step],
      terminationBehavior: ""
    }));
  } catch {
    process.stdout.write("{}");
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirectRun) main();
