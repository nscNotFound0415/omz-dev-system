#!/usr/bin/env bash
# OMZ 全角色动态探活与解析入口（统一包装）
# 用法: scripts/resolve_role.sh <planner|executor|deep|reviewer> [--json] [--against <executor>] [--chain <chain>] [--print-exclusions]
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$SCRIPT_DIR/resolve_role.mjs" "$@"
