#!/usr/bin/env node
/**
 * Standalone mode deterministic offline tests (Module E).
 *
 * - Runs completely offline against an in-process loopback mock server.
 * - Uses real temporary `.zcode/agents/*.md` files (never fabricates derived agents).
 * - Verifies sequential probe fallback, pre-probe family exclusion, identity backfill,
 *   rejection of missing/unknown-tool agents (exit 2), bare-name mode exit 2,
 *   forged flag rejection (exit 2), and secret redaction.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import http from "node:http";
import process from "node:process";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(__filename);
const RESOLVE = path.join(SCRIPT_DIR, "resolve_role.mjs");

let pass = 0;
let fail = 0;
const ok = (m) => { console.log(`PASS  ${m}`); pass++; };
const bad = (m) => { console.log(`FAIL  ${m}`); fail++; };

const requested = [];

function startMockProvider() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        let model = "";
        try { model = JSON.parse(body || "{}").model || ""; } catch { /* ignore */ }
        requested.push({ path: req.url, model, auth: req.headers.authorization || "" });
        if (model.includes("gpt")) {
          res.writeHead(429, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "mock quota exhausted" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          id: "mock",
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
        }));
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port, baseUrl: `http://127.0.0.1:${port}/v1` });
    });
  });
}

function writeFixtureConfig(dir, baseUrl) {
  const cfg = {
    schemaVersion: 2,
    activeChain: "test",
    chains: {
      test: {
        label: "Test Chain",
        models: {
          reviewer: {
            primary: {
              provider: "mock-a",
              model: "gpt-6.2-sol",
              pool: "pool_a",
              thoughtLevel: "high",
              desc: "Primary: simulated 429 tier"
            },
            fallbacks: [
              {
                provider: "mock-b",
                model: "claude-haiku-5-5",
                pool: "pool_b",
                thoughtLevel: "high",
                desc: "Fallback 1: simulated healthy Claude tier"
              }
            ]
          },
          planner: {
            primary: {
              provider: "mock-b",
              model: "claude-haiku-5-5",
              pool: "pool_b",
              thoughtLevel: "high",
              desc: "Planner primary"
            },
            fallbacks: []
          },
          executor_pool: [
            {
              provider: "mock-b",
              model: "claude-haiku-5-5",
              pool: "pool_b",
              thoughtLevel: "high",
              desc: "Executor primary (intentionally missing local agent)"
            }
          ],
          deep_pool: [
            {
              provider: "mock-a",
              model: "gpt-6.2-sol",
              pool: "pool_a",
              thoughtLevel: "high",
              desc: "Deep primary (agent has unknown tools)"
            }
          ]
        }
      }
    }
  };
  const omzDir = path.join(dir, ".omz");
  fs.mkdirSync(omzDir, { recursive: true });
  fs.writeFileSync(path.join(omzDir, "config.json"), JSON.stringify(cfg, null, 2), "utf-8");

  const agentsDir = path.join(dir, ".zcode", "agents");
  fs.mkdirSync(agentsDir, { recursive: true });

  fs.writeFileSync(
    path.join(agentsDir, "omz-reviewer-mock-a.md"),
    "---\nname: omz-reviewer-mock-a\nmodel: mock-a/gpt-6.2-sol\ntools: [Read]\n---\nReviewer A\n",
    "utf-8"
  );
  fs.writeFileSync(
    path.join(agentsDir, "omz-reviewer-mock-b.md"),
    "---\nname: omz-reviewer-mock-b\nmodel: mock-b/claude-haiku-5-5\ntools: [Read]\n---\nReviewer B\n",
    "utf-8"
  );
  // Bash-only reviewer must NOT be accepted as read-only:
  fs.writeFileSync(
    path.join(agentsDir, "omz-reviewer-bash-only.md"),
    "---\nname: omz-reviewer-bash-only\nmodel: mock-b/claude-haiku-5-5\ntools: [Read, Bash]\n---\nBash reviewer\n",
    "utf-8"
  );
  fs.writeFileSync(
    path.join(agentsDir, "omz-planner-mock-b.md"),
    "---\nname: omz-planner-mock-b\nmodel: mock-b/claude-haiku-5-5\ntools: [Read, Write, Edit]\n---\nPlanner B\n",
    "utf-8"
  );
  // Unknown tools agent must NOT be allowed:
  fs.writeFileSync(
    path.join(agentsDir, "omz-deep-unknown.md"),
    "---\nname: omz-deep-unknown\nmodel: mock-a/gpt-6.2-sol\ntools: [CustomTool]\n---\nDeep unknown\n",
    "utf-8"
  );

  const providers = {
    schemaVersion: 1,
    config: {
      providerConfigRules: {
        providerRules: [
          {
            providerId: "mock-a",
            providerName: "Mock A",
            config: { access: { type: "api-key", apiKey: "SYNTHETIC_SECRET_KEY_A" }, api: { baseUrl } }
          },
          {
            providerId: "mock-b",
            providerName: "Mock B",
            config: { access: { type: "api-key", apiKey: "SYNTHETIC_SECRET_KEY_B" }, api: { baseUrl } }
          }
        ]
      }
    }
  };
  const providerPath = path.join(dir, "provider_config.json");
  fs.writeFileSync(providerPath, JSON.stringify(providers, null, 2), "utf-8");
  return { configPath: path.join(omzDir, "config.json"), providerPath };
}

async function runResolve(env, args) {
  try {
    const { stdout, stderr } = await execFileAsync("node", [RESOLVE, ...args], {
      encoding: "utf-8",
      env: { ...process.env, ...env }
    });
    return { code: 0, out: stdout, err: stderr || "" };
  } catch (err) {
    return { code: err.code ?? err.status ?? 1, out: err.stdout || "", err: err.stderr || "" };
  }
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omz-standalone-test-"));
  const mock = await startMockProvider();
  const { configPath, providerPath } = writeFixtureConfig(tmp, mock.baseUrl);
  const env = {
    HOME: tmp,
    USERPROFILE: tmp,
    OMZ_CONFIG: configPath,
    OMZ_PROVIDER_CONFIG: providerPath,
    OMZ_HOST_ROOT: tmp
  };

  try {
    /* --- 1. Sequential probe + fallback + real agent pick + secret redaction --- */
    requested.length = 0;
    const r1 = await runResolve(env, ["reviewer", "--json"]);
    if (r1.code !== 0) {
      bad(`reviewer resolve failed, code=${r1.code}: ${r1.err}`);
    } else {
      const j = JSON.parse(r1.out);
      if (j.mode === "standalone") ok("standalone mode entered without host resolver");
      else bad(`unexpected mode: ${j.mode}`);
      if (j.tier === 1) ok("tier 0 429 fell back to tier 1");
      else bad(`did not fall back, tier=${j.tier}`);
      if (j.model === "claude-haiku-5-5") ok("selected healthy model claude-haiku-5-5");
      else bad(`wrong model: ${j.model}`);
      if (j.agent === "omz-reviewer-mock-b") ok("selected real read-declared agent omz-reviewer-mock-b (no Bash-only or fabricated name)");
      else bad(`unexpected agent: ${j.agent}`);
      if (j.gateway === "mock-b") ok("gateway defaults to providerId without author table (mock-b)");
      else bad(`wrong gateway: ${j.gateway}`);
      if (j.desc === "Fallback 1: simulated healthy Claude tier") ok("desc backfilled from config");
      else bad(`wrong desc: ${j.desc}`);
      if (j.probe?.ok === true) ok("probe passed evidence attached");
      else bad("missing probe ok evidence");
      const models = requested.map((r) => r.model);
      if (models[0] === "gpt-6.2-sol" && models[1] === "claude-haiku-5-5") {
        ok("probe order followed chain tiers");
      } else {
        bad(`unexpected probe order: ${JSON.stringify(models)}`);
      }
      if (!r1.out.includes("SYNTHETIC_SECRET_KEY") && !r1.err.includes("SYNTHETIC_SECRET_KEY")) {
        ok("no credentials leaked in stdout/stderr");
      } else {
        bad("credential leaked in output");
      }
    }

    /* --- 2. Pre-probe non-same-family filtering --- */
    requested.length = 0;
    const r2 = await runResolve(env, ["reviewer", "--against", "gpt-6.2-sol", "--json"]);
    if (r2.code !== 0) {
      bad(`non-same-family resolve failed, code=${r2.code}: ${r2.err}`);
    } else {
      const j = JSON.parse(r2.out);
      if (j.model === "claude-haiku-5-5") ok("non-same-family filter selected non-gpt model");
      else bad(`wrong model: ${j.model}`);
      const models = requested.map((r) => r.model);
      if (!models.some((m) => m.includes("gpt"))) ok("excluded same-family tier received zero probe requests");
      else bad(`excluded tier was probed: ${JSON.stringify(models)}`);
      if (Array.isArray(j.excluded_model_prefixes) && j.excluded_model_prefixes.length === 1) {
        ok("excluded_model_prefixes contains only same-family model");
      } else {
        bad(`unexpected excluded_model_prefixes: ${JSON.stringify(j.excluded_model_prefixes)}`);
      }
    }

    /* --- 3. Offline --print-exclusions --- */
    requested.length = 0;
    const r3 = await runResolve(env, ["reviewer", "--against", "gpt-6.2-sol", "--print-exclusions"]);
    if (r3.code === 0 && requested.length === 0) {
      const j = JSON.parse(r3.out);
      if (j.executorFamily === "gpt" && j.reviewerCandidates.length === 2) {
        ok("--print-exclusions emitted offline exclusion plan with 0 requests");
      } else {
        bad(`unexpected --print-exclusions output: ${JSON.stringify(j).slice(0, 200)}`);
      }
    } else {
      bad(`--print-exclusions failed, code=${r3.code}`);
    }

    /* --- 4. Missing real local agent or unknown-tools agent rejected with exit 2 --- */
    const rNoAgent = await runResolve(env, ["executor", "--json"]);
    const rUnknownTools = await runResolve(env, ["deep", "--json"]);
    if (rNoAgent.code === 2 && rUnknownTools.code === 2) {
      ok("missing local agent and unknown-tool agent rejected with exit 2 (no fabricated names)");
    } else {
      bad(`expected exit 2 for missing/unknown agent, got ${rNoAgent.code}/${rUnknownTools.code}`);
    }

    /* --- 5. Bare-name mode rejected with exit 2 --- */
    const rBare = await runResolve(env, ["planner"]);
    if (rBare.code === 2) {
      ok("legacy bare-name mode rejected with exit 2");
    } else {
      bad(`expected exit 2 for bare-name mode, got ${rBare.code}`);
    }

    /* --- 6. All tiers failing probe -> non-zero exit (1) --- */
    const failEnv = { ...env };
    const brokenProviders = {
      schemaVersion: 1,
      config: {
        providerConfigRules: {
          providerRules: [
            {
              providerId: "mock-a",
              providerName: "Mock A",
              config: { access: { type: "api-key", apiKey: "k" }, api: { baseUrl: "http://127.0.0.1:1/v1" } }
            },
            {
              providerId: "mock-b",
              providerName: "Mock B",
              config: { access: { type: "api-key", apiKey: "k" }, api: { baseUrl: "http://127.0.0.1:1/v1" } }
            }
          ]
        }
      }
    };
    const brokenPath = path.join(tmp, "provider_broken.json");
    fs.writeFileSync(brokenPath, JSON.stringify(brokenProviders, null, 2), "utf-8");
    failEnv.OMZ_PROVIDER_CONFIG = brokenPath;
    const r4 = await runResolve(failEnv, ["reviewer", "--json"]);
    if (r4.code === 1) ok("all tiers failing probe exits 1");
    else bad(`expected exit 1 on all-fail probe, got ${r4.code}`);

    /* --- 7. Invalid arguments & forged privilege flags rejected with exit 2 --- */
    const bad1 = await runResolve(env, ["reviewer", "--against", "--json"]);
    const bad2 = await runResolve(env, ["reviewer", "--against", "", "--json"]);
    const bad3 = await runResolve(env, ["reviewer", "--against", "no-such-agent-xyz", "--json"]);
    const bad4 = await runResolve(env, ["auditor", "--json"]);
    const bad5 = await runResolve(env, ["reviewer", "--json", "--context", "{}"]);
    const bad6 = await runResolve(env, ["reviewer", "--json", "--confirm-host-context"]);
    if (
      bad1.code === 2 &&
      bad2.code === 2 &&
      bad3.code === 2 &&
      bad4.code === 2 &&
      bad5.code === 2 &&
      bad6.code === 2
    ) {
      ok("invalid arguments and forged privilege flags exit 2");
    } else {
      bad(`expected exit 2, got ${bad1.code}/${bad2.code}/${bad3.code}/${bad4.code}/${bad5.code}/${bad6.code}`);
    }
  } finally {
    mock.server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log("================================================");
  console.log(`SUMMARY: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
