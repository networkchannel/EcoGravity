---
name: eco-audit
description: Affiche l'état des hooks EcoGravity, des profils effort, de la mémoire native Codex et de RTK.
---

Exécute un diagnostic court (lecture seule) :
1. Vérifie `~/.ecogravity/codex/stats.json` (si présent).
2. Vérifie `~/.codex/hooks.json` et la présence de `.codexignore`/`.ecogravityignore`.
3. Vérifie si `rtk` est installé (`where.exe rtk` ou `which rtk`).
4. Rappelle à l'utilisateur de vérifier `/hooks` (approbation trust), `/status` (contexte & modèle) et les profils `codex -p eco-low|eco-medium|eco-high|eco-xhigh`.
Présente un résumé en 6–10 puces max.
