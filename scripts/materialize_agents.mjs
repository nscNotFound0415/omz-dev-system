#!/usr/bin/env node
/**
 * 派生档位 agent 物化器
 * ---------------------------------------------------------------
 * 静态链的每一档都对应一个**可 spawn 的 agent**。当宿主的 agent 目录里还没有
 * 对应派生件时，解析器只能给出规范化的派生名（如 `reviewer-codex-plus-gpt-6-2-sol`），
 * 但那个文件并不存在 —— 派发会失败。
 *
 * 本脚本按静态链的实际档位生成这些派生件，写入 `~/.zcode/agents/`。
 *
 * 用法:
 *   node materialize_agents.mjs                 # 按当前生效链物化全部四角色档位
 *   node materialize_agents.mjs --chain core    # 指定套链
 *   node materialize_agents.mjs --role reviewer # 只物化某个角色
 *   node materialize_agents.mjs --dry-run       # 只打印将要写入的内容
 *   node materialize_agents.mjs --prune          # 删除不再属于生效链的 omz 派生件
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import process from "node:process";

import { getFamily, modelSlug, providerSlug } from "./lib/families.mjs";
import {
  ROLES,
  activeChainName,
  chainModels,
  listChains,
  loadConfig,
  locateConfig,
  roleTiers
} from "./lib/host.mjs";

/** 角色 → 工具清单。法官必须只读，工蜂必须可写。 */
const ROLE_TOOLS = {
  planner: ["Read", "Bash", "Write", "Edit"],
  executor: ["Read", "Bash", "Write", "Edit"],
  deep: ["Read", "Bash", "Write", "Edit"],
  reviewer: ["Read", "Bash"]
};

/** 角色 → 角色定位描述（写进 agent description）。 */
const ROLE_DUTY = {
  planner: "规划大脑：只产出 proposal / design / specs / tasks 四份规范物料，严禁编写生产实现代码。",
  executor: "主力执行工蜂：严格按 tasks.md 原子清单实现功能并编写单元测试，严禁擅自修改设计。",
  deep: "深度疑难工蜂：攻坚复杂重构、疑难 Bug 根因与跨模块耦合改造，保持向后兼容。",
  reviewer: "独立对抗审查法官：处于严格只读沙箱，以 specs 中的 Scenario 与真实测试退出码为唯一真值验收，严禁自审自查。"
};

/** 用户主目录（跨平台）。 */
function homeDir() {
  return process.env.HOME || os.homedir() || process.env.USERPROFILE || ".";
}

function parseArgs(argv) {
  let chain = null;
  let role = null;
  let dryRun = false;
  let prune = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--chain") { chain = argv[++i]; }
    else if (a === "--role") { role = argv[++i]; }
    else if (a === "--dry-run") { dryRun = true; }
    else if (a === "--prune") { prune = true; }
    else { console.error(`Error: Unknown argument '${a}'`); process.exit(1); }
  }
  if (role && !ROLES.includes(role)) {
    console.error(`Error: Unknown role '${role}'`);
    process.exit(1);
  }
  return { chain, role, dryRun, prune };
}

function renderAgent({ role, tier, provider, model, desc, thoughtLevel }) {
  const name = `${role}-${providerSlug(provider)}-${modelSlug(model)}`;
  const tools = ROLE_TOOLS[role].map((t) => `  - ${t}`).join("\n");
  const title = ROLE_DUTY[role];
  return {
    name,
    content: `---
name: ${name}
description: "${ROLE_DUTY[role]} 承载模型：${provider}/${model}。由 omz-dev-system 技能按静态链派生件自动物化；派发前请先实探：scripts/resolve_role.sh ${role}"
color: ${role === "reviewer" ? "orange" : "blue"}
model: ${provider}/${model}
thoughtLevel: ${thoughtLevel || "high"}
tools:
${tools}
---

${title}

## 档位来源
- 静态链档位：#${tier} · ${provider}/${model}
- 额度池：${desc || "见静态链配置"}

## 纪律
${ROLE_DUTY[role]}
`
  };
}

function main() {
  const { chain, role, dryRun, prune } = parseArgs(process.argv.slice(2));

  const { configPath } = locateConfig();
  if (!fs.existsSync(configPath)) {
    console.error(`Error: 未找到静态链配置（${configPath}）。请设置 $OMZ_CONFIG。`);
    process.exit(1);
  }
  const config = loadConfig(configPath);
  const chainName = chain || activeChainName(config);
  const models = chainModels(config, chainName);
  const agentsDir = path.join(homeDir(), ".zcode", "agents");
  fs.mkdirSync(agentsDir, { recursive: true });

  const roles = role ? [role] : ROLES;
  const wanted = new Set();
  let written = 0;

  for (const r of roles) {
    const tiers = roleTiers(models, r);
    tiers.forEach((tier, idx) => {
      const rendered = renderAgent({
        role: r,
        tier: idx,
        provider: tier.provider,
        model: tier.model,
        desc: tier.desc,
        thoughtLevel: tier.thoughtLevel
      });
      wanted.add(rendered.name + ".md");
      const file = path.join(agentsDir, rendered.name + ".md");
      if (fs.existsSync(file) && fs.readFileSync(file, "utf-8") === rendered.content) return;
      if (dryRun) {
        console.log(`--- WOULD WRITE ${file} ---`);
        console.log(rendered.content);
        written++;
        return;
      }
      fs.writeFileSync(file, rendered.content, "utf-8");
      written++;
      console.log(`[write] ${rendered.name}  (${tier.provider}/${tier.model})`);
    });
  }

  if (prune) {
    for (const f of fs.readdirSync(agentsDir)) {
      if (!f.endsWith(".md")) continue;
      if (!/^(planner|executor|deep|reviewer)-/.test(f)) continue;
      if (wanted.has(f)) continue;
      if (dryRun) {
        console.log(`--- WOULD REMOVE ${f} ---`);
        continue;
      }
      fs.unlinkSync(path.join(agentsDir, f));
      console.log(`[remove] ${f}`);
    }
  }

  console.log(`\n套链: ${chainName} | 角色: ${roles.join(", ")} | 写入 ${written} 个派生件 | 目录: ${agentsDir}`);
}

main();
