#!/usr/bin/env node
/**
 * Deterministic offline unit tests for identity backfill & ROLE_KEYS/roleTiers.
 *
 * Verifies:
 *   1. `roleTiers` consistently maps planner/executor/deep/reviewer via `ROLE_KEYS`.
 *   2. `backfillIdentity` overwrites stale provider/model/gateway/desc/pool after tier fallback.
 *   3. `PROVIDER_TO_GATEWAY` contains zero hardcoded author pool/gateway entries.
 */

import * as fs from "node:fs";
import process from "node:process";

import { backfillIdentity } from "./lib/identity.mjs";
import { PROVIDER_TO_GATEWAY } from "./lib/families.mjs";
import { chainModels, listChains, loadConfig, locateConfig, roleTiers, ROLE_KEYS } from "./lib/host.mjs";

let pass = 0;
let fail = 0;
const ok = (m) => { console.log(`PASS  ${m}`); pass++; };
const bad = (m) => { console.log(`FAIL  ${m}`); fail++; };

function fixtureConfig() {
  const mk = (provider, model, desc, pool) => ({
    provider, model, pool, desc, thoughtLevel: "high"
  });
  return {
    schemaVersion: 2,
    activeChain: "test",
    chains: {
      test: {
        label: "Test Chain",
        models: {
          planner: {
            primary: mk("mock-a", "gpt-6.2-sol", "Planner primary", "pool_a"),
            fallbacks: [mk("mock-b", "claude-haiku-5-5", "Planner fallback 1", "pool_b")]
          },
          reviewer: {
            primary: mk("mock-b", "claude-haiku-5-5", "Reviewer primary", "pool_b"),
            fallbacks: [mk("mock-c", "deepseek-flash", "Reviewer fallback 1", "pool_c")]
          },
          executor_pool: [
            mk("mock-a", "gpt-6.2-sol", "Executor primary", "pool_a"),
            mk("mock-b", "claude-haiku-5-5", "Executor fallback 1", "pool_b")
          ],
          deep_pool: [
            mk("mock-b", "claude-haiku-5-5", "Deep primary", "pool_b"),
            mk("mock-c", "deepseek-flash", "Deep fallback 1", "pool_c")
          ]
        }
      }
    }
  };
}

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

const GATEWAY = PROVIDER_TO_GATEWAY;

if (Object.keys(GATEWAY).length === 0) {
  ok("PROVIDER_TO_GATEWAY has zero hardcoded author pool/gateway mappings");
} else {
  bad(`PROVIDER_TO_GATEWAY should be empty, got ${JSON.stringify(GATEWAY)}`);
}

const config = fixtureConfig();
const models = chainModels(config, "test");

for (const role of ["planner", "executor", "deep", "reviewer"]) {
  const expectedKey = ROLE_KEYS[role];
  const actual = roleTiers(models, role);
  if (actual.length > 0) {
    ok(`roleTiers('${role}') returned ${actual.length} tiers (key ${expectedKey})`);
  } else {
    bad(`roleTiers('${role}') was empty (expected key ${expectedKey})`);
  }
}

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
    ok(`${c.role} tier ${c.tier} identity backfill consistent (${expect.provider}/${expect.model} -> ${expectGateway})`);
  } else {
    bad(
      `${c.role} tier ${c.tier} backfill mismatch: ` +
      `provider=${res.provider} model=${res.model} gateway=${res.gateway} desc="${res.desc}" pool=${res.pool}`
    );
  }
}

{
  const tiers = roleTiers(models, "deep");
  const target = tiers[1];
  const raw = fakeResult(1);
  raw.provider = target.provider;
  raw.model = target.model;
  const fixed = backfillIdentity(raw, models, "deep");
  const expectGateway = GATEWAY[target.provider] || target.provider;
  if (fixed.gateway === expectGateway && fixed.desc === (target.desc || "")) {
    ok("regression: cross-provider fallback overwrote stale gateway/desc");
  } else {
    bad(`regression failed: gateway=${fixed.gateway} desc="${fixed.desc}"`);
  }
}

try {
  if (process.env.OMZ_OFFLINE !== "1") {
    const { configPath } = locateConfig();
    if (fs.existsSync(configPath)) {
      const realConfig = loadConfig(configPath);
      for (const chain of listChains(realConfig)) {
        const chainTiers = chainModels(realConfig, chain.name);
        let allOk = true;
        for (const role of ["planner", "executor", "deep", "reviewer"]) {
          if (roleTiers(chainTiers, role).length === 0) allOk = false;
        }
        if (allOk) ok(`host chain '${chain.name}' has tiers for all 4 roles`);
        else bad(`host chain '${chain.name}' missing role tiers`);
      }
    } else {
      ok("no local host static config present (optional check skipped cleanly)");
    }
  } else {
    ok("offline mode: skipping ambient user config inspection");
  }
} catch (e) {
  bad(`host config error: ${e.message}`);
}

console.log("================================================");
console.log(`SUMMARY: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
