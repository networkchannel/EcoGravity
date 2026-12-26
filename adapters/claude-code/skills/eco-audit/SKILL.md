---
name: eco-audit
description: Affiche l'état des hooks EcoGravity, des statistiques d'économie, de RTK et de .claudeignore.
---

Exécute un diagnostic court via Bash (lecture seule) :
1. Vérifie `~/.ecogravity/claude/stats.json` (si présent).
2. Vérifie si `rtk` est installé (`which rtk` / `where.exe rtk`).
3. Vérifie la présence de `.claudeignore` ou `.ecogravityignore` dans le projet courant.
4. Liste les plugins Claude Code actifs (`claude plugin list`).
Présente un résumé en 6–10 puces max avec les actions recommandées.
