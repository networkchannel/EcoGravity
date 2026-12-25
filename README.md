# EcoGravity

Suite modulaire d’économie de quota pour **Antigravity** (Windows x64).

## Contenu

- **AutoCompact** : compresse automatiquement la conversation avant le plafond de contexte, sans interrompre la tâche en cours, avec bannière discrète dans le fil.
- **Packs d’add-ons en 1 clic** (depuis l’onglet **Add-ons**) :
  - **Essentiel** : AutoCompact, RTK, Eco Read Guard, Ripgrep + fd, style Concis.
  - **Développeur** : tout Essentiel + Context Mode MCP, jCodeMunch MCP, sous-agents Flash.
  - **Complet** : tout Développeur + Repomix MCP, Serena MCP (dashboard navigateur désactivé par défaut).
- **Outils** : style de réponse (`Normal` / `Concis` / `Ultra-court`), générateur `.antigravityignore` et nettoyage du cache temporaire.
- **Launcher Windows (`AutoCompact.exe`)** : moniteur léger en lecture seule (démarrage avec Windows et vérification des mises à jour GitHub). Tous les réglages EcoGravity se font directement dans Antigravity.

## Prérequis

- Windows x64
- Antigravity App
- Node.js (requis pour les hooks et le panneau sidecar)
- .NET Desktop Runtime 8 x64 (et SDK .NET 8 uniquement si tu recompiles le launcher)

## Installation

```powershell
git clone https://github.com/networkchannel/EcoGravity.git
cd EcoGravity
.\install.ps1
```

Recharge ensuite Antigravity. Le script installe le plugin dans `%USERPROFILE%\.gemini\config\plugins\autocompact` sans écraser tes fichiers locaux (`mcp_config.json`, `rules/`, `agents/`), puis lance `AutoCompact.exe --tray`.

## Recompiler le launcher

```powershell
.\install.ps1 -Build
```

## Structure du dépôt

- `plugin.json`, `hooks.json`, `notice.cjs`, `AutoCompact.exe` : manifeste, hooks et binaire du moniteur Windows.
- `scripts/` : hooks Node.js (`compact-guard.mjs`, `eco-read-guard.mjs`, `eco-shell-guard.mjs`).
- `sidecars/panel/` : serveur et interface du panneau **EcoGravity**.
- `launcher/` : code source C# (.NET 8 WinForms) de `AutoCompact.exe`.
- `install.ps1` : script d’installation / mise à jour.

## Désinstallation

1. Quitte `AutoCompact.exe` depuis la barre des tâches.
2. Ferme Antigravity.
3. Supprime `%USERPROFILE%\.gemini\config\plugins\autocompact` (et éventuellement `%LOCALAPPDATA%\AutoCompact-AG` pour effacer les réglages et l’historique).
