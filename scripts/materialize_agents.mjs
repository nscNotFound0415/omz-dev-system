#!/usr/bin/env node
/**
 * Agent Draft Generator (`scripts/materialize_agents.mjs`).
 *
 * Refactored for Module E:
 * - Default mode is draft-only (`dry-run`): zero `mkdir`, zero filesystem writes, zero pruning.
 * - Never writes to or prunes `~/.zcode/agents/` implicitly.
 * - Only writes files when BOTH `--apply` and `--out-dir <explicit-dir>` are explicitly supplied.
 *
 * Usage:
 *   node materialize_agents.mjs [--dry-run] [--chain <name>] [--role <role>]
 *   node materialize_agents.mjs --apply --out-dir <dir> [--chain <name>] [--role <role>] [--prune]
 */

import * as fs from "node:fs";
import * as path from "node:path";
import process from "node:process";

import { modelSlug, providerSlug } from "./lib/families.mjs";
import {
  ROLES,
  activeChainName,
  chainModels,
  loadConfig,
  locateConfig,
  roleTiers
} from "./lib/host.mjs";

const ROLE_TOOLS = Object.freeze({
  planner: ["Read", "Bash", "Write", "Edit"],
  executor: ["Read", "Bash", "Write", "Edit"],
  deep: ["Read", "Bash", "Write", "Edit"],
  reviewer: ["Read"]
});

const ROLE_DUTY = Object.freeze({
  planner: "Planner: produce OpenSpec proposal/design/specs/tasks only; never write production code.",
  executor: "Executor: implement assigned tasks.md items with unit tests; respect spec boundaries.",
  deep: "Deep: tackle complex refactors and root-cause bugs while preserving compatibility.",
  reviewer: "Reviewer: independent read-only adversarial judge; verify specs and real test exit codes."
});

function parseArgs(argv) {
  let chain = null;
  let role = null;
  let apply = false;
  let dryRunExplicit = false;
  let prune = false;
  let outDir = null;
  let configPathArg = null;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--chain") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
        console.error("Error: --chain requires a value");
        process.exit(2);
      }
      chain = argv[++i];
    } else if (a === "--role") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
        console.error("Error: --role requires a value");
        process.exit(2);
      }
      role = argv[++i];
    } else if (a === "--out-dir") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
        console.error("Error: --out-dir requires a value");
        process.exit(2);
      }
      outDir = argv[++i];
    } else if (a === "--config") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
        console.error("Error: --config requires a value");
        process.exit(2);
      }
      configPathArg = argv[++i];
    } else if (a === "--dry-run") {
      dryRunExplicit = true;
    } else if (a === "--apply") {
      apply = true;
    } else if (a === "--prune") {
      prune = true;
    } else {
      console.error(`Error: Unknown argument '${a}'`);
      process.exit(2);
    }
  }

  if (role && !ROLES.includes(role)) {
    console.error(`Error: Unknown role '${role}'`);
    process.exit(2);
  }
  if (apply && dryRunExplicit) {
    console.error("Error: Cannot combine --apply and --dry-run");
    process.exit(2);
  }
  if (apply && (!outDir || outDir.trim() === "")) {
    console.error("Error: --apply requires an explicit --out-dir <dir>");
    process.exit(2);
  }
  if (prune && !apply) {
    console.error("Error: --prune requires --apply and --out-dir");
    process.exit(2);
  }

  return { chain, role, dryRun: !apply, prune, outDir, configPathArg };
}

function renderAgent({ role, tier, provider, model, desc, thoughtLevel }) {
  const name = `${role}-${providerSlug(provider)}-${modelSlug(model)}`;
  const tools = ROLE_TOOLS[role].map((t) => `  - ${t}`).join("\n");
  const title = ROLE_DUTY[role];
  return {
    name,
    content: `---
name: ${name}
description: "${ROLE_DUTY[role]} Model: ${provider}/${model} (tier #${tier})."
color: ${role === "reviewer" ? "orange" : "blue"}
model: ${provider}/${model}
thoughtLevel: ${thoughtLevel || "high"}
tools:
${tools}
---

${title}

## Tier Source
- Static chain tier: #${tier} ${provider}/${model}
- Pool/Note: ${desc || "see static chain config"}
`
  };
}

function main() {
  const { chain, role, dryRun, prune, outDir, configPathArg } = parseArgs(process.argv.slice(2));

  const configPath = configPathArg ? path.resolve(configPathArg) : locateConfig().configPath;
  if (!fs.existsSync(configPath)) {
    console.error(`Error: Static chain config not found (${configPath}). Set $OMZ_CONFIG or --config.`);
    process.exit(1);
  }
  const config = loadConfig(configPath);
  const chainName = chain || activeChainName(config);
  const models = chainModels(config, chainName);

  const roles = role ? [role] : ROLES;
  const wanted = new Set();
  let count = 0;

  const targetDir = outDir ? path.resolve(outDir) : "<draft-only>";
  if (!dryRun) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  for (const r of roles) {
    const tiers = roleTiers(models, r);
    tiers.forEach((tier, idx) => {
      if (!tier || !tier.provider || !tier.model) return;
      const rendered = renderAgent({
        role: r,
        tier: idx,
        provider: tier.provider,
        model: tier.model,
        desc: tier.desc,
        thoughtLevel: tier.thoughtLevel
      });
      wanted.add(`${rendered.name}.md`);

      if (dryRun) {
        const displayTarget = outDir ? path.join(targetDir, `${rendered.name}.md`) : `${rendered.name}.md`;
        console.log(`--- DRAFT ${displayTarget} ---`);
        console.log(rendered.content);
        count++;
        return;
      }

      const file = path.join(targetDir, `${rendered.name}.md`);
      if (fs.existsSync(file) && fs.readFileSync(file, "utf-8") === rendered.content) return;
      fs.writeFileSync(file, rendered.content, "utf-8");
      count++;
      console.log(`[write] ${rendered.name} (${tier.provider}/${tier.model})`);
    });
  }

  if (!dryRun && prune) {
    for (const f of fs.readdirSync(targetDir)) {
      if (!f.endsWith(".md")) continue;
      if (!/^(planner|executor|deep|reviewer)-/.test(f)) continue;
      if (wanted.has(f)) continue;
      fs.unlinkSync(path.join(targetDir, f));
      console.log(`[remove] ${f}`);
    }
  }

  const modeLabel = dryRun ? "draft-only (no files written)" : `applied to ${targetDir}`;
  console.log(`\nChain: ${chainName} | Roles: ${roles.join(", ")} | Drafts: ${count} | Mode: ${modeLabel}`);
}

main();
