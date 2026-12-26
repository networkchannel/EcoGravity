#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="all"
EXTRA=()

while [ $# -gt 0 ]; do
  case "$1" in
    --target)
      TARGET="${2:-all}"
      shift 2
      ;;
    --uninstall|--no-statusline)
      EXTRA+=("$1")
      shift
      ;;
    *)
      shift
      ;;
  esac
done

case "$TARGET" in
  claude)
    bash "$REPO_ROOT/adapters/claude-code/install.sh" "${EXTRA[@]}"
    ;;
  codex)
    bash "$REPO_ROOT/adapters/codex/install.sh" "${EXTRA[@]}"
    ;;
  all)
    bash "$REPO_ROOT/adapters/claude-code/install.sh" "${EXTRA[@]}"
    bash "$REPO_ROOT/adapters/codex/install.sh" "${EXTRA[@]}"
    ;;
  *)
    echo "Cible invalide : $TARGET (attendu : claude | codex | all)" >&2
    exit 1
    ;;
esac
