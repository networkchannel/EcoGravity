---
name: eco-audit
description: Affiche l'état complet EcoGravity v3.0.0 (économies, Read-Once, cache-hit %, RTK, variables env natives et .claudeignore).
---

Exécute le script d'audit EcoGravity en lecture seule :
```bash
node ~/.claude/ecogravity/scripts/eco-audit.mjs
```
Si des dossiers lourds ne sont pas ignorés et que l'utilisateur souhaite créer ou compléter `.claudeignore`, propose :
```bash
node ~/.claude/ecogravity/scripts/eco-audit.mjs --write-ignore
```
Présente ensuite un résumé ultra-concis (6 à 8 puces max) avec les actions recommandées.
