#!/usr/bin/env node
/**
 * Legacy Role Resolution Wrapper (`scripts/resolve_role.mjs`).
 *
 * Refactored for Module E:
 * - Unified on `ROLE_KEYS` / `roleTiers` (no `models[role]` mismatch).
 * - Bare-name mode (`resolve_role.mjs <role>` without `--json` / `--print-exclusions`) exits 2.
 * - Removed `~/agent-new` fallback and fabricated `deriveAgentName`; rejects if no real local
 *   registered agent with compatible tool permissions exists (exits 2).
 * - Passes through valid JSON and non-zero exit codes cleanly without leaking secrets or bodies.
 */

import * as fs from "node:fs";
import process from "node:process";
import { execFileSync } from "node:child_process";

import { getFamily, normalizeModel } from "./lib/families.mjs";
import {
  ROLES,
  activeChainName,
  activeChainSource,
  agentDirs,
  chainModels,
  findAgentModel,
  hostResolverPath,
  listAgents,
  listChains,
  loadConfig,
  loadProviders,
  locateConfig,
  locateProviderConfig,
  roleTiers
} from "./lib/host.mjs";
import { backfillIdentity, pickAgent } from "./lib/identity.mjs";
import { probeCandidates } from "./lib/probe.mjs";

const FORBIDDEN_FLAGS = new Set([
  "--context",
  "--confirm-host-context",
  "--dispatch",
  "--approve-reviewer",
  "--approve",
  "--authority",
  "--grant-authority",
  "--host-port",
  "--host-snapshot",
  "--ticket",
  "--bypass-review",
  "--force-dispatch"
]);

function failArg(msg) {
  console.error(`Error: ${msg}`);
  process.exit(2);
}

function parseArgs(argv) {
  let role = null;
  let jsonOutput = false;
  let against = null;
  let chainArg = null;
  let printExclusions = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const flagName = a.includes("=") ? a.slice(0, a.indexOf("=")) : a;
    if (FORBIDDEN_FLAGS.has(flagName)) {
      failArg(`Forbidden privilege flag '${flagName}'`);
    }

    if (a === "--json") {
      jsonOutput = true;
    } else if (a === "--print-exclusions") {
      printExclusions = true;
    } else if (a === "--against") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--") || argv[i + 1].trim() === "") {
        failArg("--against requires a non-empty argument");
      }
      against = argv[i + 1].trim();
      i++;
    } else if (a === "--chain") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--") || argv[i + 1].trim() === "") {
        failArg("--chain requires a non-empty argument");
      }
      chainArg = argv[i + 1].trim();
      i++;
    } else if (!a.startsWith("-")) {
      if (!role) role = a;
      else failArg(`Unexpected argument '${a}'`);
    } else {
      failArg(`Unknown argument '${flagName}'`);
    }
  }

  if (!role || !ROLES.includes(role)) {
    failArg("Usage: resolve_role.mjs <planner|executor|deep|reviewer> (--json | --print-exclusions) [--against <executor>] [--chain <chain>]");
  }

  // Breaking migration: bare-name mode is removed and exits 2.
  if (!jsonOutput && !printExclusions) {
    failArg("Bare-name mode is removed; pass --json or --print-exclusions (or use local_routing.mjs)");
  }

  return { role, jsonOutput, against, chainArg, printExclusions };
}

function modelExistsInConfig(config, modelIdentifier) {
  const target = modelIdentifier.toLowerCase().trim();
  const targetNorm = normalizeModel(target);
  for (const chain of listChains(config)) {
    const models = chainModels(config, chain.name);
    for (const r of ROLES) {
      const entries = roleTiers(models, r);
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

async function main() {
  const { role, jsonOutput, against, chainArg, printExclusions } = parseArgs(process.argv.slice(2));

  const { configPath, hostRoot, source } = locateConfig();
  if (!fs.existsSync(configPath)) {
    if (jsonOutput) {
      console.log(JSON.stringify({ role, available: false, agent: null, error: "CONFIG_NOT_FOUND" }, null, 2));
    } else {
      console.error("Error: CONFIG_NOT_FOUND");
    }
    process.exit(2);
  }

  let config;
  try {
    config = loadConfig(configPath);
  } catch {
    if (jsonOutput) {
      console.log(JSON.stringify({ role, available: false, agent: null, error: "INVALID_CONFIG" }, null, 2));
    } else {
      console.error("Error: INVALID_CONFIG");
    }
    process.exit(2);
  }

  const effectiveChain = chainArg || activeChainName(config);
  const chainSource = chainArg ? "cli" : activeChainSource(config);
  const models = chainModels(config, effectiveChain);
  const tiers = roleTiers(models, role);

  const dirs = agentDirs(hostRoot);
  const agents = listAgents(dirs);

  const excludePrefixes = [];
  let executorModel = null;
  let executorFamily = null;

  if (role === "reviewer" && against) {
    executorModel = findAgentModel(against, dirs);
    if (!executorModel) {
      if (modelExistsInConfig(config, against)) {
        executorModel = against;
      } else {
        failArg(`Cannot identify executor model or agent '${against}'`);
      }
    }
    executorFamily = getFamily(executorModel);
    if (executorFamily === "other") {
      failArg(`Cannot determine model family for executor '${against}'`);
    }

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

  let result;
  const hostResolver = hostResolverPath(hostRoot);
  if (hostResolver) {
    const hostRun = runHostResolver(hostResolver, { role, chainArg, excludePrefixes });
    if (hostRun.exitCode !== 0) {
      if (jsonOutput && hostRun.parsed) {
        console.log(JSON.stringify(hostRun.parsed, null, 2));
      } else {
        console.error(`Error: HOST_RESOLVER_FAILED`);
      }
      process.exit(hostRun.exitCode);
    }
    result = hostRun.parsed;
    if (!result || !result.available || !result.agent || !agents.some((a) => a.name === result.agent)) {
      if (jsonOutput) {
        console.log(JSON.stringify({ role, available: false, agent: null, error: "NO_LOCAL_AGENT" }, null, 2));
      } else {
        console.error("Error: NO_LOCAL_AGENT");
      }
      process.exit(2);
    }
  } else {
    result = await runStandaloneResolver({
      role,
      tiers,
      providers: loadProviders(locateProviderConfig()),
      excludePrefixes,
      agents
    });
  }

  if (!result || !result.available || !result.agent) {
    const code = result?.exitCode || 1;
    const outObj = { ...(result || { role, available: false, agent: null }) };
    delete outObj.exitCode;
    if (jsonOutput) {
      console.log(JSON.stringify(outObj, null, 2));
    } else {
      console.error(`Error: No available agent found for role '${role}'`);
    }
    process.exit(code);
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

  console.log(JSON.stringify(result, null, 2));
}

function runHostResolver(hostResolver, { role, chainArg, excludePrefixes }) {
  const args = [hostResolver, role, "--probe", "--json"];
  if (chainArg) args.push("--chain", chainArg);
  for (const prefix of new Set(excludePrefixes)) args.push(`--exclude-model-prefix=${prefix}`);

  try {
    const raw = execFileSync("node", args, { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
    return { exitCode: 0, parsed: JSON.parse(raw) };
  } catch (err) {
    let parsed = null;
    if (typeof err?.stdout === "string" && err.stdout.trim().length > 0) {
      try {
        parsed = JSON.parse(err.stdout);
      } catch {
        parsed = null;
      }
    }
    return { exitCode: typeof err?.status === "number" && err.status !== 0 ? err.status : 1, parsed };
  }
}

async function runStandaloneResolver({ role, tiers, providers, excludePrefixes, agents }) {
  const excluded = new Set(excludePrefixes);
  const nonExcluded = tiers
    .map((t, i) => ({ ...t, __tier: i }))
    .filter((t) => !excluded.has(`${t.provider}/${t.model}`.toLowerCase()));

  if (nonExcluded.length === 0) {
    return {
      role,
      available: false,
      agent: null,
      tier: null,
      probes: [],
      reason: "NO_INDEPENDENT_CANDIDATE",
      exitCode: 3
    };
  }

  const withRealAgent = nonExcluded
    .map((t) => ({
      tierDef: t,
      agentName: pickAgent(agents, role, t.provider, t.model)
    }))
    .filter((x) => x.agentName !== null);

  if (withRealAgent.length === 0) {
    return {
      role,
      available: false,
      agent: null,
      tier: null,
      probes: [],
      reason: "NO_LOCAL_AGENT",
      exitCode: 2
    };
  }

  const { tier, probe, probes } = await probeCandidates(
    withRealAgent.map((x) => x.tierDef),
    providers
  );
  if (!tier) {
    return {
      role,
      available: false,
      agent: null,
      tier: null,
      probes,
      reason: "PROBE_FAILED",
      exitCode: 1
    };
  }

  const matched = withRealAgent.find((x) => x.tierDef.__tier === tier.__tier);
  return {
    role,
    available: true,
    tier: tier.__tier,
    provider: tier.provider,
    model: tier.model,
    agent: matched.agentName,
    probe,
    probes
  };
}

main().catch(() => {
  console.error("Error: INTERNAL_ERROR");
  process.exit(1);
});
