---
name: eco-audit
description: Affiche l'état complet EcoGravity v3.0.0 sur Codex (économies, Read-Once, features TOML, profils eco-*, RTK et .codexignore).
---

Exécute le script d'audit EcoGravity en lecture seule :
```bash
node ~/.codex/ecogravity/scripts/eco-audit.mjs
```
Si des dossiers lourds ne sont pas ignorés et que l'utilisateur veut générer `.codexignore`, propose :
```bash
node ~/.codex/ecogravity/scripts/eco-audit.mjs --write-ignore
```
Rappelle aussi `/hooks` (approbation trust) et `/status` (contexte), puis résume en 6 à 8 puces max.
