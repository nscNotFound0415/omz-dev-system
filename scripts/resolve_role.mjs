#!/usr/bin/env node
/**
 * OMZ 全角色解析与非同源实探入口
 * ================================================================
 * 回答一个问题：**这个角色现在该派哪个 agent？**
 * 对 Reviewer 还要额外保证：**与执行侧非同源**。
 *
 * 运行模式（自动选择）：
 *   · **host 模式**：宿主提供了 `scripts/resolve_role_model.mjs`
 *     （带额度探针与熔断感知）→ 委托给它逐档实探。
 *   · **standalone 模式**：没有宿主运行时 → 本技能自带的探活实现直接探，
 *     只依赖一份 `.omz/config.json` 形式的静态链配置 + provider 端点配置。
 *
 * 三条不可动摇的规则：
 *   1. **生效链口径统一**：`--chain` > `$OMZ_CHAIN` > `config.activeChain`。
 *      过滤名单构建、实探执行、身份回填三者必须用**同一套**链。
 *   2. **非同源过滤只排除同族的具体模型**，绝不整块屏蔽 provider：
 *      Antigravity 同时承载 Claude 与 Gemini，屏蔽 provider 会误杀合法候选。
 *   3. **排除发生在实探之前**：先实探再改选会选出未经探活、实际 429 的"健康"法官。
 *
 * 用法：
 *   node resolve_role.mjs <planner|executor|deep|reviewer> [--json]
 *                          [--against <executor_agent_or_model>]
 *                          [--chain <chain-name>] [--print-exclusions]
 */

import * as fs from "node:fs";
import * as path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";

import { getFamily, normalizeModel, PROVIDER_TO_GATEWAY } from "./lib/families.mjs";
import {
  ROLES,
  activeChainName,
  activeChainSource,
  agentDirs,
  chainModels,
  findAgentModel,
  listAgents,
  listChains,
  loadConfig,
  loadProviders,
  locateConfig,
  locateProviderConfig,
  hostResolverPath
} from "./lib/host.mjs";
import { backfillIdentity, deriveAgentName, pickAgent } from "./lib/identity.mjs";
import { probeCandidates } from "./lib/probe.mjs";

/* ------------------------------------------------------------------ */
/* 参数解析                                                            */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  let role = null;
  let jsonOutput = false;
  let against = null;
  let chainArg = null;
  let printExclusions = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") {
      jsonOutput = true;
    } else if (a === "--print-exclusions") {
      printExclusions = true;
    } else if (a === "--against") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--") || argv[i + 1].trim() === "") {
        console.error("Error: --against requires a non-empty argument (executor agent or model)");
        process.exit(1);
      }
      against = argv[i + 1].trim();
      i++;
    } else if (a === "--chain") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--") || argv[i + 1].trim() === "") {
        console.error("Error: --chain requires a non-empty argument");
        process.exit(1);
      }
      chainArg = argv[i + 1].trim();
      i++;
    } else if (!a.startsWith("--")) {
      if (!role) role = a;
      else {
        console.error(`Error: Unexpected argument '${a}'`);
        process.exit(1);
      }
    } else {
      console.error(`Error: Unknown argument '${a}'`);
      process.exit(1);
    }
  }

  if (!role || !ROLES.includes(role)) {
    console.error(
      "Usage: resolve_role.mjs <planner|executor|deep|reviewer> " +
        "[--json] [--print-exclusions] [--against <executor>] [--chain <chain>]"
    );
    process.exit(1);
  }
  return { role, jsonOutput, against, chainArg, printExclusions };
}

/* ------------------------------------------------------------------ */
/* 配置辅助                                                            */
/* ------------------------------------------------------------------ */

/** 判断某个模型标识是否在配置中登记过（容忍计费倍率后缀）。 */
function modelExistsInConfig(config, modelIdentifier) {
  const target = modelIdentifier.toLowerCase().trim();
  const targetNorm = normalizeModel(target);
  for (const chain of listChains(config)) {
    const models = chainModels(config, chain.name);
    for (const [configKey, raw] of Object.entries(models || {})) {
      const entries = Array.isArray(raw) ? raw : [raw?.primary, ...(raw?.fallbacks || [])];
      for (const e of entries) {
        if (!e) continue;
        if (`${e.provider}/${e.model}`.toLowerCase() === target) return true;
        if (normalizeModel(e.model) === targetNorm) return true;
        if (normalizeModel(`${e.provider}/${e.model}`) === targetNorm) return true;
      }
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

async function main() {
  const { role, jsonOutput, against, chainArg, printExclusions } = parseArgs(process.argv.slice(2));

  const { configPath, hostRoot, source } = locateConfig();
  if (!fs.existsSync(configPath)) {
    console.error(
      `Error: 未找到静态链配置（查找路径: ${configPath}）。\n` +
        `  请设置 $OMZ_CONFIG 指向 .omz/config.json，或设置 $OMZ_HOST_ROOT 指向宿主仓库根。`
    );
    process.exit(1);
  }
  const config = loadConfig(configPath);

  const effectiveChain = chainArg || activeChainName(config);
  const chainSource = chainArg ? "cli" : activeChainSource(config);
  const models = chainModels(config, effectiveChain);
  const tiers = models[role] ? (Array.isArray(models[role]) ? models[role] : [models[role].primary, ...(models[role].fallbacks || [])].filter(Boolean)) : [];

  const dirs = agentDirs(hostRoot);
  const agents = listAgents(dirs);

  /* --- 非同源过滤名单 --- */
  const excludePrefixes = [];
  let executorModel = null;
  let executorFamily = null;

  if (role === "reviewer" && against) {
    executorModel = findAgentModel(against, dirs);
    if (!executorModel) {
      if (modelExistsInConfig(config, against)) {
        executorModel = against;
      } else {
        console.error(
          `Error: Cannot identify executor model or agent '${against}'. ` +
            `It matches no agent definition and no model registered in the static chain config.`
        );
        process.exit(1);
      }
    }
    executorFamily = getFamily(executorModel);
    if (executorFamily === "other") {
      console.error(`Error: Cannot determine model family for executor '${against}' (model: ${executorModel}).`);
      process.exit(1);
    }

    // 动态枚举当前套链上 Reviewer 的候选档位，逐个判断家族。
    // 只排除家族相同的**具体模型**（provider/model），绝不整块屏蔽 provider。
    for (const tier of tiers) {
      if (getFamily(tier.model) === executorFamily) {
        excludePrefixes.push(`${tier.provider}/${tier.model}`.toLowerCase());
      }
    }

    if (printExclusions) {
      console.log(
        JSON.stringify(
          {
            role,
            chain: effectiveChain,
            chainSource,
            executor: against,
            executorModel,
            executorFamily,
            excludedModelPrefixes: [...new Set(excludePrefixes)],
            reviewerCandidates: tiers.map((t) => ({
              provider: t.provider,
              model: t.model,
              family: getFamily(t.model),
              excluded: excludePrefixes.includes(`${t.provider}/${t.model}`.toLowerCase())
            }))
          },
          null,
          2
        )
      );
      process.exit(0);
    }
  } else if (printExclusions) {
    console.log(
      JSON.stringify(
        {
          role,
          chain: effectiveChain,
          chainSource,
          excludedModelPrefixes: [],
          reviewerCandidates: []
        },
        null,
        2
      )
    );
    process.exit(0);
  }

  /* --- 实探 --- */
  let result;
  const hostResolver = hostResolverPath(hostRoot);
  if (hostResolver) {
    result = runHostResolver(hostResolver, { role, chainArg, excludePrefixes });
  } else {
    result = await runStandaloneResolver({ role, tiers, providers: loadProviders(locateProviderConfig()), excludePrefixes, agents });
  }

  if (!result || !result.available || !result.agent) {
    if (jsonOutput) {
      console.log(JSON.stringify(result || { role, available: false, agent: null }, null, 2));
    } else {
      console.error(`Error: No available agent found for role '${role}'`);
    }
    process.exit(1);
  }

  backfillIdentity(result, models, role);
  result.chainName = result.chainName || effectiveChain;
  result.chainSource = chainSource;
  result.configPath = configPath;
  result.configSource = source;
  result.mode = hostResolver ? "host" : "standalone";
  if (against) {
    result.non_homologous_against = against;
    result.excluded_model_prefixes = [...new Set(excludePrefixes)];
  }

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.agent);
  }
}

/** 委托宿主的 resolve_role_model.mjs（它自带额度探针与熔断感知）。 */
function runHostResolver(hostResolver, { role, chainArg, excludePrefixes }) {
  const args = [hostResolver, role, "--probe", "--json"];
  if (chainArg) args.push("--chain", chainArg);
  for (const prefix of new Set(excludePrefixes)) args.push(`--exclude-model-prefix=${prefix}`);

  const raw = execFileSync("node", args, { encoding: "utf-8" });
  return JSON.parse(raw);
}

/** 独立实探：不经宿主解析器，直接对候选档位逐档发探活请求。 */
async function runStandaloneResolver({ role, tiers, providers, excludePrefixes, agents }) {
  const excluded = new Set(excludePrefixes);
  const candidates = tiers
    .map((t, i) => ({ ...t, __tier: i }))
    .filter((t) => !excluded.has(`${t.provider}/${t.model}`.toLowerCase()));

  if (candidates.length === 0) {
    return { role, available: false, agent: null, tier: null, probes: [], reason: "所有候选档位均被非同源过滤排除" };
  }

  const { tier, probe, probes } = await probeCandidates(candidates, providers);
  if (!tier) {
    return { role, available: false, agent: null, tier: null, probes, reason: "所有候选档位实探失败" };
  }

  const picked = pickAgent(agents, role, tier.provider, tier.model);
  const agent = picked || deriveAgentName(role, tier.provider, tier.model);

  return {
    role,
    available: true,
    tier: tier.__tier,
    provider: tier.provider,
    model: tier.model,
    agent,
    probe,
    probes
  };
}

main().catch((err) => {
  console.error("Error:", err?.message || err);
  process.exit(1);
});
