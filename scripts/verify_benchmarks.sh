#!/usr/bin/env bash
# 基准与选型真值复核脚本
#
# 分两类输出：
#   [LOCAL-VERIFIED]     本机可核验的事实（静态链配置 + 实时探活），带路径与命令
#   [EXTERNAL-UNVERIFIED] 外部公开榜单数值，本机无法自证，只做链接可达性检查
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "=================================================================="
echo " [LOCAL-VERIFIED] 本机可核验的选型真值"
echo "=================================================================="

echo "[1] 静态链配置"
node -e '
const { locateConfig, loadConfig, activeChainName, activeChainSource, chainModels, roleTiers, listChains } =
  await import(process.argv[1]);
const { configPath } = locateConfig();
let config;
try { config = loadConfig(configPath); }
catch (e) { console.log("    未找到或无法读取静态链配置（" + configPath + "）"); console.log("    设置 $OMZ_CONFIG 或 $OMZ_HOST_ROOT 后重跑。"); process.exit(0); }
console.log("    配置路径:", configPath);
console.log("    可用套链:", listChains(config).map(c => c.name).join(" | "));
const chain = activeChainName(config);
const models = chainModels(config, chain);
console.log("    生效套链:", chain, "(来源:", activeChainSource(config) + ")");
for (const role of ["planner", "executor", "deep", "reviewer"]) {
  const tiers = roleTiers(models, role);
  if (!tiers.length) { console.log("    " + role.padEnd(9) + " (无档位)"); continue; }
  const p = tiers[0];
  console.log("    " + role.padEnd(9) + " #0 = " + p.provider + "/" + p.model + "  pool=" + (p.pool||"-") + "  thought=" + (p.thoughtLevel||"-"));
}
const pools = ["planner","executor","deep","reviewer"].map(r => roleTiers(models, r)[0]?.pool).filter(Boolean);
const distinct = new Set(pools).size;
console.log("    四角色首选池:", pools.join(" | "));
console.log("    四池互异:", distinct === 4 ? "YES" : "NO (" + (distinct) + " 个不同池 —— 若为用户特批，必须在文档与配置的 poolException 中同时披露)");
' "$SCRIPT_DIR/lib/host.mjs" 2>/dev/null || echo "    (静态链读取失败)"

echo
echo "[2] 四角色实时探活（实发请求验证）"
for role in planner executor deep reviewer; do
  if AGENT="$("$SCRIPT_DIR/resolve_role.sh" "$role" 2>/dev/null)"; then
    echo "    $role -> $AGENT  (探活通过)"
  else
    echo "    $role -> 无可用档位（该角色全部档位在冷却 / 额度耗尽 / 探活失败）"
  fi
done

echo
echo "=================================================================="
echo " [EXTERNAL-UNVERIFIED] 外部公开榜单数值（本机无法自证，仅做链接可达性检查）"
echo "=================================================================="
echo "  下列数值为静态链设计时采样的外部基准快照，本机没有可复算的测量环境。"
echo "  每次调整静态链前，必须人工打开对应榜单核对当前数值；未核对前不得当作已核实依据。"
echo
for entry in \
  "Artificial Analysis (AA)|https://artificialanalysis.ai/|AA Index（综合推理与性价比指数）" \
  "LMSYS Chatbot Arena|https://lmarena.ai/|Arena Elo（人类盲测偏好；命令行 curl 会触发人机防护，需浏览器访问）" \
  "Terminal-Bench (T-Bench)|https://www.tbench.ai/|终端任务解决率" \
  "SWE-bench|https://www.swebench.com/|真实开源缺陷修复率" \
  "OpenSpec (规范工具)|https://github.com/fission-ai/openspec/|规范驱动开发工具链版本"
do
  IFS='|' read -r name url metric <<< "$entry"
  code="$(curl -s -o /dev/null -w '%{http_code}' -L -m 8 -A 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' "$url" 2>/dev/null || echo ERR)"
  printf "    %-28s HTTP %-4s  %s\n" "$name" "$code" "$metric"
  printf "      %s\n" "$url"
done

echo
echo "    计费倍率声明（如 'A 消耗为 B 的 N 倍'）："
echo "      多数 provider 的本地配置无倍率字段 → 标记为 UNVERIFIED-EXTERNAL，"
echo "      需在对应订阅平台的计费页面人工核对后再引用。"
echo
echo "=================================================================="
