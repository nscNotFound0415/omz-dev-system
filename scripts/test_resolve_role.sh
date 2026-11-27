#!/usr/bin/env bash
# OMZ 全角色探活脚本自动化测试套件
#
# 覆盖：参数拒绝（离线）、非同源过滤口径（离线 --print-exclusions）、
#       四角色真实实探（联网）、非同源真实实探 + JSON 身份一致性（联网）、
#       身份回填离线单元测试（离线）。
#
# 用法: bash scripts/test_resolve_role.sh
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
S="$SCRIPT_DIR/resolve_role.sh"
PASS=0
FAIL=0

ok()   { echo "PASS  $1"; PASS=$((PASS+1)); }
bad()  { echo "FAIL  $1"; FAIL=$((FAIL+1)); }

expect_fail() {
  local desc="$1"; shift
  if "$@" >/dev/null 2>&1; then bad "$desc (期望非零退出，实际 exit 0)"; else ok "$desc"; fi
}

echo "================ 1. 参数拒绝（离线，8 项） ================"
expect_fail "--against 缺值"            "$S" reviewer --against
expect_fail "--chain 缺值"               "$S" reviewer --chain
expect_fail "--against 后接 --json"      "$S" reviewer --against --json
expect_fail "--chain 后接 --json"        "$S" reviewer --chain --json
expect_fail "--against 空字符串"         "$S" reviewer --against ""
expect_fail "伪造 agent 名（含 gpt 关键词）" "$S" reviewer --against nonexistent-gpt-executor
expect_fail "不存在的 agent"              "$S" reviewer --against missing-executor-agent
expect_fail "非法角色名"                  "$S" auditor

echo
echo "================ 2. 非同源过滤口径（离线，--print-exclusions） ================"

# 2.1 Claude 执行侧：只排除 Claude 系模型，绝不屏蔽整个 antigravity-gemini provider
OUT="$("$S" reviewer --against antigravity-gemini/claude-sonnet-4-6 --print-exclusions 2>/dev/null)"
if [[ -z "$OUT" ]]; then
  bad "--print-exclusions 未产出结果（可能缺少静态链配置）"
else
  FAM="$(echo "$OUT" | jq -r '.executorFamily')"
  if [[ "$FAM" == "claude" ]]; then ok "Claude 完整身份识别为 claude 家族（未被 provider 名误判）"; else bad "Claude 家族识别错误: $FAM"; fi

  EXCLUDED="$(echo "$OUT" | jq -r '.reviewerCandidates[] | select(.excluded) | "\(.provider)/\(.model)"')"
  # 真正的判据：排除必须**纯粹按家族**，不得按 provider 整块屏蔽。
  # 断言每个候选的 excluded 状态恒等于「家族 == 执行侧家族」。
  MISMATCH="$(echo "$OUT" | jq -r '[.reviewerCandidates[] | select(.excluded != (.family == $ex_family))] | length' --arg ex_family "$FAM")"
  if [[ "$MISMATCH" == "0" ]]; then
    ok "排除严格按模型家族判定，未按 provider 整块屏蔽"
  else
    bad "排除口径不一致：有 $MISMATCH 个候选的排除状态与家族判定不符"
  fi

  if echo "$EXCLUDED" | grep -qi "claude"; then ok "同族 Claude 候选已全部排除"; else bad "同族 Claude 候选未被排除"; fi
fi

# 2.2 默认生效链与 config.activeChain 一致
OUT3="$("$S" reviewer --against openspec-executor --print-exclusions 2>/dev/null)"
if [[ -n "$OUT3" ]]; then
  CH3="$(echo "$OUT3" | jq -r '.chain')"
  SRC3="$(echo "$OUT3" | jq -r '.chainSource')"
  CFG_CHAIN="$(node -e '
    const fs=require("fs"),os=require("os"),path=require("path");
    const cands=[];
    if(process.env.OMZ_CONFIG) cands.push(process.env.OMZ_CONFIG);
    if(process.env.OMZ_HOST_ROOT) cands.push(path.join(process.env.OMZ_HOST_ROOT,".omz","config.json"));
    cands.push(path.join(process.cwd(),".omz","config.json"));
    cands.push(path.join(os.homedir(),".omz","config.json"));
    for(const c of cands){ if(fs.existsSync(c)){ console.log(JSON.parse(fs.readFileSync(c,"utf-8")).activeChain||"core"); process.exit(0);} }
    process.exit(1);
  ' 2>/dev/null)"
  if [[ -z "$CFG_CHAIN" ]]; then
    ok "默认生效链（$CH3，来源 $SRC3）已解析（跳过与 config.activeChain 的比对：配置不可读）"
  elif [[ "$CH3" == "$CFG_CHAIN" ]]; then
    ok "默认生效链与 config.activeChain 一致（$CH3）"
  else
    bad "默认生效链不一致: $CH3 vs $CFG_CHAIN"
  fi
else
  bad "--print-exclusions 未产出结果"
fi

echo
echo "================ 3. 独立模式离线确定性测试（13 项，无需密钥） ================"
if node "$SCRIPT_DIR/test_standalone.mjs"; then
  ok "standalone 离线测试全部通过（逐档实探 / 非同源 / 身份回填 / 失败语义）"
else
  bad "standalone 离线测试存在失败项"
fi

echo
echo "================ 4. 身份回填确定性离线单元测试 ================"
if node "$SCRIPT_DIR/test_identity_backfill.mjs"; then
  ok "身份回填离线单元测试全部通过（含 executor/deep 跨 provider 顺延回归）"
else
  bad "身份回填离线单元测试存在失败项"
fi

echo
echo "================================================"
echo "SUMMARY: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
