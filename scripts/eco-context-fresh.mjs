#!/usr/bin/env node
// EcoGravity — eco-context-fresh.mjs
// Hook PreInvocation léger : signale quand la discussion dépasse 75 % (puis 88 %)
// et propose le pill officiel vers le panneau Contexte frais.

import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const ID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const GUARD_DIR = join(homedir(), ".gemini", "autocompact");
const DATA_DIR = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AutoCompact-AG");
const ADDONS_FILE = join(DATA_DIR, "addons.json");
const TOKENS_FILE = join(GUARD_DIR, "tokens.json");

function readJson(p, fallback) {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; }
}

function writeAtomic(p, data) {
  mkdirSync(resolve(p, ".."), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), "utf8");
  renameSync(tmp, p);
}

function emptyOut() {
  process.stdout.write("{}");
  process.exit(0);
}

try {
  const addons = readJson(ADDONS_FILE, {}) || {};
  if (!addons?.contextFresh?.enabled) emptyOut();

  const raw = readFileSync(0, "utf8");
  if (!raw || !raw.trim()) emptyOut();
  const e = JSON.parse(raw);

  if (e.hookEventName !== "PreInvocation") emptyOut();
  if (Number(e.invocationNum || 0) !== 0) emptyOut();

  const id = typeof e.conversationId === "string" && ID_RE.test(e.conversationId) ? e.conversationId : "";
  if (!id) emptyOut();
  if (e.rootConversationId && id !== e.rootConversationId) emptyOut();

  const tokens = readJson(TOKENS_FILE, {}) || {};
  const t = tokens[id];
  const used = Number(t?.used) || 0;
  const max = Number(t?.max) || 0;
  if (used <= 0 || max <= 0) emptyOut();

  const pct = Math.min(100, Math.round((used * 1000) / max) / 10);
  const tier = pct >= 88 ? 88 : (pct >= 75 ? 75 : 0);
  if (!tier) emptyOut();

  const markerPath = join(GUARD_DIR, `fresh-hint-${id}.json`);
  const marker = readJson(markerPath, {}) || {};
  if (Number(marker.tier || 0) >= tier) emptyOut();

  try { writeAtomic(markerPath, { tier, pct, at: Date.now() }); } catch { }

  const levelLabel = tier >= 88 ? "critique" : "élevé";
  const msg = `EcoGravity Contexte Frais : contexte ${levelLabel} (${pct} %). Mentionne brièvement le bouton [Contexte frais](sidecar://autocompact/panel/fresh) pour repartir sur une nouvelle discussion avec résumé si l'utilisateur veut alléger la session.`;
  process.stdout.write(JSON.stringify({
    injectSteps: [{ systemMessage: { systemMessage: msg } }],
    terminationBehavior: ""
  }));
} catch {
  process.stdout.write("{}");
}
