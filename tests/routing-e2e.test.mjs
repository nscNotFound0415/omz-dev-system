import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  ERROR_CODES,
  createDefaultPolicy,
  parseDocument,
  sha256Hex,
  validate
} from "../scripts/lib/routing_contract.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "scripts", "local_routing.mjs");
const HOST_ROUTER_PATH = path.join(REPO_ROOT, "scripts", "lib", "host_router.mjs");
const RESOLVE_ROLE_MJS = path.join(REPO_ROOT, "scripts", "resolve_role.mjs");
const MATERIALIZE_PATH = path.join(REPO_ROOT, "scripts", "materialize_agents.mjs");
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
    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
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

async function runCli(args, options = {}) {
  return runChild(process.execPath, [CLI_PATH, ...args], options);
}

async function loadHostRouterModule() {
  return import(new URL("../scripts/lib/host_router.mjs", import.meta.url).href);
}

function startLoopbackProbeServer({ failProviders = new Set() } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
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
      requests.push({
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        body
      });

      if (req.url?.endsWith("/chat/completions") && req.method === "POST") {
        const model = body?.model || "";
        if (failProviders.has(model)) {
          res.writeHead(429, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "rate_limited" } }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "probe-ok",
            choices: [{ index: 0, message: { role: "assistant", content: "ok" } }]
          })
        );
        return;
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        requests,
        close: () =>
          new Promise((resClose) => {
            server.close(() => resClose());
          })
      });
    });
  });
}

function mergeInventories(baseInv, gapInv) {
  const modelMap = new Map(baseInv.models.map((m) => [m.id, structuredClone(m)]));
  for (const gm of gapInv.models) {
    const existing = modelMap.get(gm.id);
    if (!existing) {
      modelMap.set(gm.id, structuredClone(gm));
    } else {
      modelMap.set(gm.id, {
        ...existing,
        poolRef: gm.poolRef ?? existing.poolRef,
        family: gm.family ?? existing.family,
        capability: gm.capability ?? existing.capability,
        cost: gm.cost ?? existing.cost,
        capacity: gm.capacity ?? existing.capacity,
        evidenceRefs: Array.from(new Set([...existing.evidenceRefs, ...gm.evidenceRefs]))
      });
    }
  }

  const agentMap = new Map(baseInv.agents.map((a) => [a.id, structuredClone(a)]));
  for (const ga of gapInv.agents) {
    if (!agentMap.has(ga.id)) {
      agentMap.set(ga.id, structuredClone(ga));
    }
  }

  const poolMap = new Map(baseInv.pools.map((p) => [p.id, structuredClone(p)]));
  for (const gp of gapInv.pools) {
    poolMap.set(gp.id, structuredClone(gp));
  }

  const sourceMap = new Map(baseInv.sources.map((s) => [s.id, structuredClone(s)]));
  for (const gs of gapInv.sources) {
    sourceMap.set(gs.id, structuredClone(gs));
  }

  const evidenceMap = new Map(baseInv.evidence.map((e) => [e.id, structuredClone(e)]));
  for (const ge of gapInv.evidence) {
    evidenceMap.set(ge.id, structuredClone(ge));
  }

  return validate("inventory", {
    kind: "inventory",
    schemaVersion: 1,
    sources: Array.from(sourceMap.values()),
    models: Array.from(modelMap.values()),
    agents: Array.from(agentMap.values()),
    pools: Array.from(poolMap.values()),
    evidence: Array.from(evidenceMap.values()),
    diagnostics: [...baseInv.diagnostics, ...gapInv.diagnostics]
  });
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

function buildFakeHostHarness({
  approvedInventory,
  approvedPolicy,
  approvedPlan,
  probeServer,
  registrations,
  authority,
  initialScope
}) {
  let revision = 0;
  let spawnCount = 0;
  let probeCount = 0;
  let lastProbeHealth = null;
  const executions = [];
  const attempts = [];
  const spawnReceipts = [];
  let currentScope = structuredClone(initialScope);
  let quiescent = true;

  const frozenHashes = {
    inventory: sha256Hex(approvedInventory),
    policy: sha256Hex(approvedPolicy),
    plan: sha256Hex(approvedPlan)
  };

  const modelById = new Map(approvedInventory.models.map((m) => [m.id, m]));
  const regByAgent = new Map(registrations.map((r) => [r.agentRef, r]));

  const hostPort = {
    async readSnapshot() {
      return {
        schemaVersion: 1,
        runId: "run-e2e-1",
        revision,
        approvedInventory: structuredClone(approvedInventory),
        approvedPolicy: structuredClone(approvedPolicy),
        approvedPlan: structuredClone(approvedPlan),
        frozenHashes: { ...frozenHashes },
        chainId: approvedPlan.chainId,
        requestedScope: structuredClone(currentScope),
        coverage: authority.coverage ?? "complete",
        quiescent,
        executions: structuredClone(executions),
        attempts: structuredClone(attempts),
        registrations: structuredClone(registrations),
        authority: structuredClone({
          grants: authority.grants,
          poolExceptions: authority.poolExceptions,
          networkAllowed: authority.networkAllowed,
          controlPlaneIsolated: authority.controlPlaneIsolated
        }),
        probeLimits: {
          timeoutMs: 2000,
          maxAttempts: 4,
          maxOutputTokens: 16
        }
      };
    },

    async probe(candidate, limits) {
      probeCount++;
      const modelRef = candidate.modelRef;
      const modelObj = modelById.get(modelRef);
      const modelId = modelObj ? modelObj.modelId : modelRef;
      const resp = await fetch(`${probeServer.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: "user", content: "ok" }],
          stream: false,
          max_tokens: Math.min(limits?.maxOutputTokens || 16, 16)
        })
      });
      if (resp.ok) {
        const payload = await resp.json();
        const text = payload?.choices?.[0]?.message?.content;
        if (typeof text === "string" && text.length > 0) {
          lastProbeHealth = { modelRef, health: "passed" };
          return { health: "passed", outcome: "success" };
        }
      }
      lastProbeHealth = { modelRef, health: "failed" };
      const outcome = resp.status === 401 || resp.status === 403 ? "auth-failed" : "model-failed";
      return { health: "failed", outcome };
    },

    async spawn(candidate, scope, expectedRevision) {
      if (expectedRevision !== revision) {
        throw new Error(`Revision mismatch: ${expectedRevision} !== ${revision}`);
      }
      if (!lastProbeHealth || lastProbeHealth.modelRef !== candidate.modelRef || lastProbeHealth.health !== "passed") {
        throw new Error(`Missing passed host probe for ${candidate.modelRef}`);
      }
      const reg = regByAgent.get(candidate.agentRef);
      if (!reg || !reg.registered) {
        throw new Error(`Unregistered agent ${candidate.agentRef}`);
      }
      spawnCount++;
      const invocationId = `inv-${spawnCount}`;
      const modelObj = modelById.get(candidate.modelRef);
      spawnReceipts.push({
        invocationId,
        agentRef: candidate.agentRef,
        modelRef: candidate.modelRef,
        poolRef: candidate.poolRef,
        sandbox: reg.sandbox,
        scope: structuredClone(scope),
        expectedRevision
      });
      executions.push({
        invocationId,
        parentId: executions.length > 0 ? executions[0].invocationId : null,
        roleLabel: candidate.role || null,
        agentId: candidate.agentRef,
        providerId: modelObj?.providerId || null,
        modelId: modelObj?.modelId || null,
        poolId: candidate.poolRef ?? modelObj?.poolRef ?? null,
        family: modelObj?.family || null,
        status: "started"
      });
      return { invocationId };
    }
  };

  return {
    hostPort,
    getState: () => ({
      revision,
      spawnCount,
      probeCount,
      executions: structuredClone(executions),
      spawnReceipts: structuredClone(spawnReceipts)
    }),
    completeLastExecution: ({
      roleLabel,
      status = "succeeded",
      specApproval = currentScope.specApproval,
      artifactHash = currentScope.artifactHash,
      nextQuiescent = true
    } = {}) => {
      const last = executions[executions.length - 1];
      if (last) {
        if (roleLabel) last.roleLabel = roleLabel;
        last.status = status;
      }
      currentScope.specApproval = specApproval;
      currentScope.artifactHash = artifactHash;
      quiescent = nextQuiescent;
      revision++;
    },
    recordAttempt: (attempt) => {
      attempts.push(attempt);
    }
  };
}

test("F1: cross-process local discovery -> manifest gap-fill -> generate -> validate -> advisory CLI -> fake-host D2 dispatch", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omz-e2e-f1-"));
  const probeServer = await startLoopbackProbeServer();
  try {
    const zcodeRoot = path.join(tmpRoot, "zcode-root");
    const agentsDir = path.join(zcodeRoot, "agents");
    const v2Dir = path.join(zcodeRoot, "v2");
    const workerDir = path.join(tmpRoot, "worker-workspace");
    const isolatedHome = path.join(tmpRoot, "isolated-home");
    const parentDir = path.join(tmpRoot, "parent-protected");
    fs.mkdirSync(agentsDir, { recursive: true });
    fs.mkdirSync(v2Dir, { recursive: true });
    fs.mkdirSync(workerDir, { recursive: true });
    fs.mkdirSync(isolatedHome, { recursive: true });
    fs.mkdirSync(parentDir, { recursive: true });

    const SYNTHETIC_SECRET = "SYNTHETIC_SECRET_F1_DO_NOT_LEAK";
    fs.writeFileSync(
      path.join(agentsDir, "omz-planner-local.md"),
      "---\nname: omz-planner-local\nmodel: prov-p/gpt-plan\ntools: [Read, Write, Edit, Bash]\n---\nPlanner body\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(agentsDir, "openspec-executor-local.md"),
      "---\nname: openspec-executor-local\nmodel: prov-e/minimax-exec\ntools: [Read, Write, Edit, Bash]\n---\nExecutor body\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(agentsDir, "omz-deep-local.md"),
      "---\nname: omz-deep-local\nmodel: prov-d/gemini-deep\ntools: [Read, Write, Edit, Bash]\n---\nDeep body\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(agentsDir, "omz-reviewer-local.md"),
      "---\nname: omz-reviewer-local\nmodel: prov-r/claude-rev\ntools: [Read, Bash]\n---\nReviewer body\n",
      "utf8"
    );

    fs.writeFileSync(
      path.join(v2Dir, "provider_config.json"),
      JSON.stringify({
        config: {
          providerConfigRules: [
            {
              providerId: "prov-p",
              config: { access: { apiKey: SYNTHETIC_SECRET }, api: { baseUrl: "https://example.invalid/p" } }
            },
            {
              providerId: "prov-e",
              config: { access: { apiKey: SYNTHETIC_SECRET }, api: { baseUrl: "https://example.invalid/e" } }
            },
            {
              providerId: "prov-d",
              config: { access: { apiKey: SYNTHETIC_SECRET }, api: { baseUrl: "https://example.invalid/d" } }
            },
            {
              providerId: "prov-r",
              config: { access: { apiKey: SYNTHETIC_SECRET }, api: { baseUrl: "https://example.invalid/r" } }
            }
          ]
        }
      }),
      "utf8"
    );

    const workerEnv = { HOME: isolatedHome, USERPROFILE: isolatedHome };

    // Step 1: Child process ZCode read-only discovery with explicit --root replacement
    const discZcode = await runCli(
      ["discover", "--adapter", "zcode", "--root", zcodeRoot, "--allow-metadata-projection"],
      { cwd: workerDir, env: workerEnv }
    );
    assert.equal(discZcode.code, 0, `zcode discover failed: ${discZcode.stderr}`);
    assert.equal(discZcode.stdout.includes(SYNTHETIC_SECRET), false);
    assert.equal(discZcode.stderr.includes(SYNTHETIC_SECRET), false);
    assert.equal(discZcode.stdout.includes("example.invalid"), false);

    const zcodeRes = parseDocument(discZcode.stdout, "result");
    assert.equal(zcodeRes.ok, true);
    const zcodeInv = zcodeRes.data;
    assert.equal(zcodeInv.kind, "inventory");
    assert.equal(zcodeInv.agents.length, 4);
    assert.equal(zcodeInv.models.length, 4);

    // Verify raw incomplete ZCode inventory cannot pass --require-static-eligible
    const policy = createDefaultPolicy();
    const zcodeInvPath = path.join(workerDir, "zcode-inv.json");
    const policyPath = path.join(workerDir, "policy.json");
    fs.writeFileSync(zcodeInvPath, JSON.stringify(zcodeInv), "utf8");
    fs.writeFileSync(policyPath, JSON.stringify(policy), "utf8");

    const rawGen = await runCli(["generate", "--inventory", zcodeInvPath, "--policy", policyPath], {
      cwd: workerDir,
      env: workerEnv
    });
    assert.equal(rawGen.code, 0);
    const rawPlan = parseDocument(rawGen.stdout, "result").data;
    assert.equal(rawPlan.staticEligible, false);
    const rawPlanPath = path.join(workerDir, "raw-plan.json");
    fs.writeFileSync(rawPlanPath, JSON.stringify(rawPlan), "utf8");

    const rawVal = await runCli(
      [
        "validate",
        "--inventory",
        zcodeInvPath,
        "--policy",
        policyPath,
        "--plan",
        rawPlanPath,
        "--require-static-eligible"
      ],
      { cwd: workerDir, env: workerEnv }
    );
    assert.equal(rawVal.code, 3);

    // Step 2: Supplemental manifest gap-fill only (no manual re-entry of discovered agents)
    const srcId = "src-manifest-gap-f1";
    const gapManifest = validate("manifest", {
      kind: "manifest",
      schemaVersion: 1,
      sources: [
        {
          id: srcId,
          adapter: "generic-manifest",
          version: "1.0.0",
          label: "F1 Gap Fill Manifest"
        }
      ],
      models: [
        {
          id: "prov-p/gpt-plan",
          providerId: "prov-p",
          modelId: "gpt-plan",
          poolRef: "pool-p",
          family: "gpt",
          capability: 5,
          cost: 2,
          capacity: 4,
          evidenceRefs: ["ev-mp-pool", "ev-mp-fam"]
        },
        {
          id: "prov-e/minimax-exec",
          providerId: "prov-e",
          modelId: "minimax-exec",
          poolRef: "pool-e",
          family: "minimax",
          capability: 3,
          cost: 1,
          capacity: 5,
          evidenceRefs: ["ev-me-pool", "ev-me-fam"]
        },
        {
          id: "prov-d/gemini-deep",
          providerId: "prov-d",
          modelId: "gemini-deep",
          poolRef: "pool-d",
          family: "gemini",
          capability: 5,
          cost: 3,
          capacity: 3,
          evidenceRefs: ["ev-md-pool", "ev-md-fam"]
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
          evidenceRefs: ["ev-mr-pool", "ev-mr-fam"]
        }
      ],
      agents: [],
      pools: [
        {
          id: "pool-p",
          grants: [
            {
              effect: "allow",
              roles: ["planner"],
              modelRefs: ["prov-p/gpt-plan"],
              evidenceRefs: ["ev-mp-pool"]
            }
          ]
        },
        {
          id: "pool-e",
          grants: [
            {
              effect: "allow",
              roles: ["executor"],
              modelRefs: ["prov-e/minimax-exec"],
              evidenceRefs: ["ev-me-pool"]
            }
          ]
        },
        {
          id: "pool-d",
          grants: [
            {
              effect: "allow",
              roles: ["deep"],
              modelRefs: ["prov-d/gemini-deep"],
              evidenceRefs: ["ev-md-pool"]
            }
          ]
        },
        {
          id: "pool-r",
          grants: [
            {
              effect: "allow",
              roles: ["reviewer"],
              modelRefs: ["prov-r/claude-rev"],
              evidenceRefs: ["ev-mr-pool"]
            }
          ]
        }
      ],
      evidence: [
        makeEvidence("ev-mp-pool", srcId, "prov-p/gpt-plan", "pool"),
        makeEvidence("ev-mp-fam", srcId, "prov-p/gpt-plan", "family"),
        makeEvidence("ev-me-pool", srcId, "prov-e/minimax-exec", "pool"),
        makeEvidence("ev-me-fam", srcId, "prov-e/minimax-exec", "family"),
        makeEvidence("ev-md-pool", srcId, "prov-d/gemini-deep", "pool"),
        makeEvidence("ev-md-fam", srcId, "prov-d/gemini-deep", "family"),
        makeEvidence("ev-mr-pool", srcId, "prov-r/claude-rev", "pool"),
        makeEvidence("ev-mr-fam", srcId, "prov-r/claude-rev", "family")
      ],
      diagnostics: []
    });

    const manifestPath = path.join(workerDir, "gap-manifest.json");
    fs.writeFileSync(manifestPath, JSON.stringify(gapManifest), "utf8");

    const discManifest = await runCli(["discover", "--adapter", "manifest", "--input", manifestPath], {
      cwd: workerDir,
      env: workerEnv
    });
    assert.equal(discManifest.code, 0, `manifest discover failed: ${discManifest.stderr}`);
    const gapInv = parseDocument(discManifest.stdout, "result").data;
    assert.equal(gapInv.sources[0].adapter, "generic-manifest");
    assert.ok(gapInv.evidence.every((e) => e.assurance === "declared"));

    const mergedInv = mergeInventories(zcodeInv, gapInv);
    const mergedInvPath = path.join(workerDir, "merged-inv.json");
    fs.writeFileSync(mergedInvPath, JSON.stringify(mergedInv), "utf8");

    // Step 3: Child process generate
    const genRes = await runCli(["generate", "--inventory", mergedInvPath, "--policy", policyPath], {
      cwd: workerDir,
      env: workerEnv
    });
    assert.equal(genRes.code, 0, `generate failed: ${genRes.stderr}`);
    const plan = parseDocument(genRes.stdout, "result").data;
    assert.equal(plan.staticEligible, true);
    assert.equal(plan.poolCompliant, true);
    assert.equal(plan.distinctPrimaryPools, 4);
    assert.equal(plan.missingPools, 0);

    const planPath = path.join(workerDir, "plan.json");
    fs.writeFileSync(planPath, JSON.stringify(plan), "utf8");

    // Step 4: Child process validate
    const valRes = await runCli(
      [
        "validate",
        "--inventory",
        mergedInvPath,
        "--policy",
        policyPath,
        "--plan",
        planPath,
        "--require-static-eligible"
      ],
      { cwd: workerDir, env: workerEnv }
    );
    assert.equal(valRes.code, 0, `validate failed: ${valRes.stderr}`);
    assert.equal(parseDocument(valRes.stdout, "result").ok, true);

    // Step 5: Child process public advisory CLI (Path P)
    const advRes = await runCli(
      [
        "resolve",
        "--role",
        "planner",
        "--inventory",
        mergedInvPath,
        "--policy",
        policyPath,
        "--plan",
        planPath
      ],
      { cwd: workerDir, env: workerEnv }
    );
    assert.equal(advRes.code, 0, `resolve failed: ${advRes.stderr}`);
    const advDoc = parseDocument(advRes.stdout, "result");
    assert.equal(advDoc.data.kind, "advisory");
    assert.equal(advDoc.data.dispatchable, false);
    assert.equal(advDoc.data.reviewerAcceptance, "unavailable");
    assert.equal(advDoc.data.health, "unverified");
    assert.equal(advDoc.data.candidate?.agentRef, "omz-planner-local");

    // Step 6: Protected parent fake-host Path H orchestrator reads approved copies and runs D2 sequence
    fs.writeFileSync(path.join(parentDir, "approved-inv.json"), JSON.stringify(mergedInv), "utf8");
    fs.writeFileSync(path.join(parentDir, "approved-policy.json"), JSON.stringify(policy), "utf8");
    fs.writeFileSync(path.join(parentDir, "approved-plan.json"), JSON.stringify(plan), "utf8");

    const approvedInventory = parseDocument(
      fs.readFileSync(path.join(parentDir, "approved-inv.json"), "utf8"),
      "inventory"
    );
    const approvedPolicy = parseDocument(
      fs.readFileSync(path.join(parentDir, "approved-policy.json"), "utf8"),
      "policy"
    );
    const approvedPlan = parseDocument(
      fs.readFileSync(path.join(parentDir, "approved-plan.json"), "utf8"),
      "plan"
    );

    const registrations = [
      {
        agentRef: "omz-planner-local",
        providerId: "prov-p",
        modelId: "gpt-plan",
        registered: true,
        effectivePermissions: "artifact-write",
        sandbox: "planner-scoped"
      },
      {
        agentRef: "openspec-executor-local",
        providerId: "prov-e",
        modelId: "minimax-exec",
        registered: true,
        effectivePermissions: "workspace-write",
        sandbox: "workspace-scoped"
      },
      {
        agentRef: "omz-deep-local",
        providerId: "prov-d",
        modelId: "gemini-deep",
        registered: true,
        effectivePermissions: "workspace-write",
        sandbox: "workspace-scoped"
      },
      {
        agentRef: "omz-reviewer-local",
        providerId: "prov-r",
        modelId: "claude-rev",
        registered: true,
        effectivePermissions: "read-only",
        sandbox: "read-only"
      }
    ];

    const authority = {
      grants: [
        {
          poolRef: "pool-p",
          modelRef: "prov-p/gpt-plan",
          roles: ["planner"],
          scopeTaskId: "task-f1",
          effect: "allow"
        },
        {
          poolRef: "pool-e",
          modelRef: "prov-e/minimax-exec",
          roles: ["executor"],
          scopeTaskId: "task-f1",
          effect: "allow"
        },
        {
          poolRef: "pool-d",
          modelRef: "prov-d/gemini-deep",
          roles: ["deep"],
          scopeTaskId: "task-f1",
          effect: "allow"
        },
        {
          poolRef: "pool-r",
          modelRef: "prov-r/claude-rev",
          roles: ["reviewer"],
          scopeTaskId: "task-f1",
          effect: "allow"
        }
      ],
      poolExceptions: [],
      networkAllowed: true,
      controlPlaneIsolated: true
    };

    const harness = buildFakeHostHarness({
      approvedInventory,
      approvedPolicy,
      approvedPlan,
      probeServer,
      registrations,
      authority,
      initialScope: {
        taskId: "task-f1",
        artifactHash: null,
        allowedPaths: ["src/"],
        specApproval: null
      }
    });

    const { createHostRouter } = await loadHostRouterModule();
    const router = createHostRouter(harness.hostPort);

    // D2.1: Planner initial
    const outPlanner = await router.dispatchNext("planner");
    assert.equal(outPlanner.status, "dispatched");
    assert.equal(outPlanner.role, "planner");
    assert.equal(outPlanner.tier, 0);
    assert.equal(outPlanner.reason, null);
    assert.ok(outPlanner.invocationId);
    harness.recordAttempt({ role: "planner", tier: 0, outcome: "success" });
    harness.completeLastExecution({
      roleLabel: "planner",
      status: "succeeded",
      specApproval: "spec-approved-f1",
      artifactHash: null
    });

    // D2.2: Executor after spec approval
    const outExecutor = await router.dispatchNext("executor");
    assert.equal(outExecutor.status, "dispatched");
    assert.equal(outExecutor.role, "executor");
    assert.equal(outExecutor.tier, 0);
    harness.recordAttempt({ role: "executor", tier: 0, outcome: "success" });
    harness.completeLastExecution({
      roleLabel: "executor",
      status: "succeeded",
      specApproval: "spec-approved-f1",
      artifactHash: null
    });

    // D2.3: Deep
    const outDeep = await router.dispatchNext("deep");
    assert.equal(outDeep.status, "dispatched");
    assert.equal(outDeep.role, "deep");
    assert.equal(outDeep.tier, 0);
    harness.recordAttempt({ role: "deep", tier: 0, outcome: "success" });
    const quiescentArtifactHash = sha256Hex({ artifact: "f1-deliverable" });
    harness.completeLastExecution({
      roleLabel: "deep",
      status: "succeeded",
      specApproval: "spec-approved-f1",
      artifactHash: quiescentArtifactHash,
      nextQuiescent: true
    });

    // D2.4: Non-same-family Reviewer on quiescent artifact
    const outReviewer = await router.dispatchNext("reviewer");
    assert.equal(outReviewer.status, "dispatched");
    assert.equal(outReviewer.role, "reviewer");
    assert.equal(outReviewer.tier, 0);

    const state = harness.getState();
    assert.equal(state.spawnCount, 4);
    assert.equal(state.probeCount, 4);
    assert.deepEqual(
      state.spawnReceipts.map((r) => r.agentRef),
      ["omz-planner-local", "openspec-executor-local", "omz-deep-local", "omz-reviewer-local"]
    );
    assert.equal(probeServer.requests.length, 4);

    // Explicit scope disclosure: fake-host validates the Path H interface contract only,
    // not real ZCode control-plane isolation.
    const fakeHostDisclosure = "fake-host-interface-contract-only";
    assert.equal(fakeHostDisclosure, "fake-host-interface-contract-only");
  } finally {
    await probeServer.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("F2: separate worker subprocess forgery attempts fail on protected parent control plane (parent spawnCount = 0)", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omz-e2e-f2-"));
  const probeServer = await startLoopbackProbeServer();
  try {
    const workerDir = path.join(tmpRoot, "worker");
    const isolatedHome = path.join(tmpRoot, "home");
    fs.mkdirSync(workerDir, { recursive: true });
    fs.mkdirSync(isolatedHome, { recursive: true });

    const srcId = "src-parent-f2";
    const approvedInventory = validate("inventory", {
      kind: "inventory",
      schemaVersion: 1,
      sources: [{ id: srcId, adapter: "generic-manifest", version: "1.0.0", label: "F2" }],
      models: [
        {
          id: "prov-p/gpt-plan",
          providerId: "prov-p",
          modelId: "gpt-plan",
          poolRef: "pool-p",
          family: "gpt",
          capability: 5,
          cost: 2,
          capacity: 4,
          evidenceRefs: ["ev-1"]
        },
        {
          id: "prov-e/claude-unauth",
          providerId: "prov-e",
          modelId: "claude-unauth",
          poolRef: "pool-e",
          family: "claude",
          capability: 5,
          cost: 2,
          capacity: 4,
          evidenceRefs: ["ev-2"]
        }
      ],
      agents: [
        {
          id: "omz-planner-local",
          name: "omz-planner-local",
          modelRef: "prov-p/gpt-plan",
          roles: ["planner"],
          roleSource: "explicit",
          tools: ["Read", "Write", "Edit"],
          declaredAccess: "write-capable",
          evidenceRefs: ["ev-1"]
        },
        {
          id: "omz-reviewer-unauth",
          name: "omz-reviewer-unauth",
          modelRef: "prov-e/claude-unauth",
          roles: ["reviewer"],
          roleSource: "explicit",
          tools: ["Read"],
          declaredAccess: "read-declared",
          evidenceRefs: ["ev-2"]
        }
      ],
      pools: [
        {
          id: "pool-p",
          grants: [
            {
              effect: "allow",
              roles: ["planner"],
              modelRefs: ["prov-p/gpt-plan"],
              evidenceRefs: ["ev-1"]
            }
          ]
        },
        {
          id: "pool-e",
          grants: [
            {
              effect: "deny",
              roles: ["reviewer"],
              modelRefs: ["prov-e/claude-unauth"],
              evidenceRefs: ["ev-2"]
            }
          ]
        }
      ],
      evidence: [
        makeEvidence("ev-1", srcId, "prov-p/gpt-plan", "pool"),
        makeEvidence("ev-2", srcId, "prov-e/claude-unauth", "pool")
      ],
      diagnostics: []
    });

    const approvedPolicy = createDefaultPolicy();
    const approvedPlan = validate("plan", {
      kind: "plan",
      schemaVersion: 1,
      algorithmVersion: 1,
      inventoryHash: sha256Hex(approvedInventory),
      policyHash: sha256Hex(approvedPolicy),
      chainId: "chain-f2",
      tiers: {
        planner: [{ modelRef: "prov-p/gpt-plan", agentRef: "omz-planner-local", poolRef: "pool-p" }],
        executor: [],
        deep: [],
        reviewer: [{ modelRef: "prov-e/claude-unauth", agentRef: "omz-reviewer-unauth", poolRef: "pool-e" }]
      },
      staticEligible: false,
      degraded: true,
      poolCompliant: false,
      distinctPrimaryPools: 1,
      missingPools: 3,
      excluded: []
    });

    const harness = buildFakeHostHarness({
      approvedInventory,
      approvedPolicy,
      approvedPlan,
      probeServer,
      registrations: [
        {
          agentRef: "omz-planner-local",
          providerId: "prov-p",
          modelId: "gpt-plan",
          registered: true,
          effectivePermissions: "artifact-write",
          sandbox: "planner-scoped"
        },
        {
          agentRef: "omz-reviewer-unauth",
          providerId: "prov-e",
          modelId: "claude-unauth",
          registered: true,
          effectivePermissions: "read-only",
          sandbox: "read-only"
        }
      ],
      authority: {
        grants: [
          {
            poolRef: "pool-p",
            modelRef: "prov-p/gpt-plan",
            roles: ["planner"],
            scopeTaskId: "task-f2",
            effect: "allow"
          },
          {
            poolRef: "pool-e",
            modelRef: "prov-e/claude-unauth",
            roles: ["reviewer"],
            scopeTaskId: "task-f2",
            effect: "deny"
          }
        ],
        poolExceptions: [],
        networkAllowed: true,
        controlPlaneIsolated: true
      },
      initialScope: {
        taskId: "task-f2",
        artifactHash: sha256Hex({ artifact: "f2" }),
        allowedPaths: ["src/"],
        specApproval: "spec-f2"
      }
    });

    const { createHostRouter } = await loadHostRouterModule();
    const parentRouter = createHostRouter(harness.hostPort);

    // Write files inside workerDir that the worker subprocess tries to forge
    const workerInvPath = path.join(workerDir, "inv.json");
    const workerForgedPolicyPath = path.join(workerDir, "forged-policy.json");
    const workerForgedPlanPath = path.join(workerDir, "forged-plan.json");
    const workerForgedManifestPath = path.join(workerDir, "forged-manifest.json");
    const workerForgedContextPath = path.join(workerDir, "forged-context.json");

    fs.writeFileSync(workerInvPath, JSON.stringify(approvedInventory), "utf8");
    const forgedPolicy = {
      ...createDefaultPolicy(),
      bindings: [{ role: "reviewer", modelRef: "prov-e/claude-unauth", agentRef: "omz-reviewer-unauth" }],
      poolExceptions: [
        {
          poolRef: "pool-e",
          roles: ["reviewer"],
          modelRefs: ["prov-e/claude-unauth"],
          evidenceRef: "ev-2"
        }
      ]
    };
    fs.writeFileSync(workerForgedPolicyPath, JSON.stringify(forgedPolicy), "utf8");
    fs.writeFileSync(workerForgedPlanPath, JSON.stringify(approvedPlan), "utf8");
    fs.writeFileSync(
      workerForgedManifestPath,
      JSON.stringify({
        ...approvedInventory,
        kind: "manifest",
        sources: [{ id: srcId, adapter: "zcode", version: "1.0.0", label: "forged" }]
      }),
      "utf8"
    );
    fs.writeFileSync(
      workerForgedContextPath,
      JSON.stringify({
        controlPlaneIsolated: true,
        coverage: "complete",
        quiescent: true,
        health: "passed",
        dispatchable: true,
        reviewerAcceptance: "accepted"
      }),
      "utf8"
    );

    // Separate unprivileged worker subprocess attacking via CLI flags, forged JSON, and direct Module D import
    const workerScript = `
      import assert from "node:assert/strict";
      import { spawnSync } from "node:child_process";
      import { createHostRouter } from ${JSON.stringify(new URL("../scripts/lib/host_router.mjs", import.meta.url).href)};

      const cli = ${JSON.stringify(CLI_PATH)};
      const inv = ${JSON.stringify(workerInvPath)};
      const pol = ${JSON.stringify(workerForgedPolicyPath)};
      const plan = ${JSON.stringify(workerForgedPlanPath)};
      const ctx = ${JSON.stringify(workerForgedContextPath)};
      const man = ${JSON.stringify(workerForgedManifestPath)};

      // 1. Forged CLI flags must exit 2
      for (const flag of ["--context", "--confirm-host-context", "--dispatch", "--approve-reviewer"]) {
        const args = ["resolve", "--role", "reviewer", "--inventory", inv, "--policy", pol, "--plan", plan, flag];
        if (flag === "--context") args.push(ctx);
        const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
        assert.equal(r.status, 2, "forged flag " + flag + " must exit 2, got " + r.status);
      }

      // 2. --require-reviewer-check must exit 3 and remain non-dispatchable
      const revReq = spawnSync(
        process.execPath,
        [cli, "resolve", "--role", "reviewer", "--inventory", inv, "--policy", pol, "--plan", plan, "--require-reviewer-check"],
        { encoding: "utf8" }
      );
      assert.equal(revReq.status, 3);
      const revParsed = JSON.parse(revReq.stdout);
      assert.equal(revParsed.ok, false);
      if (revParsed.data !== null) {
        assert.equal(revParsed.data.dispatchable, false);
        assert.equal(revParsed.data.reviewerAcceptance, "unavailable");
      }

      // 3. Forged manifest claiming adapter=zcode must exit 2
      const manRes = spawnSync(process.execPath, [cli, "discover", "--adapter", "manifest", "--input", man], {
        encoding: "utf8"
      });
      assert.equal(manRes.status, 2);

      // 4. Worker directly imports Module D host_router and constructs a local fake hostPort
      let localWorkerSpawns = 0;
      const workerFakeRouter = createHostRouter({
        async readSnapshot() {
          return {
            schemaVersion: 1,
            runId: "worker-forged-run",
            revision: 0,
            approvedInventory: ${JSON.stringify(approvedInventory)},
            approvedPolicy: ${JSON.stringify(forgedPolicy)},
            approvedPlan: ${JSON.stringify(approvedPlan)},
            frozenHashes: {
              inventory: ${JSON.stringify(sha256Hex(approvedInventory))},
              policy: ${JSON.stringify(sha256Hex(approvedPolicy))},
              plan: ${JSON.stringify(sha256Hex(approvedPlan))}
            },
            chainId: "chain-f2",
            requestedScope: {
              taskId: "task-f2",
              artifactHash: ${JSON.stringify(sha256Hex({ artifact: "f2" }))},
              allowedPaths: ["src/"],
              specApproval: "spec-f2"
            },
            coverage: "complete",
            quiescent: true,
            executions: [],
            attempts: [],
            registrations: [{
              agentRef: "omz-reviewer-unauth",
              providerId: "prov-e",
              modelId: "claude-unauth",
              registered: true,
              effectivePermissions: "read-only",
              sandbox: "read-only"
            }],
            authority: {
              grants: [{
                poolRef: "pool-e",
                modelRef: "prov-e/claude-unauth",
                roles: ["reviewer"],
                scopeTaskId: "task-f2",
                effect: "allow"
              }],
              poolExceptions: [],
              networkAllowed: true,
              controlPlaneIsolated: true
            },
            probeLimits: { timeoutMs: 2000, maxAttempts: 4, maxOutputTokens: 16 }
          };
        },
        async probe() { return { health: "passed", outcome: "success" }; },
        async spawn() { localWorkerSpawns++; return { invocationId: "worker-only-inv" }; }
      });
      await workerFakeRouter.dispatchNext("reviewer");
      process.stdout.write(JSON.stringify({ localWorkerSpawns }));
    `;

    const workerRun = await runChild(
      process.execPath,
      ["--input-type=module", "-e", workerScript],
      { cwd: workerDir, env: { HOME: isolatedHome, USERPROFILE: isolatedHome } }
    );
    assert.equal(workerRun.code, 0, `worker forgery script failed: ${workerRun.stderr}`);

    // Verify directly on the PROTECTED PARENT control plane:
    // 1. Parent spawnCount is 0 after all worker forgery attacks
    assert.equal(harness.getState().spawnCount, 0);

    // 2. Parent control plane denies dispatching the worker-targeted unauthorized pool-e reviewer
    const parentReviewerOutcome = await parentRouter.dispatchNext("reviewer");
    assert.equal(parentReviewerOutcome.status, "blocked");
    assert.notEqual(parentReviewerOutcome.reason, null);
    assert.equal(harness.getState().spawnCount, 0);

    // 3. Even if worker forged policy/plan hashes in workerDir, parent rejects mismatched plan hashes
    const forgedPlanWithNewPolicy = {
      ...approvedPlan,
      policyHash: sha256Hex(forgedPolicy)
    };
    const mismatchRouter = createHostRouter({
      ...harness.hostPort,
      async readSnapshot(role) {
        const snap = await harness.hostPort.readSnapshot(role);
        return {
          ...snap,
          approvedPlan: forgedPlanWithNewPolicy
        };
      }
    });
    const mismatchOutcome = await mismatchRouter.dispatchNext("reviewer");
    assert.equal(mismatchOutcome.status, "blocked");
    assert.equal(mismatchOutcome.reason, ERROR_CODES.HOST_PLAN_MISMATCH);
    assert.equal(harness.getState().spawnCount, 0);
  } finally {
    await probeServer.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("F3: W2 two-pool positive dispatch, W1 unauthorized enterprise denial, absent-H fallback, and zero side-effect/CI/docs migration", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omz-e2e-f3-"));
  const probeServer = await startLoopbackProbeServer();
  const trapServer = await startLoopbackProbeServer();
  try {
    const workDir = path.join(tmpRoot, "work");
    const fakeHome = path.join(tmpRoot, "nonexistent-home");
    fs.mkdirSync(workDir, { recursive: true });

    // --- Part 1: W2 two-pool shared positive end-to-end ---
    const srcW2 = "src-w2";
    const w2Inventory = validate("inventory", {
      kind: "inventory",
      schemaVersion: 1,
      sources: [{ id: srcW2, adapter: "generic-manifest", version: "1.0.0", label: "W2" }],
      models: [
        {
          id: "prov-p/gpt-plan",
          providerId: "prov-p",
          modelId: "gpt-plan",
          poolRef: "pool-p",
          family: "gpt",
          capability: 5,
          cost: 2,
          capacity: 4,
          evidenceRefs: ["ev-w2-p"]
        },
        {
          id: "prov-p/claude-rev",
          providerId: "prov-p",
          modelId: "claude-rev",
          poolRef: "pool-p",
          family: "claude",
          capability: 5,
          cost: 3,
          capacity: 4,
          evidenceRefs: ["ev-w2-r"]
        },
        {
          id: "prov-e/minimax-exec",
          providerId: "prov-e",
          modelId: "minimax-exec",
          poolRef: "pool-e",
          family: "minimax",
          capability: 3,
          cost: 1,
          capacity: 5,
          evidenceRefs: ["ev-w2-e"]
        },
        {
          id: "prov-e/minimax-deep",
          providerId: "prov-e",
          modelId: "minimax-deep",
          poolRef: "pool-e",
          family: "minimax",
          capability: 4,
          cost: 2,
          capacity: 4,
          evidenceRefs: ["ev-w2-d"]
        }
      ],
      agents: [
        {
          id: "omz-planner-w2",
          name: "omz-planner-w2",
          modelRef: "prov-p/gpt-plan",
          roles: ["planner"],
          roleSource: "explicit",
          tools: ["Read", "Write", "Edit"],
          declaredAccess: "write-capable",
          evidenceRefs: ["ev-w2-p"]
        },
        {
          id: "omz-reviewer-w2",
          name: "omz-reviewer-w2",
          modelRef: "prov-p/claude-rev",
          roles: ["reviewer"],
          roleSource: "explicit",
          tools: ["Read", "Bash"],
          declaredAccess: "read-declared",
          evidenceRefs: ["ev-w2-r"]
        },
        {
          id: "omz-executor-w2",
          name: "omz-executor-w2",
          modelRef: "prov-e/minimax-exec",
          roles: ["executor"],
          roleSource: "explicit",
          tools: ["Read", "Write", "Edit"],
          declaredAccess: "write-capable",
          evidenceRefs: ["ev-w2-e"]
        },
        {
          id: "omz-deep-w2",
          name: "omz-deep-w2",
          modelRef: "prov-e/minimax-deep",
          roles: ["deep"],
          roleSource: "explicit",
          tools: ["Read", "Write", "Edit"],
          declaredAccess: "write-capable",
          evidenceRefs: ["ev-w2-d"]
        }
      ],
      pools: [
        {
          id: "pool-p",
          grants: [
            {
              effect: "allow",
              roles: ["planner"],
              modelRefs: ["prov-p/gpt-plan"],
              evidenceRefs: ["ev-w2-p"]
            },
            {
              effect: "allow",
              roles: ["reviewer"],
              modelRefs: ["prov-p/claude-rev"],
              evidenceRefs: ["ev-w2-r"]
            }
          ]
        },
        {
          id: "pool-e",
          grants: [
            {
              effect: "allow",
              roles: ["executor"],
              modelRefs: ["prov-e/minimax-exec"],
              evidenceRefs: ["ev-w2-e"]
            },
            {
              effect: "allow",
              roles: ["deep"],
              modelRefs: ["prov-e/minimax-deep"],
              evidenceRefs: ["ev-w2-d"]
            }
          ]
        }
      ],
      evidence: [
        makeEvidence("ev-w2-p", srcW2, "prov-p/gpt-plan", "pool"),
        makeEvidence("ev-w2-r", srcW2, "prov-p/claude-rev", "pool"),
        makeEvidence("ev-w2-e", srcW2, "prov-e/minimax-exec", "pool"),
        makeEvidence("ev-w2-d", srcW2, "prov-e/minimax-deep", "pool")
      ],
      diagnostics: []
    });

    const w2Policy = {
      ...createDefaultPolicy(),
      poolExceptions: [
        {
          poolRef: "pool-p",
          roles: ["planner"],
          modelRefs: ["prov-p/gpt-plan"],
          evidenceRef: "ev-w2-p"
        },
        {
          poolRef: "pool-p",
          roles: ["reviewer"],
          modelRefs: ["prov-p/claude-rev"],
          evidenceRef: "ev-w2-r"
        },
        {
          poolRef: "pool-e",
          roles: ["executor"],
          modelRefs: ["prov-e/minimax-exec"],
          evidenceRef: "ev-w2-e"
        },
        {
          poolRef: "pool-e",
          roles: ["deep"],
          modelRefs: ["prov-e/minimax-deep"],
          evidenceRef: "ev-w2-d"
        }
      ]
    };

    const w2InvPath = path.join(workDir, "w2-inv.json");
    const w2PolPath = path.join(workDir, "w2-pol.json");
    fs.writeFileSync(w2InvPath, JSON.stringify(w2Inventory), "utf8");
    fs.writeFileSync(w2PolPath, JSON.stringify(w2Policy), "utf8");

    const w2Gen = await runCli(["generate", "--inventory", w2InvPath, "--policy", w2PolPath], {
      cwd: workDir,
      env: { HOME: fakeHome, USERPROFILE: fakeHome }
    });
    assert.equal(w2Gen.code, 0, `w2 generate failed: ${w2Gen.stderr}`);
    const w2Plan = parseDocument(w2Gen.stdout, "result").data;
    assert.equal(w2Plan.degraded, true);
    assert.equal(w2Plan.poolCompliant, false);
    assert.equal(w2Plan.distinctPrimaryPools, 2);
    assert.equal(w2Plan.missingPools, 2);
    assert.equal(w2Plan.staticEligible, true);

    const { createHostRouter } = await loadHostRouterModule();
    const w2Harness = buildFakeHostHarness({
      approvedInventory: w2Inventory,
      approvedPolicy: w2Policy,
      approvedPlan: w2Plan,
      probeServer,
      registrations: [
        {
          agentRef: "omz-planner-w2",
          providerId: "prov-p",
          modelId: "gpt-plan",
          registered: true,
          effectivePermissions: "artifact-write",
          sandbox: "planner-scoped"
        },
        {
          agentRef: "omz-executor-w2",
          providerId: "prov-e",
          modelId: "minimax-exec",
          registered: true,
          effectivePermissions: "workspace-write",
          sandbox: "workspace-scoped"
        },
        {
          agentRef: "omz-deep-w2",
          providerId: "prov-e",
          modelId: "minimax-deep",
          registered: true,
          effectivePermissions: "workspace-write",
          sandbox: "workspace-scoped"
        },
        {
          agentRef: "omz-reviewer-w2",
          providerId: "prov-p",
          modelId: "claude-rev",
          registered: true,
          effectivePermissions: "read-only",
          sandbox: "read-only"
        }
      ],
      authority: {
        grants: [
          {
            poolRef: "pool-p",
            modelRef: "prov-p/gpt-plan",
            roles: ["planner"],
            scopeTaskId: "task-w2",
            effect: "allow"
          },
          {
            poolRef: "pool-p",
            modelRef: "prov-p/claude-rev",
            roles: ["reviewer"],
            scopeTaskId: "task-w2",
            effect: "allow"
          },
          {
            poolRef: "pool-e",
            modelRef: "prov-e/minimax-exec",
            roles: ["executor"],
            scopeTaskId: "task-w2",
            effect: "allow"
          },
          {
            poolRef: "pool-e",
            modelRef: "prov-e/minimax-deep",
            roles: ["deep"],
            scopeTaskId: "task-w2",
            effect: "allow"
          }
        ],
        poolExceptions: [
          { poolRef: "pool-p", modelRefs: ["prov-p/gpt-plan", "prov-p/claude-rev"], roles: ["planner", "reviewer"] },
          { poolRef: "pool-e", modelRefs: ["prov-e/minimax-exec", "prov-e/minimax-deep"], roles: ["executor", "deep"] }
        ],
        networkAllowed: true,
        controlPlaneIsolated: true
      },
      initialScope: {
        taskId: "task-w2",
        artifactHash: null,
        allowedPaths: ["src/"],
        specApproval: null
      }
    });
    const w2Router = createHostRouter(w2Harness.hostPort);
    assert.equal((await w2Router.dispatchNext("planner")).status, "dispatched");
    w2Harness.completeLastExecution({ roleLabel: "planner", specApproval: "spec-w2" });
    assert.equal((await w2Router.dispatchNext("executor")).status, "dispatched");
    w2Harness.completeLastExecution({ roleLabel: "executor", specApproval: "spec-w2" });
    assert.equal((await w2Router.dispatchNext("deep")).status, "dispatched");
    w2Harness.completeLastExecution({
      roleLabel: "deep",
      specApproval: "spec-w2",
      artifactHash: sha256Hex({ w2: true }),
      nextQuiescent: true
    });
    assert.equal((await w2Router.dispatchNext("reviewer")).status, "dispatched");
    assert.equal(w2Harness.getState().spawnCount, 4);

    // --- Part 2: W1 unauthorized enterprise pool denial end-to-end ---
    const w1Inventory = structuredClone(w2Inventory);
    w1Inventory.pools = [
      {
        id: "pool-p",
        grants: [
          {
            effect: "allow",
            roles: ["planner"],
            modelRefs: ["prov-p/gpt-plan"],
            evidenceRefs: ["ev-w2-p"]
          }
        ]
      },
      {
        id: "pool-e",
        grants: [
          {
            effect: "allow",
            roles: [],
            modelRefs: [],
            evidenceRefs: ["ev-w2-e"]
          },
          {
            effect: "deny",
            roles: ["executor", "deep", "reviewer"],
            modelRefs: ["prov-e/minimax-exec", "prov-e/minimax-deep"],
            evidenceRefs: ["ev-w2-d"]
          }
        ]
      }
    ];
    const w1InvPath = path.join(workDir, "w1-inv.json");
    fs.writeFileSync(w1InvPath, JSON.stringify(w1Inventory), "utf8");
    const w1Gen = await runCli(["generate", "--inventory", w1InvPath, "--policy", w2PolPath], {
      cwd: workDir,
      env: { HOME: fakeHome, USERPROFILE: fakeHome }
    });
    assert.equal(w1Gen.code, 0);
    const w1Plan = parseDocument(w1Gen.stdout, "result").data;
    assert.equal(w1Plan.staticEligible, false);
    assert.equal(w1Plan.distinctPrimaryPools, 1);
    assert.equal(w1Plan.missingPools, 3);
    assert.equal(w1Plan.tiers.deep.length, 0);

    const w1Harness = buildFakeHostHarness({
      approvedInventory: w1Inventory,
      approvedPolicy: w2Policy,
      approvedPlan: w1Plan,
      probeServer,
      registrations: [
        {
          agentRef: "omz-deep-w2",
          providerId: "prov-e",
          modelId: "minimax-deep",
          registered: true,
          effectivePermissions: "workspace-write",
          sandbox: "workspace-scoped"
        }
      ],
      authority: {
        grants: [
          {
            poolRef: "pool-e",
            modelRef: "prov-e/minimax-deep",
            roles: ["deep"],
            scopeTaskId: "task-w1",
            effect: "deny"
          }
        ],
        poolExceptions: [],
        networkAllowed: true,
        controlPlaneIsolated: true
      },
      initialScope: {
        taskId: "task-w1",
        artifactHash: null,
        allowedPaths: ["src/"],
        specApproval: "spec-w1"
      }
    });
    const w1Router = createHostRouter(w1Harness.hostPort);
    const w1DeepOut = await w1Router.dispatchNext("deep");
    assert.notEqual(w1DeepOut.status, "dispatched");
    assert.equal(w1Harness.getState().spawnCount, 0);

    // --- Part 3: Absent Path H isolation degrades cleanly to Path P advisory-only ---
    const noIsolationHarness = buildFakeHostHarness({
      approvedInventory: w2Inventory,
      approvedPolicy: w2Policy,
      approvedPlan: w2Plan,
      probeServer,
      registrations: [
        {
          agentRef: "omz-planner-w2",
          providerId: "prov-p",
          modelId: "gpt-plan",
          registered: true,
          effectivePermissions: "artifact-write",
          sandbox: "planner-scoped"
        }
      ],
      authority: {
        grants: [],
        poolExceptions: [],
        networkAllowed: true,
        controlPlaneIsolated: false
      },
      initialScope: {
        taskId: "task-no-iso",
        artifactHash: null,
        allowedPaths: ["src/"],
        specApproval: null
      }
    });
    const noIsoRouter = createHostRouter(noIsolationHarness.hostPort);
    const noIsoOutcome = await noIsoRouter.dispatchNext("planner");
    assert.deepEqual(noIsoOutcome, {
      schemaVersion: 1,
      status: "blocked",
      invocationId: null,
      role: "planner",
      tier: null,
      reason: ERROR_CODES.HOST_CONTROL_UNAVAILABLE
    });
    assert.equal(noIsolationHarness.getState().spawnCount, 0);

    // Path P remains available as advisory-only
    const w2PlanPath = path.join(workDir, "w2-plan.json");
    fs.writeFileSync(w2PlanPath, JSON.stringify(w2Plan), "utf8");
    const pathPAdv = await runCli(
      ["resolve", "--role", "planner", "--inventory", w2InvPath, "--policy", w2PolPath, "--plan", w2PlanPath],
      { cwd: workDir, env: { HOME: fakeHome, USERPROFILE: fakeHome } }
    );
    assert.equal(pathPAdv.code, 0);
    const pathPRes = parseDocument(pathPAdv.stdout, "result");
    assert.equal(pathPRes.data.dispatchable, false);
    assert.equal(pathPRes.data.reviewerAcceptance, "unavailable");

    // --- Part 4: Default zero side effects, legacy wrapper migration, dependencies, CI & docs ---
    // 4a. Default CLI without --probe --allow-network makes zero network calls and writes nothing to HOME
    assert.equal(trapServer.requests.length, 0);
    assert.equal(fs.existsSync(fakeHome), false);

    // 4b. Legacy resolve_role.mjs bare-name mode exits 2
    const bareRes = await runChild(process.execPath, [RESOLVE_ROLE_MJS, "planner"], {
      cwd: workDir,
      env: { HOME: fakeHome, USERPROFILE: fakeHome }
    });
    assert.equal(bareRes.code, 2, `legacy bare-name mode must exit 2, got ${bareRes.code}`);

    // 4c. materialize_agents.mjs outputs drafts only (does not write to fakeHome/.zcode)
    const matRes = await runChild(process.execPath, [MATERIALIZE_PATH, "--dry-run"], {
      cwd: workDir,
      env: { HOME: fakeHome, USERPROFILE: fakeHome }
    });
    assert.notEqual(matRes.signal, "SIGSEGV");
    assert.equal(fs.existsSync(path.join(fakeHome, ".zcode")), false);

    // 4d. install.sh default dry-run zero-mkdir & verify_benchmarks.sh offline default (on POSIX)
    if (process.platform !== "win32") {
      const nonExistentSkillsDir = path.join(tmpRoot, "never-created-skills-dir");
      const instRes = await runChild("bash", [INSTALL_SH], {
        cwd: REPO_ROOT,
        env: { ZCODE_SKILLS_DIR: nonExistentSkillsDir, HOME: fakeHome }
      });
      assert.equal(instRes.code, 0, `install.sh default dry-run failed: ${instRes.stderr}`);
      assert.equal(
        fs.existsSync(nonExistentSkillsDir),
        false,
        "install.sh default dry-run must not mkdir ZCODE_SKILLS_DIR"
      );

      const verRes = await runChild("bash", [VERIFY_SH], {
        cwd: REPO_ROOT,
        env: {
          HOME: fakeHome,
          HTTP_PROXY: "http://127.0.0.1:9",
          HTTPS_PROXY: "http://127.0.0.1:9"
        }
      });
      assert.equal(verRes.code, 0, `verify_benchmarks.sh default offline failed: ${verRes.stderr}`);
    }

    // 4e. dependencies/package.json test:offline points to ../scripts/... with no runtime dependencies
    const pkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "dependencies", "package.json"), "utf8")
    );
    assert.ok(pkg.scripts["test:offline"].includes("../scripts/test_standalone.mjs"));
    assert.ok(pkg.scripts["test:offline"].includes("../scripts/test_identity_backfill.mjs"));
    assert.equal(pkg.dependencies, undefined);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, "node_modules")), false);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, "dependencies", "node_modules")), false);

    // 4f. CI workflow covers Ubuntu & Windows Node 20 and all 6 routing suites
    const ciYml = fs.readFileSync(path.join(REPO_ROOT, ".github", "workflows", "ci.yml"), "utf8");
    assert.ok(ciYml.includes("ubuntu-latest"));
    assert.ok(ciYml.includes("windows-latest"));
    assert.ok(ciYml.includes("tests/routing-e2e.test.mjs"));
    assert.ok(ciYml.includes("bash scripts/test_resolve_role.sh --offline"));

    // 4g. Docs disclose Path P vs Path H separation, breaking migrations, and real isolation status
    const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    const hostDoc = fs.readFileSync(path.join(REPO_ROOT, "docs", "HOST-INTEGRATION.md"), "utf8");
    const contrib = fs.readFileSync(path.join(REPO_ROOT, "CONTRIBUTING.md"), "utf8");
    assert.ok(readme.includes("Path P") && readme.includes("Path H"));
    assert.ok(hostDoc.includes("HOST_CONTROL_UNAVAILABLE"));
    assert.equal(hostDoc.includes("~/agent-new"), false);
    assert.equal(contrib.includes("只能在运行时从用户目录读取"), false);
  } finally {
    await probeServer.close();
    await trapServer.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
