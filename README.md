# EcoGravity

Suite modulaire d’économie de quota pour **Antigravity** (Windows x64).

## Contenu

- **AutoCompact** : compresse automatiquement la conversation avant le plafond de contexte, sans interrompre la tâche en cours, avec bannière discrète dans le fil.
- **Persistent Mode** : watchdog anti-freeze et anti-boucle (détection des tâches terminal bloquées sans écriture de log, injection automatique de `NotificationTimeoutSeconds` et drapeaux non interactifs, coupure des boucles d'appels identiques/ping-pong et reprise automatique après interruption).
- **Auto-Verify** : vérifie la syntaxe des fichiers modifiés (`.json`, `.js`/`.mjs`/`.cjs`, `.py`, `.ps1`, `.html`) sans exécuter le code ; 0 jeton si valide, retour immédiat si erreur.
- **Smart Context** : injecte au démarrage de session un brief compact (stack, arborescence, branche Git, leçons mémoire) plafonné à ~400 jetons.
- **Project Memory** : mémorise passivement en local les corrections de commandes par projet (filtrage strict anti-secrets) pour éviter de répéter les mêmes erreurs.
- **Packs d’add-ons en 1 clic** (depuis l’onglet **Add-ons**) :
  - **Essentiel** : AutoCompact, RTK, Eco Read Guard, Ripgrep + fd, style Concis.
  - **Développeur** : tout Essentiel + Context Mode MCP, jCodeMunch MCP, sous-agents Flash.
  - **Complet** : tout Développeur + Repomix MCP, Serena MCP (dashboard navigateur désactivé par défaut).
- **Outils** : style de réponse (`Normal` / `Concis` / `Ultra-court`), générateur `.antigravityignore` et nettoyage du cache temporaire.
- **Launcher Windows (`AutoCompact.exe`)** : moniteur léger en lecture seule (démarrage avec Windows et vérification des mises à jour GitHub, compatible dépôt privé via `gh`). Tous les réglages EcoGravity se font directement dans Antigravity.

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

## Recompiler ou mettre à jour

```powershell
# Récupérer la dernière version GitHub et réinstaller sans écraser mcp_config.json / rules/ / agents/
.\install.ps1 -Update

# Recompiler le launcher Windows
.\install.ps1 -Build
```

## CI/CD

Chaque push de tag `v*` déclenche `.github/workflows/release.yml` (runner `windows-latest`, .NET 8) qui vérifie la syntaxe JS, compile `AutoCompact.exe` et publie la release GitHub automatiquement.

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
