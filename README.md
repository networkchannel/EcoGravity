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

## Multi-plateformes (Antigravity · Claude Code · OpenAI Codex)

EcoGravity s’adapte nativement à **Claude Code (`2.1.x`)** et **OpenAI Codex (`0.159.x`)** en **retirant** ce qui est déjà natif sur chaque plateforme et en ajoutant leurs équivalents officiels.

| Fonction | Antigravity | Claude Code | OpenAI Codex |
| :--- | :--- | :--- | :--- |
| Auto-compact / seuil | `AutoCompact.exe` + `compact-guard` | **Retiré** (natif + `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=78`) | **Retiré** (natif serveur + `/compact`) |
| Mémoire utilisateur | `eco-user-memory.mjs` + Memory MCP | **Retiré** (natif `MEMORY.md` + `CLAUDE.md`) | **Retiré** (natif `memories = true` + `AGENTS.md`) |
| Read-Once Deduplication | `eco-read-guard.mjs` (mtime, compaction-aware, override 2e essai) | `eco-read-guard.mjs` (idem, invalidé sur Edit & `PreCompact`) | `eco-shell-guard.mjs` (lectures shell répétées, override 2e essai) |
| Smart Outline & bornage | Passe ≤ 220 l., borne 180 l. + Outline 1-shot | Passe ≤ 220 l., borne 180 l. + Outline inline | Outline dans `stderr` sur lecture brute > 35 Ko |
| Distillateur de logs | `eco-distill.mjs` + RTK (100 % erreurs préservées) | `eco-distill.mjs` + RTK (fallback runners tests/builds) | `tool_output_token_limit` natif (`8000`/`12000`) + RTK |
| Prompt Cache & tuning natif | Delta-only `eco-cosmic-router.mjs` | Hook `Stop` Cache TTL live (`statusLine`) + 5 `env` natives (`ENABLE_TOOL_SEARCH=auto:5`…) | `shell_snapshot=true`, `model_verbosity`, `model_reasoning_summary=concise` |
| Routage adaptatif (delta) | `eco-cosmic-router.mjs` (5 niveaux + Auto) | `eco-router.mjs` (silence sur `low`/`medium`/inchangé) | `eco-router.mjs` (profil tour 1 uniquement, anti-cache-miss) |
| Anti-boucle & Auto-Verify | `eco-persistent-guard` + `eco-auto-verify` | `eco-loop-guard` + `eco-auto-verify` | `eco-loop-guard` + `eco-auto-verify` (`Stop`) |
| Recovery post-compaction | `compact-guard` + Sidecar `/fresh` | `PreCompact` + `SessionStart(compact)` + `/eco-fresh` | `PreCompact` + `SessionStart(compact)` + `/eco-fresh` |
| Audit & Auto-Ignore | Panneau Sidecar + `.antigravityignore` | `eco-audit.mjs` + `/eco-audit` (`--write-ignore`) | `eco-audit.mjs` + `/eco-audit` (`--write-ignore`) |

### Installation Claude Code & Codex

```powershell
# Windows (depuis le dépôt EcoGravity)
.\install.ps1 -Target claude
.\install.ps1 -Target codex
.\install.ps1 -Target all
# Désinstallation : ajouter -Uninstall
```

```bash
# macOS / Linux
bash install.sh --target claude
bash install.sh --target codex
bash install.sh --target all
# Désinstallation : ajouter --uninstall
```

> **Note Codex** : après installation, ouvre une session Codex et exécute `/hooks` pour approuver les nouveaux hooks EcoGravity.

## Nouveautés v3.0.0 — Économie de quota maximale sans perte de raisonnement

- **Read-Once File Deduplication (Antigravity, Claude Code, Codex)** : évite les re-lectures redondantes d’un fichier inchangé déjà en contexte (`mtime` + taille + plage), avec **invalidation automatique** dès édition ou compaction, TTL 20 min, et **override instantané au 2e essai** pour ne jamais bloquer le raisonnement.
- **Smart Outline-on-Clamp (0 jeton)** : seuil relevé (laisse passer jusqu’à 220 lignes / 20 Ko en une passe, borne à 180 l. au-delà) accompagné d’une carte des symboles (`L<num> fonction/classe`) pour sauter directement au bon endroit en un seul appel.
- **Smart Test & Build Log Distiller (`eco-distill.mjs`)** : supprime ANSI, barres de progression et lignes `PASS` répétitives tout en **préservant 100 % des erreurs, stack traces (±contexte), résumé final et code de sortie exact**, avec archivage complet sur disque.
- **Protection Prompt Cache & tuning natif** :
  - **Claude Code** : hook `Stop` `eco-cache-tracker.mjs` + compte à rebours TTL & taux de cache-hit % live dans `statusLine` (`refreshInterval: 5`) + configuration non destructive des 5 variables natives (`ENABLE_TOOL_SEARCH=auto:5`, `BASH_MAX_OUTPUT_LENGTH=20000`, `MAX_MCP_OUTPUT_TOKENS=15000`, `CLAUDE_CODE_SUBAGENT_MODEL=haiku`, `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=78`).
  - **OpenAI Codex** : `shell_snapshot = true`, `model_verbosity` (`low`/`medium`), `model_reasoning_summary = "concise"`, `tool_output_token_limit` (`8000`/`12000`) et routeur anti-cache-miss (ne propose plus de changer de profil mid-session).
  - **Antigravity** : routeur Cosmic Optimizer passé en **delta-only** (plus de réinjection répétitive de l’identité/directive quand le niveau ne change pas) + stats `deduped`/`distilled` dans le panneau Sidecar.
- **Recovery post-compaction & Audit CLI (`/eco-audit`)** : réinjection ciblée après compaction (`SessionStart(compact)`) et commande `eco-audit.mjs` avec génération `--write-ignore`.

## Nouveautés v2.7.0 — Mémoire simplifiée & Contexte Frais

- **Mémoire simplifiée façon ChatGPT (`scripts/eco-user-memory.mjs`)** : liste unique **Mémoires enregistrées** (migration auto `goals`/`facts`), **Résumé grandissant** éditable et auto-alimenté en fin de tour (`Stop`) pour reprendre vite un projet depuis une autre discussion, et **Memory MCP** replié sous *Avancé*.
- **Module facultatif Contexte Frais (`sidecars/panel/context-fresh.mjs`, `sidecars/panel/fresh.html`)** : bouton toolbar `/fresh` activable/désactivable avec jauge couleur automatique (4 paliers : vert `< 40 %`, jaune `40–59 %`, orange `60–79 %`, rouge `≥ 80 %`), aperçu du résumé sans secrets et création en 1 clic d’une nouvelle discussion pré-remplie.

## Nouveautés v2.6.0 — Mémoire Perso & Memory MCP

- **Mémoire Perso** (`scripts/eco-user-memory.mjs`, onglet **`Mémoire`**) : retient ton prénom, ton ton naturel (`Naturel`, `Pote`, `Pro détendu` ou `Perso`, fini le ton trop corporate), tes objectifs et tes souvenirs clés, avec auto-apprentissage passif sécurisé (anti-secrets).
- **Memory MCP** (`modelcontextprotocol/servers`, `@modelcontextprotocol/server-memory`, 93k ★) : graphe de connaissances local JSONL (`%LOCALAPPDATA%\AutoCompact-AG\memory-graph.jsonl`), 0 clé API, 100 % privé, installable en 1 clic depuis l'onglet **`Mémoire`** ou **Add-ons**.

## Nouveautés v2.5.4 — Routage Cosmic Optimizer sans biais de longueur

- Refonte de `classifyCosmicLevel` (`scripts/eco-cosmic-router.mjs`) : zéro bonus pour la longueur brute ou le nombre de puces, séparation consigne / texte collé (blocs de code et citations ignorés), détection des tâches simples (`traduis`, `résume`, `corrige les fautes`, `trie`, etc.) forcées en `low`, et niveaux `high` / `xhigh` / `ultra` réservés à la complexité technique réelle.

## Nouveautés v2.5.3 — Renommage en Cosmic Optimizer

- Renommage complet de **Cosmic 1.0.0** en **Cosmic Optimizer** dans le panneau Sidecar, la barre d’outils, le Launcher Windows, le Tray, l’agent, le skill `/cosmic`, le routeur et la règle d’identité.

## Nouveautés v2.5.2 — UI Cosmic Optimizer épurée

- Refonte visuelle de la carte **Cosmic Optimizer**, de la barre latérale (`index.html`), du sélecteur toolbar (`cosmic.html`) et du logo astral (`assets/cosmic-logo.svg`) : palette alignée sur EcoGravity, switches réparés, zéro texte de remplissage, options repliées sous `⚙`.

## Nouveautés v2.5.1 — Sélecteurs UI Cosmic Optimizer

- **Bouton `Cosmic Optimizer` dans la barre d’outils Antigravity** : vue dédiée `/cosmic` (`sidecars/panel/cosmic.html`) avec icône astrale et 6 gros boutons cliquables (`Auto`, `Low`, `Medium`, `High`, `XHigh`, `Ultra`).
- **Sélecteur rapide `Cosmic Optimizer ▾` permanent** dans la barre latérale du panneau EcoGravity (accessible depuis tous les onglets) avec menu popover à chaud.
- **Launcher Windows (`AutoCompact.exe`)** : carte-bouton `Cosmic Optimizer` sur le Tableau de bord + sous-menu clic-droit dans l’icône Tray pour changer de niveau en 1 clic.

## Nouveautés v2.5.0 — Cosmic Optimizer

- **Cosmic Optimizer** (basé sur les modèles Gemini et optimisé par EcoGravity) :
  - **Icône astrale sur mesure** ([`assets/cosmic-logo.svg`](assets/cosmic-logo.svg)) intégrée dans le manifeste du plugin, la carte héro du panneau Sidecar et le Launcher Windows (`AutoCompact.exe`).
  - **5 niveaux de réflexion + mode `Auto`** (0 jeton, < 2 ms) pilotés à chaud sans redémarrer Antigravity :

| Niveau | Profil | Planificateur | Exécuteur |
| :--- | :--- | :--- | :--- |
| **`auto`** | Adaptatif | Choix automatique à chaque tour | Selon la complexité |
| **`low`** | Éclair | `Gemini Hydrogen (Low)` | `flash_lite` |
| **`medium`** | Équilibré | `Gemini Helium (Medium)` | `flash` |
| **`high`** | Précision | `Gemini Neon (High)` | `Gemini Helium (Medium)` |
| **`xhigh`** | Approfondi | `Gemini Neon (XHigh) / Carbon (High)` | `Gemini Helium (High)` |
| **`ultra`** | Cosmic Ultra | `Orchestrator (Carbon) / Carbon (High)` | `Gemini Helium (High)` |

  - **Agent officiel** `agents/cosmic.md` + commande **`/cosmic`** (`skills/cosmic/SKILL.md`) + surcharge ponctuelle `[cosmic:low|medium|high|xhigh|ultra]`.
  - **Identité custom** synchronisée à chaud (`rules/ecogravity-cosmic.md`) et badge discret en chat (`✦ Cosmic Optimizer · Auto → High`).
  - **Note transparente** : le sélecteur de modèles natif d’Antigravity ne pouvant pas être modifié par un plugin officiel, Cosmic fonctionne proprement par-dessus **Orchestrator** (ou l’agent **Cosmic**) via le hook `eco-cosmic-router.mjs`.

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
