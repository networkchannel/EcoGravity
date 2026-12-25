---
name: cosmic
description: >-
  Consulter ou piloter à chaud le mode Cosmic Optimizer d'EcoGravity (auto, low,
  medium, high, xhigh, ultra, on, off) basé sur les modèles Gemini.
---

# Skill `/cosmic` — Pilotage de Cosmic Optimizer

Permet de consulter l'état du routeur **Cosmic Optimizer** ou de basculer son niveau de réflexion à chaud dans `%LOCALAPPDATA%\AutoCompact-AG\addons.json` (sans redémarrer Antigravity).

## Fichiers clés
- Config : `%LOCALAPPDATA%\AutoCompact-AG\addons.json` (clé `cosmic`: `{ enabled, mode, customIdentity, showBadge }`)
- État live : `%LOCALAPPDATA%\AutoCompact-AG\cosmic-state.json`
- Règle d'identité synchronisée : `%USERPROFILE%\.gemini\config\plugins\autocompact\rules\ecogravity-cosmic.md`

## Valeurs supportées
- Modes : `auto` (recommandé), `low`, `medium`, `high`, `xhigh`, `ultra`
- Activation : `on` (`enabled: true`), `off` (`enabled: false`)
- Surcharge ponctuelle dans un message : `[cosmic:low|medium|high|xhigh|ultra]`

## Procédure
1. Si l'utilisateur demande l'état (`/cosmic` sans argument) : lis `addons.json` et `cosmic-state.json`, puis résume en 3 lignes (actif/inactif, mode demandé, dernier niveau résolu + compteur de tours).
2. Si l'utilisateur demande un changement (ex. `/cosmic ultra`, `/cosmic auto`, `/cosmic off`) : mets à jour uniquement `cfg.cosmic` dans `%LOCALAPPDATA%\AutoCompact-AG\addons.json` (en préservant toutes les autres clés), puis synchronise ou supprime `rules\ecogravity-cosmic.md` selon `enabled && customIdentity`.
3. Confirme en 1 ligne avec le couple Planificateur / Exécuteur Gemini correspondant.
