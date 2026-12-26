---
name: eco-fresh
description: Prépare un brief de reprise ultra-compact et l'enregistre pour redémarrer proprement après /clear.
---

Génère un **brief de reprise EcoGravity** ultra-compact (≤ 30 lignes) :
1. Objectif en cours & contraintes clés.
2. Ce qui est terminé (fichiers + statut de vérification).
3. Ce qui reste à faire (ordre exact) et erreurs déjà rencontrées/corrigées.
4. Enregistre ce brief dans `~/.ecogravity/claude/handoffs/` (ou utilise `git status --short` + un script Node minimal sans secret) pour que `SessionStart` le réinjecte automatiquement après `/clear`.
5. Affiche ensuite le brief prêt à coller et indique à l'utilisateur qu'il peut lancer `/clear` puis envoyer « reprends ».
