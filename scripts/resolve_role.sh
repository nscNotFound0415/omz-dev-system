#!/usr/bin/env bash
# Legacy role resolution wrapper (forwards directly to resolve_role.mjs).
# Usage: scripts/resolve_role.sh <planner|executor|deep|reviewer> (--json | --print-exclusions) [--against <executor>] [--chain <chain>]
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$SCRIPT_DIR/resolve_role.mjs" "$@"
