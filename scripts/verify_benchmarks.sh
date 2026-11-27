#!/usr/bin/env bash
# Benchmark and local routing truth verification helper.
#
# Modes:
#   Default (offline): checks local configuration and local files only; zero network requests.
#   --allow-network:   explicitly authorizes external curl reachability checks
#                      (results NEVER feed static ranking or CI).
#
# Usage:
#   bash scripts/verify_benchmarks.sh [--allow-network] [--help]
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ALLOW_NETWORK=false

for arg in "$@"; do
  case "$arg" in
    --allow-network) ALLOW_NETWORK=true ;;
    -h|--help)
      sed -n '2,11p' "$0"
      exit 0 ;;
    *)
      echo "Error: Unknown argument '$arg'" >&2
      exit 2 ;;
  esac
done

if [[ "${OMZ_OFFLINE:-0}" == "1" ]]; then
  ALLOW_NETWORK=false
fi

echo "=================================================================="
echo " [LOCAL-VERIFIED] Local Routing & Configuration Check (Offline)"
echo "=================================================================="

echo "[1] Static chain configuration"
node -e '
const fs = require("fs");
const { locateConfig, loadConfig, activeChainName, activeChainSource, chainModels, roleTiers, listChains } =
  await import(process.argv[1]);
const { configPath } = locateConfig();
if (!fs.existsSync(configPath)) {
  console.log("    No legacy static chain config found (" + configPath + ")");
  console.log("    Use scripts/local_routing.mjs discover/generate for zero-chain onboarding,");
  console.log("    or set $OMZ_CONFIG / $OMZ_HOST_ROOT.");
  process.exit(0);
}
let config;
try { config = loadConfig(configPath); }
catch (e) { console.log("    Unable to parse config (" + configPath + ")"); process.exit(0); }
console.log("    Config path:", configPath);
console.log("    Chains:", listChains(config).map(c => c.name).join(" | "));
const chain = activeChainName(config);
const models = chainModels(config, chain);
console.log("    Active chain:", chain, "(source:", activeChainSource(config) + ")");
for (const role of ["planner", "executor", "deep", "reviewer"]) {
  const tiers = roleTiers(models, role);
  if (!tiers.length) { console.log("    " + role.padEnd(9) + " (no tiers)"); continue; }
  const p = tiers[0];
  console.log("    " + role.padEnd(9) + " #0 = " + p.provider + "/" + p.model + "  pool=" + (p.pool||"-") + "  thought=" + (p.thoughtLevel||"-"));
}
const pools = ["planner","executor","deep","reviewer"].map(r => roleTiers(models, r)[0]?.pool).filter(Boolean);
const distinct = new Set(pools).size;
console.log("    Primary pools:", pools.join(" | "));
console.log("    4 distinct pools:", distinct === 4 ? "YES" : "NO (" + distinct + " distinct pools)");
' "$SCRIPT_DIR/lib/host.mjs" 2>/dev/null || echo "    (Static chain check skipped)"

echo
echo "[2] Local script inventory & Path P CLI status (offline)"
for f in \
  "$SCRIPT_DIR/local_routing.mjs" \
  "$SCRIPT_DIR/lib/routing_contract.mjs" \
  "$SCRIPT_DIR/lib/discovery.mjs" \
  "$SCRIPT_DIR/lib/static_ranking.mjs" \
  "$SCRIPT_DIR/lib/host_router.mjs" \
  "$SCRIPT_DIR/lib/reviewer_guard.mjs"
do
  if [[ -f "$f" ]]; then
    echo "    OK: $(basename "$f")"
  else
    echo "    MISSING: $f"
  fi
done

echo
echo "=================================================================="
echo " [EXTERNAL-UNVERIFIED] External Benchmarks"
echo "=================================================================="
echo "  External benchmark snapshots never feed static ranking or CI."

BENCHMARKS=(
  "Artificial Analysis (AA)|https://artificialanalysis.ai/|AA Index"
  "LMSYS Chatbot Arena|https://lmarena.ai/|Arena Elo"
  "Terminal-Bench (T-Bench)|https://www.tbench.ai/|Terminal task solve rate"
  "SWE-bench|https://www.swebench.com/|Real OSS bug-fix rate"
  "OpenSpec|https://github.com/fission-ai/openspec/|Spec-driven tooling"
)

if [[ "$ALLOW_NETWORK" != "true" ]]; then
  echo "  [OFFLINE] Network checks disabled by default (pass --allow-network to enable curl)."
  for entry in "${BENCHMARKS[@]}"; do
    IFS='|' read -r name url metric <<< "$entry"
    printf "    %-28s SKIP (offline)  %s\n" "$name" "$metric"
    printf "      %s\n" "$url"
  done
else
  for entry in "${BENCHMARKS[@]}"; do
    IFS='|' read -r name url metric <<< "$entry"
    code="$(curl -s -o /dev/null -w '%{http_code}' -L -m 8 -A 'Mozilla/5.0' "$url" 2>/dev/null || echo ERR)"
    printf "    %-28s HTTP %-4s  %s\n" "$name" "$code" "$metric"
    printf "      %s\n" "$url"
  done
fi

echo "=================================================================="
