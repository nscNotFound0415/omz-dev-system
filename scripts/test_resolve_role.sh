#!/usr/bin/env bash
# Offline-capable test suite for resolve_role.{sh,mjs} and legacy script safety.
#
# Usage: bash scripts/test_resolve_role.sh [--offline]
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
S="$SCRIPT_DIR/resolve_role.sh"
OFFLINE=false
PASS=0
FAIL=0

for arg in "$@"; do
  case "$arg" in
    --offline) OFFLINE=true ;;
    *)
      echo "Error: Unknown argument '$arg'" >&2
      exit 2 ;;
  esac
done

if [[ "$OFFLINE" == "true" ]]; then
  export OMZ_OFFLINE="1"
fi

ok()   { echo "PASS  $1"; PASS=$((PASS+1)); }
bad()  { echo "FAIL  $1"; FAIL=$((FAIL+1)); }

expect_exit() {
  local expected="$1"; shift
  local desc="$1"; shift
  local rc=0
  "$@" >/dev/null 2>&1 || rc=$?
  if [[ "$rc" -eq "$expected" ]]; then
    ok "$desc (exit $rc)"
  else
    bad "$desc (expected exit $expected, got $rc)"
  fi
}

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

mkdir -p "$TMP_DIR/.omz" "$TMP_DIR/.zcode/agents"

cat > "$TMP_DIR/.omz/config.json" <<'EOF'
{
  "schemaVersion": 2,
  "activeChain": "test-offline",
  "chains": {
    "test-offline": {
      "label": "Offline Fixture Chain",
      "models": {
        "planner": {
          "primary": { "provider": "prov-a", "model": "gpt-plan", "pool": "pool-a" },
          "fallbacks": []
        },
        "executor_pool": [
          { "provider": "antigravity-gemini", "model": "claude-sonnet-4-6", "pool": "pool-b" }
        ],
        "deep_pool": [
          { "provider": "prov-c", "model": "deepseek-deep", "pool": "pool-c" }
        ],
        "reviewer": {
          "primary": { "provider": "antigravity-gemini", "model": "claude-sonnet-4-6", "pool": "pool-b" },
          "fallbacks": [
            { "provider": "antigravity-gemini", "model": "gemini-3-pro", "pool": "pool-d" }
          ]
        }
      }
    }
  }
}
EOF

cat > "$TMP_DIR/.zcode/agents/openspec-executor.md" <<'EOF'
---
name: openspec-executor
model: antigravity-gemini/claude-sonnet-4-6
tools: [Read, Write, Edit]
---
Executor
EOF

cat > "$TMP_DIR/.zcode/agents/omz-reviewer-gemini.md" <<'EOF'
---
name: omz-reviewer-gemini
model: antigravity-gemini/gemini-3-pro
tools: [Read]
---
Reviewer
EOF

export HOME="$TMP_DIR"
export OMZ_CONFIG="$TMP_DIR/.omz/config.json"
export OMZ_HOST_ROOT="$TMP_DIR"

echo "================ 1. Argument & Boundary Rejections (Exit 2) ================"
expect_exit 2 "--against missing value"             "$S" reviewer --against --json
expect_exit 2 "--chain missing value"               "$S" reviewer --chain --json
expect_exit 2 "--against followed by --json"        "$S" reviewer --against --json
expect_exit 2 "--chain followed by --json"          "$S" reviewer --chain --json
expect_exit 2 "--against empty string"              "$S" reviewer --against "" --json
expect_exit 2 "forged executor name"                "$S" reviewer --against nonexistent-gpt-executor --json
expect_exit 2 "unknown executor agent"              "$S" reviewer --against missing-executor-agent --json
expect_exit 2 "invalid role auditor"                "$S" auditor --json
expect_exit 2 "bare-name mode rejected"             "$S" planner
expect_exit 2 "forged --context rejected"           "$S" reviewer --json --context "{}"
expect_exit 2 "forged --confirm-host-context"       "$S" reviewer --json --confirm-host-context

echo
echo "================ 2. Offline Non-Same-Family Exclusions (--print-exclusions) ================"

OUT="$("$S" reviewer --against antigravity-gemini/claude-sonnet-4-6 --print-exclusions 2>/dev/null)"
if [[ -z "$OUT" ]]; then
  bad "--print-exclusions produced empty output"
else
  FAM="$(node -e 'console.log(JSON.parse(process.argv[1]).executorFamily || "")' "$OUT")"
  if [[ "$FAM" == "claude" ]]; then
    ok "Claude identity classified as claude (not misread from provider name)"
  else
    bad "Claude family classification failed: $FAM"
  fi

  MISMATCH="$(node -e '
    const d = JSON.parse(process.argv[1]);
    const bad = d.reviewerCandidates.filter(c => c.excluded !== (c.family === d.executorFamily));
    console.log(bad.length);
  ' "$OUT")"
  if [[ "$MISMATCH" == "0" ]]; then
    ok "exclusions strictly match family without blocking entire provider"
  else
    bad "family exclusion mismatch count: $MISMATCH"
  fi

  HAS_CLAUDE_EXCLUDED="$(node -e '
    const d = JSON.parse(process.argv[1]);
    console.log(d.excludedModelPrefixes.some(p => p.includes("claude")) ? "yes" : "no");
  ' "$OUT")"
  if [[ "$HAS_CLAUDE_EXCLUDED" == "yes" ]]; then
    ok "same-family Claude candidate excluded"
  else
    bad "same-family Claude candidate not excluded"
  fi
fi

OUT3="$("$S" reviewer --against openspec-executor --print-exclusions 2>/dev/null)"
if [[ -n "$OUT3" ]]; then
  CH3="$(node -e 'console.log(JSON.parse(process.argv[1]).chain || "")' "$OUT3")"
  if [[ "$CH3" == "test-offline" ]]; then
    ok "active chain matches config.activeChain ($CH3)"
  else
    bad "active chain mismatch: $CH3"
  fi
else
  bad "--print-exclusions with openspec-executor produced empty output"
fi

echo
echo "================ 3. Legacy Safe Defaults (install.sh & verify_benchmarks.sh) ================"
NO_DIR="$TMP_DIR/should-not-exist-skills"
if ZCODE_SKILLS_DIR="$NO_DIR" bash "$SCRIPT_DIR/install.sh" >/dev/null 2>&1 && [[ ! -e "$NO_DIR" ]]; then
  ok "install.sh defaults to dry-run with zero mkdir"
else
  bad "install.sh default dry-run created directory or failed"
fi

if bash "$SCRIPT_DIR/verify_benchmarks.sh" >/dev/null 2>&1; then
  ok "verify_benchmarks.sh succeeds offline by default"
else
  bad "verify_benchmarks.sh failed in default offline mode"
fi

echo
echo "================ 4. Standalone Deterministic Tests ================"
if node "$SCRIPT_DIR/test_standalone.mjs"; then
  ok "test_standalone.mjs passed"
else
  bad "test_standalone.mjs failed"
fi

echo
echo "================ 5. Identity Backfill Unit Tests ================"
if node "$SCRIPT_DIR/test_identity_backfill.mjs"; then
  ok "test_identity_backfill.mjs passed"
else
  bad "test_identity_backfill.mjs failed"
fi

echo
echo "================================================"
echo "SUMMARY: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
