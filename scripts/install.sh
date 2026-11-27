#!/usr/bin/env bash
# Install helper: creates ~/.zcode/skills/ symlinks and aliases.
#
# Usage:
#   bash scripts/install.sh              # Default: side-effect-free dry-run (zero mkdir, zero writes)
#   bash scripts/install.sh --dry-run    # Explicit dry-run preview (zero mkdir, zero writes)
#   bash scripts/install.sh --apply      # Apply installation (creates directories and symlinks)
#   bash scripts/install.sh --uninstall  # Uninstall symlinks only (leaves repository untouched)
#   bash scripts/install.sh --help       # Show usage
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SKILLS_DIR="${ZCODE_SKILLS_DIR:-$HOME/.zcode/skills}"
MAIN_NAME="omz-dev-system"
ALIASES=("omz-planner" "omz-team" "omz-dev" "planner")

DRY_RUN=true
DRY_RUN_EXPLICIT=false
APPLY=false
UNINSTALL=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true; DRY_RUN_EXPLICIT=true ;;
    --apply) APPLY=true; DRY_RUN=false ;;
    --uninstall) UNINSTALL=true ;;
    -h|--help)
      sed -n '2,9p' "$0"
      exit 0 ;;
    *)
      echo "Error: Unknown argument '$arg'" >&2
      exit 2 ;;
  esac
done

if [[ "$APPLY" == "true" && "$DRY_RUN_EXPLICIT" == "true" ]]; then
  echo "Error: Cannot combine --apply and --dry-run" >&2
  exit 2
fi

run() {
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[dry-run] $*"
  else
    "$@"
  fi
}

if [[ "$UNINSTALL" == "true" ]]; then
  UNINSTALL_DRY="$DRY_RUN_EXPLICIT"
  for name in "$MAIN_NAME" "${ALIASES[@]}"; do
    target="$SKILLS_DIR/$name"
    if [[ -L "$target" ]]; then
      if [[ "$UNINSTALL_DRY" == "true" ]]; then
        echo "[dry-run] rm -f $target"
      else
        rm -f "$target"
        echo "[removed] $target"
      fi
    elif [[ -e "$target" ]]; then
      echo "[skip] $target exists and is not a symlink; untouched"
    fi
  done
  exit 0
fi

run mkdir -p "$SKILLS_DIR"

if [[ -e "$SKILLS_DIR/$MAIN_NAME" && ! -L "$SKILLS_DIR/$MAIN_NAME" ]]; then
  echo "Error: $SKILLS_DIR/$MAIN_NAME exists and is not a symlink; refusing to overwrite." >&2
  exit 1
fi
run ln -sfn "$SKILL_ROOT" "$SKILLS_DIR/$MAIN_NAME"
echo "[linked] $SKILLS_DIR/$MAIN_NAME -> $SKILL_ROOT"

for name in "${ALIASES[@]}"; do
  target="$SKILLS_DIR/$name"
  if [[ -e "$target" && ! -L "$target" ]]; then
    echo "[skip] $target exists and is not a symlink; untouched"
    continue
  fi
  run ln -sfn "$SKILLS_DIR/$MAIN_NAME" "$target"
  echo "[alias ] $target -> $MAIN_NAME"
done

echo
if [[ "$DRY_RUN" == "true" ]]; then
  echo "Dry-run complete (zero directories or symlinks created). Pass --apply to write."
else
  echo "Install complete."
fi
echo "Quick verify (offline):"
echo "  bash $SKILL_ROOT/scripts/test_resolve_role.sh --offline"
echo "  node $SKILL_ROOT/scripts/local_routing.mjs discover --adapter zcode --root ~/.zcode"
