#!/usr/bin/env bash
# 安装引导：建立 ~/.zcode/skills/ 软链与兼容别名
#
# 用法:
#   bash scripts/install.sh              # 安装
#   bash scripts/install.sh --uninstall  # 卸载（只删软链，不动真身）
#   bash scripts/install.sh --dry-run    # 只打印将要做的动作
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SKILLS_DIR="${ZCODE_SKILLS_DIR:-$HOME/.zcode/skills}"
MAIN_NAME="omz-dev-system"
ALIASES=("omz-planner" "omz-team" "omz-dev" "planner")

DRY_RUN=false
UNINSTALL=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --uninstall) UNINSTALL=true ;;
    -h|--help)
      sed -n '2,9p' "$0"
      exit 0 ;;
    *)
      echo "Error: Unknown argument '$arg'" >&2
      exit 1 ;;
  esac
done

run() {
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[dry-run] $*"
  else
    "$@"
  fi
}

if [[ "$UNINSTALL" == "true" ]]; then
  for name in "$MAIN_NAME" "${ALIASES[@]}"; do
    target="$SKILLS_DIR/$name"
    if [[ -L "$target" ]]; then
      run rm -f "$target"
      echo "[removed] $target"
    elif [[ -e "$target" ]]; then
      echo "[skip] $target 存在且不是软链，未触碰"
    fi
  done
  exit 0
fi

mkdir -p "$SKILLS_DIR"

# 主技能
if [[ -e "$SKILLS_DIR/$MAIN_NAME" && ! -L "$SKILLS_DIR/$MAIN_NAME" ]]; then
  echo "Error: $SKILLS_DIR/$MAIN_NAME 已存在且不是软链，未覆盖。请手动处理。" >&2
  exit 1
fi
run ln -sfn "$SKILL_ROOT" "$SKILLS_DIR/$MAIN_NAME"
echo "[linked] $SKILLS_DIR/$MAIN_NAME -> $SKILL_ROOT"

# 兼容别名
for name in "${ALIASES[@]}"; do
  target="$SKILLS_DIR/$name"
  if [[ -e "$target" && ! -L "$target" ]]; then
    echo "[skip] $target 存在且不是软链，未覆盖"
    continue
  fi
  run ln -sfn "$SKILLS_DIR/$MAIN_NAME" "$target"
  echo "[alias ] $target -> $MAIN_NAME"
done

echo
echo "安装完成。快速验证："
echo "  bash $SKILL_ROOT/scripts/test_resolve_role.sh"
echo
echo "若要探活，请先准备静态链配置："
echo "  export OMZ_CONFIG=/path/to/.omz/config.json"
echo "  $SKILLS_DIR/$MAIN_NAME/scripts/resolve_role.sh planner"
