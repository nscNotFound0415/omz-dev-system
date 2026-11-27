#!/usr/bin/env node
/**
 * 身份回填的确定性离线单元测试（不联网、不落盘）
 *
 * 覆盖一个真实缺陷：底层解析器在实探顺延后只更新 agent/model/tier/probe/probes，
 * **不更新** gateway 与 desc。若回填时用 `models[role]` 取档位，
 * executor 与 deep（真实键为 `executor_pool` / `deep_pool`）会静默取到空数组，
 * 回填被跳过，最终 JSON 混着两个档位的信息。
 *
 * 跑法：node scripts/test_identity_backfill.mjs
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import process from "node:process";

import { backfillIdentity } from "./lib/identity.mjs";
import { PROVIDER_TO_GATEWAY } from "./lib/families.mjs";
import { chainModels, listChains, loadConfig, locateConfig, roleTiers, ROLE_KEYS } from "./lib/host.mjs";

let pass = 0;
let fail = 0;
const ok = (m) => { console.log(`PASS  ${m}`); pass++; };
const bad = (m) => { console.log(`FAIL  ${m}`); fail++; };

/**
 * 构造一份最小静态链配置（不依赖任何真实宿主）。
 * 四角色各给两档，确保 tier 索引不越界。
 */
function fixtureConfig() {
  const mk = (provider, model, desc, pool) => ({
    provider, model, pool, desc, thoughtLevel: "high"
  });
  return {
    schemaVersion: 2,
    activeChain: "test",
    chains: {
      test: {
        label: "测试链",
        models: {
          planner: {
            primary: mk("mock-a", "gpt-6.2-sol", "规划首选", "pool_a"),
            fallbacks: [mk("mock-b", "claude-haiku-5-5", "规划备选 1", "pool_b")]
          },
          reviewer: {
            primary: mk("mock-b", "claude-haiku-5-5", "法官首选", "pool_b"),
            fallbacks: [mk("mock-c", "deepseek-flash", "法官备选 1", "pool_c")]
          },
          executor_pool: [
            mk("mock-a", "gpt-6.2-sol", "工蜂首选", "pool_a"),
            mk("mock-b", "claude-haiku-5-5", "工蜂备选 1", "pool_b")
          ],
          deep_pool: [
            mk("mock-b", "claude-haiku-5-5", "深度首选", "pool_b"),
            mk("mock-c", "deepseek-flash", "深度备选 1", "pool_c")
          ]
        }
      }
    }
  };
}

/** 构造一个"底层已顺延到 tier N"的假结果，模拟实探跨 provider 顺延后的状态。 */
function fakeResult(tier) {
  return {
    role: "x",
    available: true,
    tier,
    provider: "SHOULD-BE-OVERWRITTEN",
    model: "SHOULD-BE-OVERWRITTEN",
    gateway: "SHOULD-BE-OVERWRITTEN",
    desc: "SHOULD-BE-OVERWRITTEN",
    pool: "SHOULD-BE-OVERWRITTEN",
    agent: "fake-agent",
    probe: { ok: true, probed: true, status: 200 },
    probes: [{ tier, ok: true, probed: true, status: 200 }]
  };
}

// 未知 provider 时 gateway 回落到 provider 本身（与实现一致）
const GATEWAY = PROVIDER_TO_GATEWAY;

const config = fixtureConfig();
const models = chainModels(config, "test");

/* 1. 角色键映射正确 */
for (const role of ["planner", "executor", "deep", "reviewer"]) {
  const expectedKey = ROLE_KEYS[role];
  const actual = roleTiers(models, role);
  if (actual.length > 0) {
    ok(`roleTiers('${role}') 取到 ${actual.length} 个档位（配置键 ${expectedKey}）`);
  } else {
    bad(`roleTiers('${role}') 为空（配置键应为 ${expectedKey}）`);
  }
}

/* 2. 跨 provider 顺延后的身份回填 */
const CASES = [
  { role: "planner", tier: 1 },
  { role: "executor", tier: 1 },
  { role: "deep", tier: 1 },
  { role: "reviewer", tier: 1 }
];

for (const c of CASES) {
  const tiers = roleTiers(models, c.role);
  const expect = tiers[c.tier];
  const res = backfillIdentity(fakeResult(c.tier), models, c.role);
  const expectGateway = GATEWAY[expect.provider] || expect.provider;
  const consistent =
    res.provider === expect.provider &&
    res.model === expect.model &&
    res.gateway === expectGateway &&
    res.desc === (expect.desc || "") &&
    res.pool === (expect.pool || null);
  if (consistent) {
    ok(`${c.role} tier ${c.tier} 身份回填一致（${expect.provider}/${expect.model} → ${expectGateway}）`);
  } else {
    bad(
      `${c.role} tier ${c.tier} 身份回填错配：` +
      `provider=${res.provider} model=${res.model} gateway=${res.gateway} desc="${res.desc}" pool=${res.pool}`
    );
  }
}

/* 3. 回归：底层已把 provider/model 更新成顺延后的档位，但 gateway/desc 仍是初始值 —— 回填必须纠正 */
{
  const tiers = roleTiers(models, "deep");
  const target = tiers[1];
  const raw = fakeResult(1);
  raw.provider = target.provider;
  raw.model = target.model;
  const fixed = backfillIdentity(raw, models, "deep");
  const expectGateway = GATEWAY[target.provider] || target.provider;
  if (fixed.gateway === expectGateway && fixed.desc === (target.desc || "")) {
    ok("回归：跨 provider 顺延后 gateway/desc 已被纠正");
  } else {
    bad(`回归：跨 provider 顺延后 gateway/desc 仍错配（gateway=${fixed.gateway} desc="${fixed.desc}"）`);
  }
}

/* 4. 若宿主提供了真实配置，顺带校验它的四角色键映射不回归 */
try {
  const { configPath } = locateConfig();
  if (fs.existsSync(configPath)) {
    const realConfig = loadConfig(configPath);
    for (const chain of listChains(realConfig)) {
      const chainTiers = chainModels(realConfig, chain.name);
      let allOk = true;
      for (const role of ["planner", "executor", "deep", "reviewer"]) {
        if (roleTiers(chainTiers, role).length === 0) allOk = false;
      }
      if (allOk) ok(`宿主链 '${chain.name}' 四角色档位均可用（${configPath}）`);
      else bad(`宿主链 '${chain.name}' 有角色取不到档位`);
    }
  } else {
    console.log("SKIP  未找到宿主静态链配置，跳过真实配置校验");
  }
} catch (e) {
  console.log(`SKIP  宿主配置不可读（${e.message}）`);
}

console.log("================================================");
console.log(`SUMMARY: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
