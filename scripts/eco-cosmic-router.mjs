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

const STACK_TRACE_RE = /(?:\bat\s+[\w$.<>]+\s*\([^)]*:\d+:\d+\)|Traceback \(most recent call last\)|NullReferenceException|UnhandledPromiseRejection|Segmentation fault|SIGSEGV|panic:|Error:\s+.+\n\s+at\s+)/i;

// Intentions simples / mécaniques : toujours LOW même sur un texte très long
const SIMPLE_TEXT_TASK_RE = /\b(traduis|traduire|translate|en\s+(?:anglais|fran[cç]ais|espagnol|allemand|italien|arabe)|r[eé]sume(?:r)?|synth[eé]tise(?:r)?|reformule(?:r)?|paraphrase(?:r)?|tl\s*;\s*dr|tldr|simplifie(?:r)?|raccourci(?:s|r)|orthographe|grammaire|conjugaison|fautes?\s+(?:d'orthographe|de\s+frappe|de\s+grammaire)|corrige(?:r)?\s+(?:les\s+fautes|l'orthographe|ce\s+texte|cette\s+phrase|mon\s+texte|la\s+grammaire)|rends?\s+(?:plus\s+)?(?:pro|professionnel|naturel|fluide|court|clair|poli)|formate(?:r)?|indente(?:r)?|trie(?:r)?|enl[eè]ve(?:r)?\s+les\s+doublons|supprime(?:r)?\s+les\s+doublons|mets?\s+(?:en|[çc]a\s+en)\s+(?:tableau|liste|puces|json|csv|markdown)|converti(?:s|r)\s+en\s+(?:csv|json|yaml|markdown|tableau|texte)|extrait(?:s|e|re)?\s+les\s+(?:emails?|mails?|noms?|dates?|liens?|urls?|num[eé]ros?|prix|infos?|chiffres?))\b/i;

// Portée globale / système → ULTRA
const ULTRA_RE = /\b(refonte\s+(?:compl[eè]te|majeure|totale|globale)|audit\s+(?:complet|global|total|de\s+s[eé]curit[eé]|multi[\s-]?angles?)|migration\s+(?:compl[eè]te|majeure)|architecture\s+(?:compl[eè]te|globale|de\s+z[eé]ro)|de\s+z[eé]ro|r[eé][eé]crire\s+(?:tout|de\s+z[eé]ro)|refondre|monorepo|multi[\s-]?agents?)\b/i;
const END_TO_END_RE = /\bend[\s-]?to[\s-]?end\b/i;

// Problèmes techniques profonds → XHIGH (évite "avis critique", "perf de ma pub", "corrige les fautes")
const XHIGH_RE = /\b(vuln[eé]rabilit[eé]|faille(?:\s+de\s+s[eé]curit[eé]|\s+sql|\s+xss|\s+csrf)?|injection\s+sql|\bxss\b|\bcsrf\b|exploit|chiffrement|cryptograph\w*|race\s+condition|deadlock|interblocage|concurrence|fuite\s+m[eé]moire|memory\s+leak|segfault|cause\s+racine|root\s+cause|architecture|arbitrages?|trade[\s-]?offs?|algorithme|complexit[eé]\s+o\s*\(|preuve(?:\s+math[eé]matique)?|d[eé]montre(?:r)?|profilage|bottleneck|goulot\s+d'[eé]tranglement|stack\s*trace|nullreference|exception\s+non\s+g[eé]r[eé]e|d[eé]boguer\s+en\s+profondeur|recherches?\s+intensi\w*|optimis(?:e|er|ation)\b[\s\S]{0,60}\b(?:plug-?in|quota|moteur|perf(?:ormances?)?|plateformes?))\b/i;

// Exigences de rigueur (renforcent HIGH → XHIGH)
const RIGOR_RE = /\b(cas\s+limites?|edge\s+cases?|r[eé]gression(?:s)?|compar(?:e|er)\s+(?:les\s+)?(?:approches|options|solutions)|double\s+v[eé]rif(?:ication)?|sans\s+(?:rien\s+)?casser|tests?\s+de\s+non[\s-]?r[eé]gression)\b/i;

// Multi-couches (renforce XHIGH → ULTRA)
const MULTI_LAYER_RE = /\b(backend|back[\s-]?end|api|serveur)\b[\s\S]*\b(frontend|front[\s-]?end|ui|bdd|base\s+de\s+donn[eé]es|sql|ci\/cd|ci|pipeline|docker|infra)\b|\b(frontend|front[\s-]?end|ui)\b[\s\S]*\b(backend|back[\s-]?end|api|bdd|base\s+de\s+donn[eé]es|sql)\b/i;

// Tâches dev / debug / intégration → HIGH
const HIGH_DEBUG_RE = /\b(debug|d[eé]bug|d[eé]boguer|bug|erreur|crash(?:e|er)?|plante|ne\s+(?:marche|fonctionne|compile|build|d[eé]marre)\s+plus|[eé]choue|fix(?:e|er)?|corrige(?:r)?\s+(?:le|la|les|ce|mon|un|une)\s+(?:bug|probl[eè]me|code|erreur|crash|switch|hook|script|fonction|build|ci|test|layout|alignement|style|css))\b/i;
const HIGH_DEV_RE = /\b(impl[eé]ment(?:e|er)|int[eé]gr(?:e|er)|refactor(?:is(?:e|er))?|optimis(?:e|er|ation)|endpoint|\bapi\b|migration|tests?\s+(?:unitaires?|d'int[eé]gration|e2e)|pipeline|\bci\b|workflow|release|d[eé]ploi(?:e|er)|deploy|compil(?:e|er)|build|hook|plug-?in|launcher|sidecar|sch[eé]ma\s+sql|base\s+de\s+donn[eé]es)\b/i;

// Action technique générique (ex: avec >= 2 fichiers cités → HIGH)
const TECH_ACTION_RE = /\b(ajoute(?:r)?|modifi(?:e|er)|cr[eé](?:e|er)|mets?\s+[aà]\s+jour|mettre\s+[aà]\s+jour|change(?:r)?|supprim(?:e|er)|renomm(?:e|er)|nettoi(?:e|er)|nettoyer|recalibr(?:e|er)|adapt(?:e|er)|r[eé][eé]cri(?:s|re)|r[eé]g[eé]n[eè]r(?:e|er)|synchronis(?:e|er)|branch(?:e|er)|c[aâ]bl(?:e|er)|corrig(?:e|er)|met(?:tre|s))\b/i;

// Modifications ciblées simples / explication de code précis → MEDIUM
const MEDIUM_EDIT_RE = /\b(ajoute(?:r)?|modifi(?:e|er)|cr[eé](?:e|er)|mets?\s+[aà]\s+jour|mettre\s+[aà]\s+jour|change(?:r)?|supprim(?:e|er)|renomm(?:e|er)|nettoi(?:e|er)|nettoyer|bouton|filtre|carte|style|css|composant|fichier|script|fonction|formulaire|config|couleur|ic[oô]ne|logo|tooltip|badge|titre|libell[eé])\b/i;
const MEDIUM_EXPLAIN_RE = /\b(explique(?:r)?|comment\s+(?:marche|fonctionne)|[àa]\s+quoi\s+sert|o[uù]\s+(?:est|se\s+trouve)|lis|regarde|analyse)\b/i;

const FILE_REF_RE = /[\w-]+\.(?:mjs|cjs|js|ts|tsx|jsx|cs|csproj|py|go|rs|json|html|css|ps1|md|svg|ya?ml|sql)\b/gi;

function extractInstruction(text) {
  const hasCodeBlock = /```[\s\S]*?```/.test(text);
  const hasStackTrace = STACK_TRACE_RE.test(text);

  // Retirer les blocs de code clôturés et citations Markdown (> ...)
  let stripped = text
    .replace(/```[\s\S]*?```/g, "\n")
    .replace(/^\s*>.*$/gm, "")
    .trim();

  if (!stripped) {
    return { instruction: "", hasCodeBlock, hasStackTrace, hasPastedPayload: true };
  }

  let hasPastedPayload = hasCodeBlock;
  const paragraphs = stripped.split(/\n\s*\n+/).map(p => p.trim()).filter(Boolean);

  if (stripped.length > 320 && paragraphs.length >= 2) {
    const first = paragraphs[0];
    const last = paragraphs[paragraphs.length - 1];
    const restAfterFirst = stripped.slice(stripped.indexOf(first) + first.length).trim();
    const restBeforeLast = stripped.slice(0, stripped.lastIndexOf(last)).trim();

    const firstIsCommand = (first.endsWith(":") && restAfterFirst.length >= 120)
      || (first.length <= 220 && restAfterFirst.length >= 260);
    const lastIsCommand = last.length <= 220 && restBeforeLast.length >= 350;

    if (firstIsCommand || lastIsCommand) {
      const picked = [];
      if (firstIsCommand) picked.push(first);
      if (lastIsCommand && last !== first) picked.push(last);
      stripped = picked.join("\n").trim();
      hasPastedPayload = true;
    }
  }

  return { instruction: stripped, hasCodeBlock, hasStackTrace, hasPastedPayload };
}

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
  if (!text) return { level: "low", reason: "Requête vide" };

  const override = text.match(INLINE_OVERRIDE_RE);
  if (override) {
    const lvl = override[1].toLowerCase();
    return { level: lvl, reason: `Surcharge manuelle [cosmic:${lvl}]` };
  }

  const { instruction, hasCodeBlock, hasStackTrace, hasPastedPayload } = extractInstruction(text);
  const target = instruction;
  if (!target) {
    return hasStackTrace
      ? { level: "high", reason: "Stack trace collée" }
      : { level: "medium", reason: hasCodeBlock ? "Bloc de code collé" : "Contenu collé sans consigne" };
  }

  const fileMatches = target.match(FILE_REF_RE) || [];
  const distinctFiles = new Set(fileMatches.map(f => f.toLowerCase())).size;

  const isSimpleTextTask = SIMPLE_TEXT_TASK_RE.test(target);
  const hasUltraIntent = ULTRA_RE.test(target) || (END_TO_END_RE.test(target) && HIGH_DEV_RE.test(target));
  const hasXhighIntent = XHIGH_RE.test(target);
  const hasHighDebug = HIGH_DEBUG_RE.test(target);
  const hasHighDev = HIGH_DEV_RE.test(target);
  const hasRigor = RIGOR_RE.test(target);
  const hasTechAction = TECH_ACTION_RE.test(target);
  const hasMultiLayer = MULTI_LAYER_RE.test(target);

  // 1. Intentions simples / mécaniques : toujours LOW quelle que soit la longueur ou le contenu collé
  if (isSimpleTextTask && !hasUltraIntent && !hasXhighIntent && !hasHighDebug && !hasHighDev) {
    return { level: "low", reason: "Transformation de texte simple" };
  }

  // 2. ULTRA : portée globale explicite OU (XHIGH + multi-composants / multi-couches)
  if (hasUltraIntent) {
    return { level: "ultra", reason: "Portée globale / refonte système" };
  }
  if (hasXhighIntent && (distinctFiles >= 3 || hasMultiLayer)) {
    return {
      level: "ultra",
      reason: distinctFiles >= 3
        ? `Problème profond + ${distinctFiles} fichiers`
        : "Problème profond multi-couches"
    };
  }

  // 3. XHIGH : problème technique profond OU (HIGH + exigences de rigueur / stack trace)
  if (hasXhighIntent) {
    return { level: "xhigh", reason: "Architecture, sécurité ou diagnostic profond" };
  }
  if ((hasHighDebug || hasHighDev) && hasRigor) {
    return { level: "xhigh", reason: "Tâche technique avec rigueur accrue" };
  }
  if (hasHighDebug && hasStackTrace) {
    return { level: "xhigh", reason: "Crash / exception avec stack trace" };
  }

  // 4. HIGH : debug/bug, implémentation/dev, ou >= 2 fichiers avec action technique
  if (hasHighDebug) {
    return { level: "high", reason: "Debug / correction de bug" };
  }
  if (hasHighDev) {
    return { level: "high", reason: "Implémentation ou tâche technique" };
  }
  if (distinctFiles >= 2 && hasTechAction) {
    return { level: "high", reason: `Modification multi-fichiers (${distinctFiles})` };
  }

  // 5. MEDIUM : modification ciblée, explication de code précis, ou consigne courte sur bloc de code
  if (MEDIUM_EDIT_RE.test(target)) {
    return { level: "medium", reason: "Modification ciblée" };
  }
  if (MEDIUM_EXPLAIN_RE.test(target) && (distinctFiles >= 1 || hasCodeBlock || /\b(code|fonction|script|classe|fichier|module|m[eé]thode|hook|regex)\b/i.test(target))) {
    return { level: "medium", reason: "Explication technique ciblée" };
  }
  if (hasCodeBlock && !isSimpleTextTask) {
    return { level: "medium", reason: "Analyse d'un bloc de code" };
  }

  // 6. LOW par défaut (aucun bonus lié à la longueur brute)
  return {
    level: "low",
    reason: hasPastedPayload ? "Demande simple sur texte collé" : "Demande simple ou conversationnelle"
  };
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

    const convId = String(e.conversationId || "global");
    const sameConv = prev.lastConvId === convId;
    const sameLevel = sameConv && prev.resolvedLevel === profile.id;
    const identityAlreadySent = prev.identitySentConvId === convId;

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
      lastConvId: convId,
      identitySentConvId: cfg.customIdentity ? convId : (prev.identitySentConvId || ""),
      updatedAt: Date.now()
    };
    try { writeAtomic(STATE_FILE, nextState); } catch { }

    // Delta-only v3.0.0 : évite de réinjecter l'identité et la directive complète si le niveau est inchangé
    if (sameLevel && identityAlreadySent) {
      if (!cfg.showBadge) emptyOut();
      const badgeLabel = cfg.mode === "auto"
        ? `Auto → **${profile.label}**`
        : `**${profile.label}**`;
      process.stdout.write(JSON.stringify({
        injectSteps: [{
          systemMessage: {
            systemMessage: `Cosmic: ${profile.label}`,
            metadata: {
              user_markdown: `✦ **Cosmic Optimizer** · ${badgeLabel} *(${profile.badgeShort})*`
            }
          }
        }],
        terminationBehavior: ""
      }));
      return;
    }

    const sysLines = [
      identityAlreadySent ? "" : buildIdentityText(cfg.customIdentity),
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
