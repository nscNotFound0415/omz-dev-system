import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  ERROR_CODES,
  canonicalBytes,
  createDefaultPolicy,
  parseDocument,
  sha256Hex,
  validate
} from "../scripts/lib/routing_contract.mjs";
import { PROVIDER_TO_GATEWAY, getFamily } from "../scripts/lib/families.mjs";
import { ROLE_KEYS, parseWritable, roleTiers } from "../scripts/lib/host.mjs";
import { pickAgent } from "../scripts/lib/identity.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "scripts", "local_routing.mjs");
const RESOLVE_MJS = path.join(REPO_ROOT, "scripts", "resolve_role.mjs");
const RESOLVE_SH = path.join(REPO_ROOT, "scripts", "resolve_role.sh");
const MATERIALIZE_MJS = path.join(REPO_ROOT, "scripts", "materialize_agents.mjs");
const INSTALL_SH = path.join(REPO_ROOT, "scripts", "install.sh");
const VERIFY_SH = path.join(REPO_ROOT, "scripts", "verify_benchmarks.sh");

function runChild(command, args, { cwd = REPO_ROOT, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"]
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.on("data", (c) => stdoutChunks.push(c));
    child.stderr.on("data", (c) => stderrChunks.push(c));
    child.on("error", reject);
    child.on("close", (code, signal) => {
      resolve({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8")
      });
    });
  });
}

function runCli(args, options = {}) {
  return runChild(process.execPath, [CLI_PATH, ...args], options);
}

function makeEvidence(id, sourceRef, subjectRef, assertion, assurance = "declared") {
  return {
    id,
    sourceRef,
    subjectRef,
    assertion,
    valueHash: sha256Hex({ id, subjectRef, assertion }),
    assurance
  };
}

function buildMultiTierFixture() {
  const srcId = "src-cli-fixture";
  const inventory = validate("inventory", {
    kind: "inventory",
    schemaVersion: 1,
    sources: [{ id: srcId, adapter: "generic-manifest", version: "1.0.0", label: "CLI Fixture" }],
    models: [
      {
        id: "prov-a/gpt-plan-0",
        providerId: "prov-a",
        modelId: "gpt-plan-0",
        poolRef: "pool-a",
        family: "gpt",
        capability: 5,
        cost: 2,
        capacity: 4,
        evidenceRefs: ["ev-1"]
      },
      {
        id: "prov-a2/gpt-plan-1",
        providerId: "prov-a2",
        modelId: "gpt-plan-1",
        poolRef: "pool-a2",
        family: "gpt",
        capability: 4,
        cost: 2,
        capacity: 4,
        evidenceRefs: ["ev-2"]
      },
      {
        id: "prov-b/deepseek-plan-2",
        providerId: "prov-b",
        modelId: "deepseek-plan-2",
        poolRef: "pool-b",
        family: "deepseek",
        capability: 3,
        cost: 2,
        capacity: 4,
        evidenceRefs: ["ev-3"]
      },
      {
        id: "prov-e/minimax-exec",
        providerId: "prov-e",
        modelId: "minimax-exec",
        poolRef: "pool-e",
        family: "minimax",
        capability: 4,
        cost: 1,
        capacity: 5,
        evidenceRefs: ["ev-4"]
      },
      {
        id: "prov-d/gemini-deep",
        providerId: "prov-d",
        modelId: "gemini-deep",
        poolRef: "pool-d",
        family: "gemini",
        capability: 5,
        cost: 3,
        capacity: 4,
        evidenceRefs: ["ev-5"]
      },
      {
        id: "prov-r/claude-rev",
        providerId: "prov-r",
        modelId: "claude-rev",
        poolRef: "pool-r",
        family: "claude",
        capability: 5,
        cost: 3,
        capacity: 4,
        evidenceRefs: ["ev-6"]
      }
    ],
    agents: [
      {
        id: "omz-planner-0",
        name: "omz-planner-0",
        modelRef: "prov-a/gpt-plan-0",
        roles: ["planner"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-1"]
      },
      {
        id: "omz-planner-1",
        name: "omz-planner-1",
        modelRef: "prov-a2/gpt-plan-1",
        roles: ["planner"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-2"]
      },
      {
        id: "omz-planner-2",
        name: "omz-planner-2",
        modelRef: "prov-b/deepseek-plan-2",
        roles: ["planner"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-3"]
      },
      {
        id: "omz-executor-0",
        name: "omz-executor-0",
        modelRef: "prov-e/minimax-exec",
        roles: ["executor"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-4"]
      },
      {
        id: "omz-deep-0",
        name: "omz-deep-0",
        modelRef: "prov-d/gemini-deep",
        roles: ["deep"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-5"]
      },
      {
        id: "omz-reviewer-0",
        name: "omz-reviewer-0",
        modelRef: "prov-r/claude-rev",
        roles: ["reviewer"],
        roleSource: "explicit",
        tools: ["Read"],
        declaredAccess: "read-declared",
        evidenceRefs: ["ev-6"]
      }
    ],
    pools: [
      {
        id: "pool-a",
        grants: [{ effect: "allow", roles: ["planner"], modelRefs: ["prov-a/gpt-plan-0"], evidenceRefs: ["ev-1"] }]
      },
      {
        id: "pool-a2",
        grants: [{ effect: "allow", roles: ["planner"], modelRefs: ["prov-a2/gpt-plan-1"], evidenceRefs: ["ev-2"] }]
      },
      {
        id: "pool-b",
        grants: [{ effect: "allow", roles: ["planner"], modelRefs: ["prov-b/deepseek-plan-2"], evidenceRefs: ["ev-3"] }]
      },
      {
        id: "pool-e",
        grants: [{ effect: "allow", roles: ["executor"], modelRefs: ["prov-e/minimax-exec"], evidenceRefs: ["ev-4"] }]
      },
      {
        id: "pool-d",
        grants: [{ effect: "allow", roles: ["deep"], modelRefs: ["prov-d/gemini-deep"], evidenceRefs: ["ev-5"] }]
      },
      {
        id: "pool-r",
        grants: [{ effect: "allow", roles: ["reviewer"], modelRefs: ["prov-r/claude-rev"], evidenceRefs: ["ev-6"] }]
      }
    ],
    evidence: [
      makeEvidence("ev-1", srcId, "prov-a/gpt-plan-0", "pool"),
      makeEvidence("ev-2", srcId, "prov-a2/gpt-plan-1", "pool"),
      makeEvidence("ev-3", srcId, "prov-b/deepseek-plan-2", "pool"),
      makeEvidence("ev-4", srcId, "prov-e/minimax-exec", "pool"),
      makeEvidence("ev-5", srcId, "prov-d/gemini-deep", "pool"),
      makeEvidence("ev-6", srcId, "prov-r/claude-rev", "pool")
    ],
    diagnostics: []
  });

  const policy = createDefaultPolicy();
  const plan = validate("plan", {
    kind: "plan",
    schemaVersion: 1,
    algorithmVersion: 1,
    inventoryHash: sha256Hex(inventory),
    policyHash: sha256Hex(policy),
    chainId: "chain-cli-test",
    tiers: {
      planner: [
        { modelRef: "prov-a/gpt-plan-0", agentRef: "omz-planner-0", poolRef: "pool-a" },
        { modelRef: "prov-a2/gpt-plan-1", agentRef: "omz-planner-1", poolRef: "pool-a2" },
        { modelRef: "prov-b/deepseek-plan-2", agentRef: "omz-planner-2", poolRef: "pool-b" }
      ],
      executor: [{ modelRef: "prov-e/minimax-exec", agentRef: "omz-executor-0", poolRef: "pool-e" }],
      deep: [{ modelRef: "prov-d/gemini-deep", agentRef: "omz-deep-0", poolRef: "pool-d" }],
      reviewer: [{ modelRef: "prov-r/claude-rev", agentRef: "omz-reviewer-0", poolRef: "pool-r" }]
    },
    staticEligible: true,
    degraded: false,
    poolCompliant: true,
    distinctPrimaryPools: 4,
    missingPools: 0,
    excluded: []
  });

  return { inventory, policy, plan };
}

function startCustomLoopbackServer(handler) {
  const requests = [];
  // requestStarts 在 HTTP 请求头到达时即计数，与客户端是否提前中止无关。
  // 用于证明「请求确实发出过」这类断言，避免超时用例依赖请求体是否读完的竞态。
  let requestStarts = 0;
  const server = http.createServer((req, res) => {
    requestStarts += 1;
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let body = null;
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = null;
      }
      const entry = {
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        body
      };
      requests.push(entry);
      handler(entry, res);
    });
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        requests,
        getRequestStarts: () => requestStarts,
        close: () => new Promise((r) => server.close(() => r()))
      });
    });
  });
}

test("E1: CLI surface (discover, generate, validate, resolve), canonical stdout, BOM handling, and exit codes 0/2/3/4/5", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omz-cli-e1-"));
  try {
    const zcodeRoot = path.join(tmpRoot, "zcode");
    const agentsDir = path.join(zcodeRoot, "agents");
    const v2Dir = path.join(zcodeRoot, "v2");
    fs.mkdirSync(agentsDir, { recursive: true });
    fs.mkdirSync(v2Dir, { recursive: true });

    fs.writeFileSync(
      path.join(agentsDir, "openspec-executor-local.md"),
      "---\nname: openspec-executor-local\nmodel: local-prov/model-a\ntools: [Read, Bash, Write, Edit]\n---\nBody\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(v2Dir, "provider_config.json"),
      JSON.stringify({
        config: {
          providerConfigRules: [
            { providerId: "local-prov", config: { access: { apiKey: "SYNTHETIC_SECRET_E1" }, api: { baseUrl: "https://example.invalid" } } }
          ]
        }
      }),
      "utf8"
    );

    // 1. discover --adapter zcode
    const disc = await runCli(["discover", "--adapter", "zcode", "--root", zcodeRoot, "--allow-metadata-projection"]);
    assert.equal(disc.code, 0);
    assert.equal(disc.stderr, "");
    const discResult = parseDocument(disc.stdout, "result");
    assert.equal(discResult.ok, true);
    assert.equal(disc.stdout, Buffer.concat([canonicalBytes(discResult), Buffer.from("\n", "utf8")]).toString("utf8"));
    assert.equal(disc.stdout.includes("SYNTHETIC_SECRET_E1"), false);

    // 2. discover --adapter zcode error exit 5 (missing root & corrupt provider_config with partialInventory)
    const missingDisc = await runCli(["discover", "--adapter", "zcode", "--root", path.join(tmpRoot, "no-such-root")]);
    assert.equal(missingDisc.code, 5);
    assert.equal(parseDocument(missingDisc.stdout, "result").ok, false);

    fs.writeFileSync(path.join(v2Dir, "provider_config.json"), JSON.stringify({ config: { providerConfigRules: { unknown: 1 } } }), "utf8");
    const corruptDisc = await runCli(["discover", "--adapter", "zcode", "--root", zcodeRoot, "--allow-metadata-projection"]);
    assert.equal(corruptDisc.code, 5);
    const corruptRes = parseDocument(corruptDisc.stdout, "result");
    assert.equal(corruptRes.ok, false);
    assert.equal(corruptRes.data?.kind, "inventory");
    assert.equal(corruptRes.data?.agents?.length, 1);

    // Symlink escaping root -> exit 5
    if (process.platform !== "win32") {
      const outsideFile = path.join(tmpRoot, "outside.md");
      fs.writeFileSync(outsideFile, "---\nname: outside\nmodel: p/m\n---\n", "utf8");
      fs.symlinkSync(outsideFile, path.join(agentsDir, "escape.md"));
      const symDisc = await runCli(["discover", "--adapter", "zcode", "--root", zcodeRoot]);
      assert.equal(symDisc.code, 5);
      assert.ok(symDisc.stderr.includes(ERROR_CODES.PATH_OUTSIDE_ROOT));
      fs.unlinkSync(path.join(agentsDir, "escape.md"));
    }

    // 3. discover --adapter manifest rejects zcode/local-metadata
    const badManifestPath = path.join(tmpRoot, "bad-manifest.json");
    fs.writeFileSync(
      badManifestPath,
      JSON.stringify({
        kind: "manifest",
        schemaVersion: 1,
        sources: [{ id: "s1", adapter: "zcode", version: "1", label: "bad" }],
        models: [],
        agents: [],
        pools: [],
        evidence: [],
        diagnostics: []
      }),
      "utf8"
    );
    const badManifestRes = await runCli(["discover", "--adapter", "manifest", "--input", badManifestPath]);
    assert.equal(badManifestRes.code, 2);

    // 4. generate with BOM policy (partial defaults merged) & --existing-chain
    const { inventory, policy, plan } = buildMultiTierFixture();
    const invPath = path.join(tmpRoot, "inv.json");
    const partialPolPath = path.join(tmpRoot, "partial-pol.json");
    const planPath = path.join(tmpRoot, "plan.json");
    const legacyChainPath = path.join(tmpRoot, "legacy.json");
    fs.writeFileSync(invPath, JSON.stringify(inventory), "utf8");
    fs.writeFileSync(partialPolPath, "\uFEFF" + JSON.stringify({ kind: "policy", schemaVersion: 1, minimum: { planner: 1 } }), "utf8");
    fs.writeFileSync(planPath, JSON.stringify(plan), "utf8");
    fs.writeFileSync(
      legacyChainPath,
      JSON.stringify({
        schemaVersion: 2,
        activeChain: "core",
        chains: {
          core: {
            models: {
              planner: { primary: { provider: "prov-b", model: "deepseek-plan-2" }, fallbacks: [] },
              executor_pool: [{ provider: "prov-e", model: "minimax-exec" }],
              deep_pool: [{ provider: "prov-d", model: "gemini-deep" }],
              reviewer: { primary: { provider: "prov-r", model: "claude-rev" }, fallbacks: [] }
            }
          }
        }
      }),
      "utf8"
    );

    const genRes = await runCli(["generate", "--inventory", invPath, "--policy", partialPolPath, "--existing-chain", legacyChainPath]);
    assert.equal(genRes.code, 0);
    const genParsed = parseDocument(genRes.stdout, "result");
    assert.equal(genParsed.ok, true);
    assert.equal(genParsed.data.tiers.planner[0].modelRef, "prov-b/deepseek-plan-2");

    // 5. validate --require-static-eligible (0 on eligible, 3 on ineligible)
    const fullPolPath = path.join(tmpRoot, "full-pol.json");
    fs.writeFileSync(fullPolPath, JSON.stringify(policy), "utf8");
    const valOk = await runCli(["validate", "--inventory", invPath, "--policy", fullPolPath, "--plan", planPath, "--require-static-eligible"]);
    assert.equal(valOk.code, 0);

    const rawInvPath = path.join(tmpRoot, "raw-inv.json");
    fs.writeFileSync(rawInvPath, JSON.stringify(discResult.data), "utf8");
    const rawGen = await runCli(["generate", "--inventory", rawInvPath]);
    assert.equal(rawGen.code, 0);
    const rawPlanPath = path.join(tmpRoot, "raw-plan.json");
    fs.writeFileSync(rawPlanPath, JSON.stringify(parseDocument(rawGen.stdout, "result").data), "utf8");

    const valFail = await runCli(["validate", "--inventory", rawInvPath, "--policy", fullPolPath, "--plan", rawPlanPath, "--require-static-eligible"]);
    assert.equal(valFail.code, 3);
    assert.ok(valFail.stderr.includes(ERROR_CODES.STATIC_REQUIREMENT_FAILED));

    // 6. resolve offline (0) & empty role tiers (4) & --require-reviewer-check (3)
    const resOk = await runCli(["resolve", "--role", "planner", "--inventory", invPath, "--policy", fullPolPath, "--plan", planPath]);
    assert.equal(resOk.code, 0);
    const advOk = parseDocument(resOk.stdout, "result").data;
    assert.equal(advOk.dispatchable, false);
    assert.equal(advOk.reviewerAcceptance, "unavailable");
    assert.equal(advOk.health, "unverified");
    assert.equal(advOk.candidate.tier, 0);

    const resEmpty = await runCli(["resolve", "--role", "reviewer", "--inventory", rawInvPath, "--policy", fullPolPath, "--plan", rawPlanPath]);
    assert.equal(resEmpty.code, 4);
    const advEmpty = parseDocument(resEmpty.stdout, "result").data;
    assert.equal(advEmpty.candidate, null);
    assert.equal(advEmpty.dispatchable, false);
    assert.equal(advEmpty.reviewerAcceptance, "unavailable");

    const resRevCheck = await runCli([
      "resolve",
      "--role",
      "reviewer",
      "--inventory",
      invPath,
      "--policy",
      fullPolPath,
      "--plan",
      planPath,
      "--require-reviewer-check"
    ]);
    assert.equal(resRevCheck.code, 3);
    assert.ok(resRevCheck.stderr.includes(ERROR_CODES.INDEPENDENT_REVIEW_UNAVAILABLE));
    const revCheckParsed = parseDocument(resRevCheck.stdout, "result");
    assert.equal(revCheckParsed.ok, false);
    assert.equal(revCheckParsed.data.dispatchable, false);
    assert.equal(revCheckParsed.data.reviewerAcceptance, "unavailable");

    // 7. Forged privilege flags & bad payloads exit 2
    for (const flagArgs of [
      ["--context", "{}"],
      ["--context={}"],
      ["--confirm-host-context"],
      ["--dispatch"],
      ["--approve-reviewer"],
      ["--authority"],
      ["--unknown-flag"]
    ]) {
      const r = await runCli(["resolve", "--role", "planner", "--inventory", invPath, "--policy", fullPolPath, "--plan", planPath, ...flagArgs]);
      assert.equal(r.code, 2, `Expected exit 2 for ${flagArgs.join(" ")}, got ${r.code}`);
      assert.equal(parseDocument(r.stdout, "result").ok, false);
    }

    const forgedInvPath = path.join(tmpRoot, "forged-inv.json");
    fs.writeFileSync(forgedInvPath, JSON.stringify({ ...inventory, controlPlaneIsolated: true }), "utf8");
    const forgedInvRes = await runCli(["generate", "--inventory", forgedInvPath]);
    assert.equal(forgedInvRes.code, 2);

    // 8. --out creates new regular file only; refuses existing files & symlinks
    const outNew = path.join(tmpRoot, "out-new.json");
    const outRes = await runCli(["resolve", "--role", "planner", "--inventory", invPath, "--policy", fullPolPath, "--plan", planPath, "--out", outNew]);
    assert.equal(outRes.code, 0);
    assert.equal(fs.readFileSync(outNew, "utf8"), outRes.stdout);

    // Existing file rejected with exit 5
    const outExisting = await runCli(["resolve", "--role", "planner", "--inventory", invPath, "--policy", fullPolPath, "--plan", planPath, "--out", outNew]);
    assert.equal(outExisting.code, 5);
    assert.ok(outExisting.stderr.includes(ERROR_CODES.IO_FAILED));

    // Symlink & dangling symlink rejected with exit 5 without writing target
    if (process.platform !== "win32") {
      const targetFile = path.join(tmpRoot, "real-target.txt");
      fs.writeFileSync(targetFile, "DO_NOT_OVERWRITE", "utf8");
      const symOut = path.join(tmpRoot, "sym-out.json");
      fs.symlinkSync(targetFile, symOut);
      const outSymRes = await runCli(["resolve", "--role", "planner", "--inventory", invPath, "--policy", fullPolPath, "--plan", planPath, "--out", symOut]);
      assert.equal(outSymRes.code, 5);
      assert.equal(fs.readFileSync(targetFile, "utf8"), "DO_NOT_OVERWRITE");

      const danglingSym = path.join(tmpRoot, "dangling-out.json");
      fs.symlinkSync(path.join(tmpRoot, "nonexistent-target.json"), danglingSym);
      const outDangling = await runCli(["resolve", "--role", "planner", "--inventory", invPath, "--policy", fullPolPath, "--plan", planPath, "--out", danglingSym]);
      assert.equal(outDangling.code, 5);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("E2: controlled loopback probe, auth header, sequential fallback, 401 pool-skip, redirects, 64KiB limit, and budget exhaustion", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omz-cli-e2-"));
  const { inventory, policy, plan } = buildMultiTierFixture();
  const invPath = path.join(tmpRoot, "inv.json");
  const polPath = path.join(tmpRoot, "pol.json");
  const planPath = path.join(tmpRoot, "plan.json");
  fs.writeFileSync(invPath, JSON.stringify(inventory), "utf8");
  fs.writeFileSync(polPath, JSON.stringify(policy), "utf8");
  fs.writeFileSync(planPath, JSON.stringify(plan), "utf8");

  const SECRET_TOKEN = "SYNTHETIC_PROBE_BEARER_SECRET_E2";
  const BODY_SENTINEL = "UPSTREAM_RAW_BODY_SENTINEL_DO_NOT_LEAK";

  let mode = "429-then-ok";
  const server = await startCustomLoopbackServer((req, res) => {
    const model = req.body?.model;
    if (mode === "429-then-ok") {
      if (model === "gpt-plan-0") {
        res.writeHead(429, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: BODY_SENTINEL } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }));
      return;
    }
    if (mode === "401-pool-skip") {
      if (model === "gpt-plan-0") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: BODY_SENTINEL }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }));
      return;
    }
    if (mode === "invalid-200-then-redirect-then-oversize") {
      if (model === "gpt-plan-0") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "" } }] }));
        return;
      }
      if (model === "gpt-plan-1") {
        res.writeHead(302, { location: `http://127.0.0.1:${new URL(server.baseUrl).port}/v1/redirected` });
        res.end();
        return;
      }
      if (model === "deepseek-plan-2") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "x".repeat(70 * 1024) } }] }));
        return;
      }
    }
    if (mode === "timeout") {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ choices: [{ message: { content: "late" } }] }));
        }
      }, 2000);
      return;
    }
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: BODY_SENTINEL }));
  });

  try {
    const probeCfgPath = path.join(tmpRoot, "probe-cfg.json");
    const writeProbeCfg = (overrides = {}) => {
      const cfg = {
        kind: "probe-config",
        schemaVersion: 1,
        targets: [
          { providerId: "prov-a", baseUrl: server.baseUrl, credentialEnv: "OMZ_TEST_PROBE_SECRET" },
          { providerId: "prov-a2", baseUrl: server.baseUrl, credentialEnv: "OMZ_TEST_PROBE_SECRET" },
          { providerId: "prov-b", baseUrl: server.baseUrl, credentialEnv: "OMZ_TEST_PROBE_SECRET" }
        ],
        timeoutMs: 2000,
        maxAttempts: 6,
        maxOutputTokens: 16,
        ...overrides
      };
      fs.writeFileSync(probeCfgPath, JSON.stringify(cfg), "utf8");
    };

    writeProbeCfg();

    // 1. Missing any of the 3 required probe flags exits 2 with zero network requests
    for (const partialProbeArgs of [
      ["--probe"],
      ["--allow-network"],
      ["--probe-config", probeCfgPath],
      ["--probe", "--allow-network"],
      ["--probe", "--probe-config", probeCfgPath],
      ["--allow-network", "--probe-config", probeCfgPath]
    ]) {
      const r = await runCli([
        "resolve",
        "--role",
        "planner",
        "--inventory",
        invPath,
        "--policy",
        polPath,
        "--plan",
        planPath,
        ...partialProbeArgs
      ]);
      assert.equal(r.code, 2, `Partial probe flags must exit 2: ${partialProbeArgs.join(" ")}`);
    }
    assert.equal(server.requests.length, 0);

    // 2. Rejects unsafe URLs (remote http, userinfo, query, fragment) with exit 2
    for (const badUrl of [
      "http://example.invalid/v1",
      "https://user:pass@example.invalid/v1",
      "https://example.invalid/v1?x=1",
      "https://example.invalid/v1#frag"
    ]) {
      writeProbeCfg({ targets: [{ providerId: "prov-a", baseUrl: badUrl, credentialEnv: null }] });
      const r = await runCli([
        "resolve",
        "--role",
        "planner",
        "--inventory",
        invPath,
        "--policy",
        polPath,
        "--plan",
        planPath,
        "--probe",
        "--allow-network",
        "--probe-config",
        probeCfgPath
      ]);
      assert.equal(r.code, 2, `Bad probe URL must exit 2: ${badUrl}`);
    }
    assert.equal(server.requests.length, 0);

    // 3. 429 on tier 0 -> sequential fallback to tier 1; checks OpenAI payload, auth header, secret redaction, dispatchable=false
    writeProbeCfg();
    mode = "429-then-ok";
    server.requests.length = 0;
    const r429 = await runCli(
      [
        "resolve",
        "--role",
        "planner",
        "--inventory",
        invPath,
        "--policy",
        polPath,
        "--plan",
        planPath,
        "--probe",
        "--allow-network",
        "--probe-config",
        probeCfgPath
      ],
      { env: { OMZ_TEST_PROBE_SECRET: SECRET_TOKEN } }
    );
    assert.equal(r429.code, 0);
    assert.equal(r429.stdout.includes(SECRET_TOKEN), false);
    assert.equal(r429.stderr.includes(SECRET_TOKEN), false);
    assert.equal(r429.stdout.includes(BODY_SENTINEL), false);
    assert.equal(r429.stderr.includes(BODY_SENTINEL), false);

    assert.equal(server.requests.length, 2);
    assert.equal(server.requests[0].headers.authorization, `Bearer ${SECRET_TOKEN}`);
    assert.deepEqual(server.requests[0].body, {
      model: "gpt-plan-0",
      messages: [{ role: "user", content: "ok" }],
      stream: false,
      max_tokens: 16
    });
    assert.equal(server.requests[1].body.model, "gpt-plan-1");

    const parsed429 = parseDocument(r429.stdout, "result");
    assert.equal(parsed429.ok, true);
    assert.deepEqual(parsed429.attempts, [
      { role: "planner", tier: 0, outcome: "model-failed" },
      { role: "planner", tier: 1, outcome: "success" }
    ]);
    assert.equal(parsed429.data.health, "passed");
    assert.equal(parsed429.data.dispatchable, false);
    assert.equal(parsed429.data.reviewerAcceptance, "unavailable");
    assert.equal(parsed429.data.candidate.tier, 1);

    // 4. 401 on shared pool skips remaining tiers in same pool
    const sharedPlan = validate("plan", {
      ...plan,
      tiers: {
        ...plan.tiers,
        planner: [
          { modelRef: "prov-a/gpt-plan-0", agentRef: "omz-planner-0", poolRef: "pool-a" },
          { modelRef: "prov-a2/gpt-plan-1", agentRef: "omz-planner-1", poolRef: "pool-a" },
          { modelRef: "prov-b/deepseek-plan-2", agentRef: "omz-planner-2", poolRef: "pool-b" }
        ]
      }
    });
    const sharedPlanPath = path.join(tmpRoot, "shared-plan.json");
    fs.writeFileSync(sharedPlanPath, JSON.stringify(sharedPlan), "utf8");

    mode = "401-pool-skip";
    server.requests.length = 0;
    const r401 = await runCli(
      [
        "resolve",
        "--role",
        "planner",
        "--inventory",
        invPath,
        "--policy",
        polPath,
        "--plan",
        sharedPlanPath,
        "--probe",
        "--allow-network",
        "--probe-config",
        probeCfgPath
      ],
      { env: { OMZ_TEST_PROBE_SECRET: SECRET_TOKEN } }
    );
    assert.equal(r401.code, 0);
    // Tier 1 in pool-a must be skipped completely!
    assert.deepEqual(
      server.requests.map((r) => r.body.model),
      ["gpt-plan-0", "deepseek-plan-2"]
    );
    const parsed401 = parseDocument(r401.stdout, "result");
    assert.equal(parsed401.data.candidate.tier, 2);
    assert.equal(parsed401.data.dispatchable, false);

    // 5. Invalid 200 + 302 redirect (not followed!) + >64KiB response -> all fail -> exit 4 CHAIN_EXHAUSTED
    mode = "invalid-200-then-redirect-then-oversize";
    server.requests.length = 0;
    const rExhaust = await runCli([
      "resolve",
      "--role",
      "planner",
      "--inventory",
      invPath,
      "--policy",
      polPath,
      "--plan",
      planPath,
      "--probe",
      "--allow-network",
      "--probe-config",
      probeCfgPath
    ]);
    assert.equal(rExhaust.code, 4);
    assert.ok(rExhaust.stderr.includes(ERROR_CODES.CHAIN_EXHAUSTED));
    // Verify redirect target was NEVER requested (3 total requests, 1 per tier)
    assert.equal(server.requests.length, 3);
    assert.equal(server.requests.some((r) => r.url.includes("redirected")), false);
    const parsedExhaust = parseDocument(rExhaust.stdout, "result");
    assert.equal(parsedExhaust.ok, false);
    assert.equal(parsedExhaust.data.candidate, null);
    assert.equal(parsedExhaust.data.health, "failed");
    assert.equal(parsedExhaust.data.dispatchable, false);

    // 6. Timeout + maxAttempts budget exhaustion -> exit 4 PROBE_BUDGET_EXHAUSTED
    // 超时预算取 800ms：远大于进程启动与连接抖动（实测 130~190ms），
    // 服务端延迟 2000ms 保证客户端在请求体送达后才中止，断言与调度时序解耦。
    mode = "timeout";
    writeProbeCfg({ timeoutMs: 800, maxAttempts: 1 });
    server.requests.length = 0;
    const startsBefore = server.getRequestStarts();
    const rBudget = await runCli([
      "resolve",
      "--role",
      "planner",
      "--inventory",
      invPath,
      "--policy",
      polPath,
      "--plan",
      planPath,
      "--probe",
      "--allow-network",
      "--probe-config",
      probeCfgPath
    ]);
    assert.equal(rBudget.code, 4);
    assert.ok(rBudget.stderr.includes(ERROR_CODES.PROBE_BUDGET_EXHAUSTED));
    // 请求确实发出过：用 headers 到达计数（与客户端提前中止无关）
    assert.equal(server.getRequestStarts() - startsBefore, 1);
    const parsedBudget = parseDocument(rBudget.stdout, "result");
    assert.deepEqual(parsedBudget.attempts, [{ role: "planner", tier: 0, outcome: "timeout" }]);
    assert.equal(parsedBudget.data.candidate, null);
    assert.equal(parsedBudget.data.health, "failed");
    assert.equal(parsedBudget.data.dispatchable, false);
  } finally {
    await server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("E3: zero default network/config writes, secret redaction, legacy wrapper & safety defaults", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omz-cli-e3-"));
  const trapServer = await startCustomLoopbackServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
  });

  try {
    const fakeHome = path.join(tmpRoot, "nonexistent-home");
    const { inventory, policy, plan } = buildMultiTierFixture();
    const invPath = path.join(tmpRoot, "inv.json");
    const polPath = path.join(tmpRoot, "pol.json");
    const planPath = path.join(tmpRoot, "plan.json");
    fs.writeFileSync(invPath, JSON.stringify(inventory), "utf8");
    fs.writeFileSync(polPath, JSON.stringify(policy), "utf8");
    fs.writeFileSync(planPath, JSON.stringify(plan), "utf8");

    // 1. Default CLI commands make zero network calls & zero writes to HOME
    const env = {
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      HTTP_PROXY: trapServer.baseUrl,
      HTTPS_PROXY: trapServer.baseUrl
    };
    assert.equal((await runCli(["generate", "--inventory", invPath, "--policy", polPath], { env })).code, 0);
    assert.equal((await runCli(["validate", "--inventory", invPath, "--policy", polPath, "--plan", planPath], { env })).code, 0);
    assert.equal((await runCli(["resolve", "--role", "planner", "--inventory", invPath, "--policy", polPath, "--plan", planPath], { env })).code, 0);
    assert.equal(trapServer.requests.length, 0);
    assert.equal(fs.existsSync(fakeHome), false);

    // 2. Unit assertions on refactored host.mjs, families.mjs, identity.mjs
    assert.equal(Object.keys(PROVIDER_TO_GATEWAY).length, 0);
    assert.equal(getFamily("antigravity-gemini/claude-sonnet-4-6"), "claude");
    assert.deepEqual(ROLE_KEYS, {
      planner: "planner",
      executor: "executor_pool",
      deep: "deep_pool",
      reviewer: "reviewer"
    });
    assert.equal(roleTiers({ executor_pool: [{ provider: "p", model: "m" }] }, "executor").length, 1);

    // Bash-only is NOT read-only (`parseWritable` never returns false for Bash), unknown returns null
    assert.equal(parseWritable("---\ntools: [Read, Bash]\n---\n"), true);
    assert.equal(parseWritable("---\ntools: [Read]\n---\n"), false);
    assert.equal(parseWritable("---\ntools: [CustomTool]\n---\n"), null);

    // pickAgent rejects unknown permissions and never fabricates missing agents
    assert.equal(
      pickAgent([{ name: "omz-reviewer-x", model: "p/m", declaredAccess: "unknown", writable: null }], "reviewer", "p", "m"),
      null
    );
    assert.equal(
      pickAgent([{ name: "omz-reviewer-bash", model: "p/m", declaredAccess: "shell-capable", writable: true }], "reviewer", "p", "m"),
      null
    );
    assert.equal(
      pickAgent([{ name: "omz-reviewer-ro", model: "p/m", declaredAccess: "read-declared", writable: false }], "reviewer", "p", "m"),
      "omz-reviewer-ro"
    );
    assert.equal(pickAgent([], "planner", "p", "m"), null);

    // 3. Legacy resolve_role.mjs bare-name mode exits 2, missing real agent exits 2, JSON/non-zero passthrough works
    const bareRes = await runChild(process.execPath, [RESOLVE_MJS, "planner"], { env });
    assert.equal(bareRes.code, 2);

    const legacyRoot = path.join(tmpRoot, "legacy-root");
    const omzDir = path.join(legacyRoot, ".omz");
    const zcodeAgentsDir = path.join(legacyRoot, ".zcode", "agents");
    fs.mkdirSync(omzDir, { recursive: true });
    fs.mkdirSync(zcodeAgentsDir, { recursive: true });

    const legacyCfgPath = path.join(omzDir, "config.json");
    fs.writeFileSync(
      legacyCfgPath,
      JSON.stringify({
        schemaVersion: 2,
        activeChain: "main",
        chains: {
          main: {
            models: {
              planner: { primary: { provider: "mock-p", model: "gpt-p", pool: "pool-p" }, fallbacks: [] },
              executor_pool: [{ provider: "mock-e", model: "minimax-e", pool: "pool-e" }],
              deep_pool: [{ provider: "mock-d", model: "gemini-d", pool: "pool-d" }],
              reviewer: { primary: { provider: "mock-r", model: "claude-r", pool: "pool-r" }, fallbacks: [] }
            }
          }
        }
      }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(zcodeAgentsDir, "omz-planner-real.md"),
      "---\nname: omz-planner-real\nmodel: mock-p/gpt-p\ntools: [Read, Write, Edit]\n---\n",
      "utf8"
    );
    const provCfgPath = path.join(legacyRoot, "provider_config.json");
    fs.writeFileSync(
      provCfgPath,
      JSON.stringify({
        config: {
          providerConfigRules: [
            { providerId: "mock-p", config: { access: { apiKey: "LEGACY_SECRET" }, api: { baseUrl: trapServer.baseUrl } } }
          ]
        }
      }),
      "utf8"
    );

    const legacyEnv = {
      HOME: legacyRoot,
      USERPROFILE: legacyRoot,
      OMZ_CONFIG: legacyCfgPath,
      OMZ_HOST_ROOT: legacyRoot,
      OMZ_PROVIDER_CONFIG: provCfgPath
    };

    // Planner has real local agent -> resolves via trapServer without leaking LEGACY_SECRET
    const legPlanRes = await runChild(process.execPath, [RESOLVE_MJS, "planner", "--json"], { env: legacyEnv });
    assert.equal(legPlanRes.code, 0);
    assert.equal(legPlanRes.stdout.includes("LEGACY_SECRET"), false);
    const legPlanJson = JSON.parse(legPlanRes.stdout);
    assert.equal(legPlanJson.agent, "omz-planner-real");

    // Executor has NO real local agent -> exits 2 (no fabricated name!)
    const legExecNoAgent = await runChild(process.execPath, [RESOLVE_MJS, "executor", "--json"], { env: legacyEnv });
    assert.equal(legExecNoAgent.code, 2);
    assert.equal(JSON.parse(legExecNoAgent.stdout).agent, null);

    // 4. materialize_agents.mjs outputs drafts only and never touches ~/.zcode
    const matRes = await runChild(process.execPath, [MATERIALIZE_MJS], { env: legacyEnv });
    assert.equal(matRes.code, 0);
    assert.ok(matRes.stdout.includes("DRAFT"));
    assert.equal(fs.existsSync(path.join(zcodeAgentsDir, "executor-mock-e-minimax-e.md")), false);

    // 5. POSIX shell wrappers (resolve_role.sh, install.sh default dry-run, verify_benchmarks.sh offline)
    if (process.platform !== "win32") {
      const shBare = await runChild("bash", [RESOLVE_SH, "planner"], { env: legacyEnv });
      assert.equal(shBare.code, 2);

      const shJson = await runChild("bash", [RESOLVE_SH, "planner", "--json"], { env: legacyEnv });
      assert.equal(shJson.code, 0);
      assert.equal(JSON.parse(shJson.stdout).agent, "omz-planner-real");

      const neverSkillsDir = path.join(tmpRoot, "never-created-skills");
      const instDry = await runChild("bash", [INSTALL_SH], {
        env: { HOME: fakeHome, ZCODE_SKILLS_DIR: neverSkillsDir }
      });
      assert.equal(instDry.code, 0);
      assert.equal(fs.existsSync(neverSkillsDir), false);

      const verOffline = await runChild("bash", [VERIFY_SH], {
        env: { HOME: fakeHome, HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9" }
      });
      assert.equal(verOffline.code, 0);
    }
  } finally {
    await trapServer.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
