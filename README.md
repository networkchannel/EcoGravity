# EcoGravity

Suite modulaire d’économie de quota, de stabilité et d’intelligence pour **Antigravity** (Windows x64).

## Installation rapide (public)

### Option 1 — En 1 clic (recommandé)
Télécharge **`AutoCompact.exe`** depuis la [dernière release GitHub](https://github.com/networkchannel/EcoGravity/releases/latest) et lance-le.

Le **configurateur intégré** embarque tout le plugin (aucun `git clone` nécessaire), vérifie Antigravity & Node.js, te laisse choisir un profil (**Essentiel**, **Minimal** ou **Avancé**), et installe EcoGravity en 1 clic sans jamais écraser tes fichiers locaux (`mcp_config.json`, `rules/`, `agents/`).

### Option 2 — En 1 ligne PowerShell
```powershell
irm https://raw.githubusercontent.com/networkchannel/EcoGravity/main/install.ps1 | iex
```
Installe automatiquement `.NET Desktop Runtime 8` et `Node.js LTS` via `winget` si absents, vérifie la signature **SHA-256** de `AutoCompact.exe` et ouvre le configurateur.

## Nouveautés v2.4.0

- **Rechargement automatique intelligent** :
  - Les **6 modules intégrés** (`Persistent Mode`, `Auto-Verify`, `Smart Context`, `Project Memory`, `Eco Read Guard`, `RTK`) s’activent **à chaud** sans redémarrer Antigravity.
  - Les modifications de serveurs **MCP** affichent une bannière globale avec compte à rebours annulable (12 s au repos) qui relance proprement Antigravity.
  - Le panneau Sidecar détecte et recharge automatiquement son interface/code après mise à jour.
- **Interface Sidecar plus propre & pédagogique** :
  - **Guide de démarrage rapide** en 3 étapes (masquable, rouvrable via `? Guide`) + tiroir **Comment ça marche ? (30 s)**.
  - Recherche rapide + filtre **Intelligence** dans les Add-ons, badges `À chaud` / `Rechargement auto`, prérequis manquants avec lien direct.
  - Sélecteur de dossier natif **`Parcourir…`** et puces de projets récents pour `.antigravityignore`.
- **Launcher configurateur autonome (`AutoCompact.exe`)** :
  - 3 onglets (**Tableau de bord**, **Configuration**, **Installation**), synchro en direct avec le panneau Antigravity.
  - Mise à jour **1-clic** vérifiée SHA-256 depuis GitHub Releases et désinstallation propre intégrée.

## Modules inclus

- **AutoCompact** : compresse automatiquement la conversation avant le plafond de contexte, sans interrompre la tâche en cours.
- **Persistent Mode** : watchdog anti-freeze et anti-boucle avec reprise automatique.
- **Auto-Verify** : contrôle syntaxique post-édition sans exécuter le code (`.json`, `.js`/`.mjs`/`.cjs`, `.py`, `.ps1`, `.html`).
- **Smart Context** : mini-brief `SessionStart` (~400 jetons max : stack, arborescence, Git, leçons mémoire).
- **Project Memory** : mémoire locale des corrections de commandes par projet (filtrage anti-secrets).
- **Packs d’add-ons en 1 clic** : **Essentiel**, **Développeur** (recommandé) et **Complet**.

## Prérequis

- Windows x64
- Antigravity App
- Node.js (requis pour les hooks et le panneau sidecar — installable en 1 clic depuis le Launcher)
- .NET Desktop Runtime 8 x64 (et SDK .NET 8 uniquement pour recompiler depuis les sources)

## Développement local

```powershell
git clone https://github.com/networkchannel/EcoGravity.git
cd EcoGravity
.\install.ps1 -Build   # compile AutoCompact.exe (bundle embarqué), déploie et lance
.\install.ps1 -Update  # git pull + redéploiement sans écraser les configs locales
```

## CI/CD

Chaque push de tag `v*` déclenche `.github/workflows/release.yml` (`windows-latest`, .NET 8) qui valide JSON/JS, compile `AutoCompact.exe` avec le plugin embarqué, génère `AutoCompact.exe.sha256` et publie la GitHub Release automatiquement.

## Désinstallation

Ouvre le **Launcher EcoGravity** → onglet **Installation** → **Retirer**.
Ou manuellement : quitte `AutoCompact.exe`, ferme Antigravity et supprime `%USERPROFILE%\.gemini\config\plugins\autocompact` (ainsi que `%LOCALAPPDATA%\AutoCompact-AG` pour effacer les réglages).
