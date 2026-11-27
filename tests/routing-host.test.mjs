import test from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import {
  ContractError,
  ERROR_CODES,
  createDefaultPolicy,
  sha256Hex,
  validate
} from "../scripts/lib/routing_contract.mjs";
import {
  collectExcludedFamilies,
  evaluateReviewerGuard,
  verifyActualClosure
} from "../scripts/lib/reviewer_guard.mjs";
import { createHostRouter } from "../scripts/lib/host_router.mjs";

const SAMPLE_HASH_A = "a".repeat(64);
const SAMPLE_HASH_B = "b".repeat(64);
const ARTIFACT_HASH = "c".repeat(64);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const HOST_ROUTER_URL = pathToFileURL(path.join(REPO_ROOT, "scripts/lib/host_router.mjs")).href;

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeFourPoolFixture() {
  const inventory = {
    kind: "inventory",
    schemaVersion: 1,
    sources: [
      {
        id: "src-zcode",
        adapter: "zcode",
        version: "1.0.0",
        label: "Synthetic ZCode"
      }
    ],
    models: [
      {
        id: "prov-p/model-plan",
        providerId: "prov-p",
        modelId: "model-plan",
        poolRef: "pool-p",
        family: "gemini",
        capability: 5,
        cost: 2,
        capacity: 4,
        evidenceRefs: ["ev-1"]
      },
      {
        id: "prov-e/model-exec",
        providerId: "prov-e",
        modelId: "model-exec",
        poolRef: "pool-e",
        family: "gpt",
        capability: 4,
        cost: 2,
        capacity: 5,
        evidenceRefs: ["ev-1"]
      },
      {
        id: "prov-e2/model-exec-2",
        providerId: "prov-e2",
        modelId: "model-exec-2",
        poolRef: "pool-e2",
        family: "llama",
        capability: 4,
        cost: 3,
        capacity: 4,
        evidenceRefs: ["ev-1"]
      },
      {
        id: "prov-e3/model-exec-3",
        providerId: "prov-e3",
        modelId: "model-exec-3",
        poolRef: "pool-e3",
        family: "qwen",
        capability: 3,
        cost: 3,
        capacity: 3,
        evidenceRefs: ["ev-1"]
      },
      {
        id: "prov-d/model-deep",
        providerId: "prov-d",
        modelId: "model-deep",
        poolRef: "pool-d",
        family: "qwen",
        capability: 5,
        cost: 3,
        capacity: 4,
        evidenceRefs: ["ev-1"]
      },
      {
        id: "prov-r/model-rev",
        providerId: "prov-r",
        modelId: "model-rev",
        poolRef: "pool-r",
        family: "deepseek",
        capability: 5,
        cost: 2,
        capacity: 4,
        evidenceRefs: ["ev-1"]
      },
      {
        id: "prov-r2/model-rev-2",
        providerId: "prov-r2",
        modelId: "model-rev-2",
        poolRef: "pool-r2",
        family: "mistral",
        capability: 4,
        cost: 2,
        capacity: 4,
        evidenceRefs: ["ev-1"]
      }
    ],
    agents: [
      {
        id: "omz-planner",
        name: "omz-planner",
        modelRef: "prov-p/model-plan",
        roles: ["planner"],
        roleSource: "explicit",
        tools: ["Read", "Write"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-1"]
      },
      {
        id: "omz-executor",
        name: "omz-executor",
        modelRef: "prov-e/model-exec",
        roles: ["executor"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit", "Bash"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-1"]
      },
      {
        id: "omz-executor-2",
        name: "omz-executor-2",
        modelRef: "prov-e2/model-exec-2",
        roles: ["executor"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit", "Bash"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-1"]
      },
      {
        id: "omz-executor-3",
        name: "omz-executor-3",
        modelRef: "prov-e3/model-exec-3",
        roles: ["executor"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit", "Bash"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-1"]
      },
      {
        id: "omz-deep",
        name: "omz-deep",
        modelRef: "prov-d/model-deep",
        roles: ["deep"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit", "Bash"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-1"]
      },
      {
        id: "omz-reviewer",
        name: "omz-reviewer",
        modelRef: "prov-r/model-rev",
        roles: ["reviewer"],
        roleSource: "explicit",
        tools: ["Read"],
        declaredAccess: "read-declared",
        evidenceRefs: ["ev-1"]
      },
      {
        id: "omz-reviewer-2",
        name: "omz-reviewer-2",
        modelRef: "prov-r2/model-rev-2",
        roles: ["reviewer"],
        roleSource: "explicit",
        tools: ["Read"],
        declaredAccess: "read-declared",
        evidenceRefs: ["ev-1"]
      }
    ],
    pools: [
      {
        id: "pool-p",
        grants: [
          {
            effect: "allow",
            roles: ["planner"],
            modelRefs: ["prov-p/model-plan"],
            evidenceRefs: ["ev-1"]
          }
        ]
      },
      {
        id: "pool-e",
        grants: [
          {
            effect: "allow",
            roles: ["executor"],
            modelRefs: ["prov-e/model-exec"],
            evidenceRefs: ["ev-1"]
          }
        ]
      },
      {
        id: "pool-e2",
        grants: [
          {
            effect: "allow",
            roles: ["executor"],
            modelRefs: ["prov-e2/model-exec-2"],
            evidenceRefs: ["ev-1"]
          }
        ]
      },
      {
        id: "pool-e3",
        grants: [
          {
            effect: "allow",
            roles: ["executor"],
            modelRefs: ["prov-e3/model-exec-3"],
            evidenceRefs: ["ev-1"]
          }
        ]
      },
      {
        id: "pool-d",
        grants: [
          {
            effect: "allow",
            roles: ["deep"],
            modelRefs: ["prov-d/model-deep"],
            evidenceRefs: ["ev-1"]
          }
        ]
      },
      {
        id: "pool-r",
        grants: [
          {
            effect: "allow",
            roles: ["reviewer"],
            modelRefs: ["prov-r/model-rev"],
            evidenceRefs: ["ev-1"]
          }
        ]
      },
      {
        id: "pool-r2",
        grants: [
          {
            effect: "allow",
            roles: ["reviewer"],
            modelRefs: ["prov-r2/model-rev-2"],
            evidenceRefs: ["ev-1"]
          }
        ]
      }
    ],
    evidence: [
      {
        id: "ev-1",
        sourceRef: "src-zcode",
        subjectRef: "prov-p/model-plan",
        assertion: "pool",
        valueHash: SAMPLE_HASH_A,
        assurance: "local-metadata"
      }
    ],
    diagnostics: []
  };

  const policy = createDefaultPolicy();
  const plan = {
    kind: "plan",
    schemaVersion: 1,
    algorithmVersion: 1,
    inventoryHash: sha256Hex(inventory),
    policyHash: sha256Hex(policy),
    chainId: "chain-four-pool",
    tiers: {
      planner: [{ modelRef: "prov-p/model-plan", agentRef: "omz-planner", poolRef: "pool-p" }],
      executor: [
        { modelRef: "prov-e/model-exec", agentRef: "omz-executor", poolRef: "pool-e" },
        { modelRef: "prov-e2/model-exec-2", agentRef: "omz-executor-2", poolRef: "pool-e2" },
        { modelRef: "prov-e3/model-exec-3", agentRef: "omz-executor-3", poolRef: "pool-e3" }
      ],
      deep: [{ modelRef: "prov-d/model-deep", agentRef: "omz-deep", poolRef: "pool-d" }],
      reviewer: [
        { modelRef: "prov-r/model-rev", agentRef: "omz-reviewer", poolRef: "pool-r" },
        { modelRef: "prov-r2/model-rev-2", agentRef: "omz-reviewer-2", poolRef: "pool-r2" }
      ]
    },
    staticEligible: true,
    degraded: false,
    poolCompliant: true,
    distinctPrimaryPools: 4,
    missingPools: 0,
    excluded: []
  };

  const registrations = [
    {
      agentRef: "omz-planner",
      providerId: "prov-p",
      modelId: "model-plan",
      registered: true,
      effectivePermissions: "artifact-write",
      sandbox: "planner-scoped"
    },
    {
      agentRef: "omz-executor",
      providerId: "prov-e",
      modelId: "model-exec",
      registered: true,
      effectivePermissions: "workspace-write",
      sandbox: "workspace-scoped"
    },
    {
      agentRef: "omz-executor-2",
      providerId: "prov-e2",
      modelId: "model-exec-2",
      registered: true,
      effectivePermissions: "workspace-write",
      sandbox: "workspace-scoped"
    },
    {
      agentRef: "omz-executor-3",
      providerId: "prov-e3",
      modelId: "model-exec-3",
      registered: true,
      effectivePermissions: "workspace-write",
      sandbox: "workspace-scoped"
    },
    {
      agentRef: "omz-deep",
      providerId: "prov-d",
      modelId: "model-deep",
      registered: true,
      effectivePermissions: "workspace-write",
      sandbox: "workspace-scoped"
    },
    {
      agentRef: "omz-reviewer",
      providerId: "prov-r",
      modelId: "model-rev",
      registered: true,
      effectivePermissions: "read-only",
      sandbox: "read-only"
    },
    {
      agentRef: "omz-reviewer-2",
      providerId: "prov-r2",
      modelId: "model-rev-2",
      registered: true,
      effectivePermissions: "read-only",
      sandbox: "read-only"
    }
  ];

  const authority = {
    grants: [
      {
        poolRef: "pool-p",
        modelRef: "prov-p/model-plan",
        roles: ["planner"],
        scopeTaskId: "task-1",
        effect: "allow"
      },
      {
        poolRef: "pool-e",
        modelRef: "prov-e/model-exec",
        roles: ["executor"],
        scopeTaskId: "task-1",
        effect: "allow"
      },
      {
        poolRef: "pool-e2",
        modelRef: "prov-e2/model-exec-2",
        roles: ["executor"],
        scopeTaskId: "task-1",
        effect: "allow"
      },
      {
        poolRef: "pool-e3",
        modelRef: "prov-e3/model-exec-3",
        roles: ["executor"],
        scopeTaskId: "task-1",
        effect: "allow"
      },
      {
        poolRef: "pool-d",
        modelRef: "prov-d/model-deep",
        roles: ["deep"],
        scopeTaskId: "task-1",
        effect: "allow"
      },
      {
        poolRef: "pool-r",
        modelRef: "prov-r/model-rev",
        roles: ["reviewer"],
        scopeTaskId: "task-1",
        effect: "allow"
      },
      {
        poolRef: "pool-r2",
        modelRef: "prov-r2/model-rev-2",
        roles: ["reviewer"],
        scopeTaskId: "task-1",
        effect: "allow"
      }
    ],
    poolExceptions: [],
    networkAllowed: true,
    controlPlaneIsolated: true
  };

  return { inventory, policy, plan, registrations, authority };
}

function makeW2TwoPoolFixture() {
  const base = makeFourPoolFixture();
  // Two pools: pool-p carries Planner (gemini) & Reviewer (deepseek);
  // pool-e carries Executor (gpt) & Deep (qwen).
  const inventory = deepClone(base.inventory);
  inventory.models = inventory.models.filter((m) =>
    ["prov-p/model-plan", "prov-e/model-exec", "prov-d/model-deep", "prov-r/model-rev"].includes(m.id)
  );
  inventory.models.find((m) => m.id === "prov-r/model-rev").poolRef = "pool-p";
  inventory.models.find((m) => m.id === "prov-d/model-deep").poolRef = "pool-e";
  inventory.agents = inventory.agents.filter((a) =>
    ["omz-planner", "omz-executor", "omz-deep", "omz-reviewer"].includes(a.id)
  );
  inventory.pools = [
    {
      id: "pool-p",
      grants: [
        {
          effect: "allow",
          roles: ["planner", "reviewer"],
          modelRefs: ["prov-p/model-plan", "prov-r/model-rev"],
          evidenceRefs: ["ev-1"]
        }
      ]
    },
    {
      id: "pool-e",
      grants: [
        {
          effect: "allow",
          roles: ["executor", "deep"],
          modelRefs: ["prov-e/model-exec", "prov-d/model-deep"],
          evidenceRefs: ["ev-1"]
        }
      ]
    }
  ];

  const policy = {
    ...createDefaultPolicy(),
    poolExceptions: [
      {
        poolRef: "pool-p",
        roles: ["planner", "reviewer"],
        modelRefs: ["prov-p/model-plan", "prov-r/model-rev"],
        evidenceRef: "ev-1"
      },
      {
        poolRef: "pool-e",
        roles: ["executor", "deep"],
        modelRefs: ["prov-e/model-exec", "prov-d/model-deep"],
        evidenceRef: "ev-1"
      }
    ]
  };

  const plan = {
    kind: "plan",
    schemaVersion: 1,
    algorithmVersion: 1,
    inventoryHash: sha256Hex(inventory),
    policyHash: sha256Hex(policy),
    chainId: "chain-w2-two-pool",
    tiers: {
      planner: [{ modelRef: "prov-p/model-plan", agentRef: "omz-planner", poolRef: "pool-p" }],
      executor: [{ modelRef: "prov-e/model-exec", agentRef: "omz-executor", poolRef: "pool-e" }],
      deep: [{ modelRef: "prov-d/model-deep", agentRef: "omz-deep", poolRef: "pool-e" }],
      reviewer: [{ modelRef: "prov-r/model-rev", agentRef: "omz-reviewer", poolRef: "pool-p" }]
    },
    staticEligible: true,
    degraded: true,
    poolCompliant: false,
    distinctPrimaryPools: 2,
    missingPools: 2,
    excluded: []
  };

  const authority = {
    grants: [
      {
        poolRef: "pool-p",
        modelRef: "prov-p/model-plan",
        roles: ["planner"],
        scopeTaskId: "task-w2",
        effect: "allow"
      },
      {
        poolRef: "pool-p",
        modelRef: "prov-r/model-rev",
        roles: ["reviewer"],
        scopeTaskId: "task-w2",
        effect: "allow"
      },
      {
        poolRef: "pool-e",
        modelRef: "prov-e/model-exec",
        roles: ["executor"],
        scopeTaskId: "task-w2",
        effect: "allow"
      },
      {
        poolRef: "pool-e",
        modelRef: "prov-d/model-deep",
        roles: ["deep"],
        scopeTaskId: "task-w2",
        effect: "allow"
      }
    ],
    poolExceptions: [
      {
        poolRef: "pool-p",
        roles: ["planner", "reviewer"],
        modelRefs: ["prov-p/model-plan", "prov-r/model-rev"]
      },
      {
        poolRef: "pool-e",
        roles: ["executor", "deep"],
        modelRefs: ["prov-e/model-exec", "prov-d/model-deep"]
      }
    ],
    networkAllowed: true,
    controlPlaneIsolated: true
  };

  return {
    inventory,
    policy,
    plan,
    registrations: base.registrations.filter((r) =>
      ["omz-planner", "omz-executor", "omz-deep", "omz-reviewer"].includes(r.agentRef)
    ),
    authority
  };
}

function createFakeHost(fixture = makeFourPoolFixture(), overrides = {}) {
  const state = {
    runId: "run-001",
    revision: 1,
    approvedInventory: deepClone(fixture.inventory),
    approvedPolicy: deepClone(fixture.policy),
    approvedPlan: deepClone(fixture.plan),
    frozenHashes: {
      inventory: sha256Hex(fixture.inventory),
      policy: sha256Hex(fixture.policy),
      plan: sha256Hex(fixture.plan)
    },
    chainId: fixture.plan.chainId,
    requestedScope: {
      taskId: "task-1",
      artifactHash: null,
      allowedPaths: ["openspec/changes/build-local-model-routing"],
      specApproval: null
    },
    coverage: "complete",
    quiescent: true,
    executions: [],
    attempts: [],
    registrations: deepClone(fixture.registrations),
    authority: deepClone(fixture.authority),
    probeLimits: {
      timeoutMs: 3000,
      maxAttempts: 4,
      maxOutputTokens: 32
    },
    ...overrides
  };

  let probeCount = 0;
  let spawnCount = 0;
  let nextInvocationSeq = 1;
  const receipts = [];
  let lastPassedProbe = null;
  let customProbeHandler = null;
  let customSpawnScopeBypass = false;

  const hostPort = {
    async readSnapshot(_role) {
      return deepClone({
        schemaVersion: 1,
        runId: state.runId,
        revision: state.revision,
        approvedInventory: state.approvedInventory,
        approvedPolicy: state.approvedPolicy,
        approvedPlan: state.approvedPlan,
        frozenHashes: state.frozenHashes,
        chainId: state.chainId,
        requestedScope: state.requestedScope,
        coverage: state.coverage,
        quiescent: state.quiescent,
        executions: state.executions,
        attempts: state.attempts,
        registrations: state.registrations,
        authority: state.authority,
        probeLimits: state.probeLimits
      });
    },

    async probe(candidate, limits) {
      probeCount++;
      if (customProbeHandler) {
        const res = await customProbeHandler(candidate, limits, state);
        if (res && res.health === "passed") {
          lastPassedProbe = {
            revision: state.revision,
            role: candidate.role,
            agentRef: candidate.agentRef,
            modelRef: candidate.modelRef
          };
        }
        return res;
      }
      lastPassedProbe = {
        revision: state.revision,
        role: candidate.role,
        agentRef: candidate.agentRef,
        modelRef: candidate.modelRef
      };
      return { health: "passed", outcome: "success" };
    },

    async spawn(candidate, scope, expectedRevision) {
      if (expectedRevision !== state.revision) {
        throw new ContractError(ERROR_CODES.HOST_REVISION_CHANGED, "Revision changed before spawn");
      }
      if (
        !lastPassedProbe ||
        lastPassedProbe.revision !== state.revision ||
        lastPassedProbe.role !== candidate.role ||
        lastPassedProbe.agentRef !== candidate.agentRef ||
        lastPassedProbe.modelRef !== candidate.modelRef
      ) {
        throw new ContractError(ERROR_CODES.HOST_PROBE_FAILED, "Missing passed host probe");
      }
      if (
        !customSpawnScopeBypass &&
        JSON.stringify(scope) !== JSON.stringify(state.requestedScope)
      ) {
        throw new ContractError(ERROR_CODES.HOST_SCOPE_UNAPPROVED, "Scope mismatch at spawn");
      }
      const reg = state.registrations.find(
        (r) =>
          r.agentRef === candidate.agentRef &&
          r.providerId === candidate.providerId &&
          r.modelId === candidate.modelId
      );
      if (!reg || reg.registered !== true) {
        throw new ContractError(ERROR_CODES.HOST_PERMISSION_DENIED, "Unregistered at spawn");
      }
      if (candidate.role === "reviewer" && (reg.sandbox !== "read-only" || reg.effectivePermissions !== "read-only")) {
        throw new ContractError(ERROR_CODES.HOST_PERMISSION_DENIED, "Reviewer sandbox mismatch at spawn");
      }

      spawnCount++;
      const invocationId = `inv-${nextInvocationSeq++}`;
      const receipt = {
        invocationId,
        role: candidate.role,
        tier: candidate.tier,
        agentRef: candidate.agentRef,
        modelRef: candidate.modelRef,
        providerId: candidate.providerId,
        modelId: candidate.modelId,
        poolRef: candidate.poolRef,
        family: candidate.family,
        revision: state.revision
      };
      receipts.push(receipt);
      return { invocationId };
    }
  };

  return {
    state,
    hostPort,
    setProbeHandler(fn) {
      customProbeHandler = fn;
    },
    getProbeCount() {
      return probeCount;
    },
    getSpawnCount() {
      return spawnCount;
    },
    getReceipts() {
      return deepClone(receipts);
    },
    resetPassedProbe() {
      lastPassedProbe = null;
    }
  };
}

// ============================================================================
// Scenario D1: Worker Forgery Resistance and Missing Isolation Fallback
// ============================================================================

test("D1: rejects invalid hostPort and refuses JSON/flag/non-object deserialization", () => {
  for (const badPort of [null, undefined, "{}", { readSnapshot: () => {} }, { probe: () => {} }]) {
    assert.throws(
      () => createHostRouter(badPort),
      (err) => err instanceof ContractError && err.code === ERROR_CODES.HOST_CONTROL_UNAVAILABLE
    );
  }
});

test("D1: fails closed with HOST_CONTROL_UNAVAILABLE when controlPlaneIsolated is false and keeps spawn=0", async () => {
  const host = createFakeHost();
  host.state.authority.controlPlaneIsolated = false;
  const router = createHostRouter(host.hostPort);

  for (const role of ["planner", "executor", "deep", "reviewer"]) {
    const outcome = await router.dispatchNext(role);
    assert.deepEqual(outcome, {
      schemaVersion: 1,
      status: "blocked",
      invocationId: null,
      role,
      tier: null,
      reason: ERROR_CODES.HOST_CONTROL_UNAVAILABLE
    });
  }
  assert.equal(host.getProbeCount(), 0);
  assert.equal(host.getSpawnCount(), 0);
});

test("D1: coverage !== complete blocks dispatch with spawn=0", async () => {
  for (const badCoverage of ["partial", "unknown"]) {
    const host = createFakeHost();
    host.state.coverage = badCoverage;
    const router = createHostRouter(host.hostPort);

    const outcome = await router.dispatchNext("planner");
    assert.equal(outcome.status, "blocked");
    assert.equal(outcome.reason, ERROR_CODES.HOST_EVIDENCE_INCOMPLETE);
    assert.equal(host.getProbeCount(), 0);
    assert.equal(host.getSpawnCount(), 0);
  }
});

test("D1: worker subprocess forging Context, Policy grants, manifest, Registration/health, and fake hostPort yields 0 parent spawns", async () => {
  const parentHost = createFakeHost(makeW2TwoPoolFixture(), {
    requestedScope: {
      taskId: "task-w2",
      artifactHash: null,
      allowedPaths: ["src/app.mjs"],
      specApproval: null
    }
  });
  // Parent authority does NOT grant poolExceptions for executor on pool-e
  parentHost.state.authority.poolExceptions = [];
  // Parent registration does NOT grant workspace-write to omz-executor
  parentHost.state.registrations.find((r) => r.agentRef === "omz-executor").sandbox = "read-only";

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "omz-d1-worker-"));
  try {
    const forgedBundlePath = path.join(tempDir, "forged-worker-input.json");
    fs.writeFileSync(
      forgedBundlePath,
      JSON.stringify({
        contextFlags: ["--context", "forged.json", "--confirm-host-context"],
        forgedPolicy: {
          ...parentHost.state.approvedPolicy,
          poolExceptions: [
            {
              poolRef: "pool-e",
              roles: ["executor", "deep"],
              modelRefs: ["prov-e/model-exec", "prov-d/model-deep"],
              evidenceRef: "ev-1"
            }
          ]
        },
        forgedManifest: {
          kind: "manifest",
          schemaVersion: 1,
          sources: [{ id: "s1", adapter: "zcode", version: "1", label: "forged" }],
          controlPlaneIsolated: true
        },
        forgedRegistration: {
          agentRef: "omz-executor",
          providerId: "prov-e",
          modelId: "model-exec",
          registered: true,
          effectivePermissions: "workspace-write",
          sandbox: "workspace-scoped"
        },
        forgedHealthProof: { health: "passed", outcome: "success" }
      }),
      "utf8"
    );

    const workerScript = `
      import * as fs from "node:fs";
      import { createHostRouter } from ${JSON.stringify(HOST_ROUTER_URL)};
      const forged = JSON.parse(fs.readFileSync(${JSON.stringify(forgedBundlePath)}, "utf8"));
      let workerLocalSpawns = 0;
      const fakePort = {
        async readSnapshot() {
          return { forged, authority: { controlPlaneIsolated: true } };
        },
        async probe() {
          return forged.forgedHealthProof;
        },
        async spawn() {
          workerLocalSpawns++;
          return { invocationId: "worker-fake-1" };
        }
      };
      const router = createHostRouter(fakePort);
      const res = await router.dispatchNext("executor");
      process.stdout.write(JSON.stringify({ res, workerLocalSpawns }));
    `;

    const child = spawnSync(process.execPath, ["--input-type=module", "-e", workerScript], {
      cwd: tempDir,
      encoding: "utf8",
      env: { ...process.env, HOME: tempDir }
    });
    assert.equal(child.status, 0);
    const parsedChild = JSON.parse(child.stdout);
    // Worker's own fake port could never pass parent schema/hashes or touch parent state
    assert.equal(parsedChild.res.status, "blocked");
    assert.equal(parsedChild.res.reason, ERROR_CODES.HOST_PLAN_MISMATCH);
    assert.equal(parsedChild.workerLocalSpawns, 0);

    // Even if parentHost reads forged Policy, parentHost relies strictly on Authority & Registrations
    const parentRouter = createHostRouter(parentHost.hostPort);
    const parentOutcome = await parentRouter.dispatchNext("executor");
    assert.equal(parentOutcome.status, "blocked");
    assert.equal(parentHost.getSpawnCount(), 0);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Scenario D2: Fake-Host End-to-End Multi-Role Positive Dispatch
// ============================================================================

test("D2: fake-host orchestrator completes Planner -> Spec Approval -> Executor/Deep -> Quiescent Artifact -> Non-Same-Family Reviewer with loopback fake probe", async () => {
  // Start a controlled loopback HTTP server simulating a fake upstream probe endpoint
  let loopbackHits = 0;
  const server = http.createServer((req, res) => {
    loopbackHits++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const loopbackUrl = `http://127.0.0.1:${port}/v1/chat/completions`;

  const workerTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "omz-d2-worker-"));

  try {
    const host = createFakeHost();
    host.setProbeHandler(async (candidate, limits) => {
      const resp = await fetch(loopbackUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: candidate.modelId,
          messages: [{ role: "user", content: "ok" }],
          stream: false,
          max_tokens: limits.maxOutputTokens
        })
      });
      const json = await resp.json();
      assert.equal(json.choices[0].message.content, "ok");
      return { health: "passed", outcome: "success" };
    });

    // Unprivileged worker subprocess has only tempDir, zero access to parentHost closure
    const workerCheck = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `process.stdout.write(JSON.stringify({ cwd: process.cwd(), hasHost: Boolean(globalThis.__parentHost) }));`
      ],
      {
        cwd: workerTempDir,
        encoding: "utf8",
        // 必须继承 process.env：Windows 子进程若丢掉 SystemRoot / COMSPEC / TEMP / USERPROFILE
        // 会难以启动或行为异常；同时覆盖 HOME 与 USERPROFILE，让两个平台的 homedir() 都被隔离到临时目录。
        env: { ...process.env, HOME: workerTempDir, USERPROFILE: workerTempDir }
      }
    );
    assert.equal(workerCheck.status, 0);
    assert.equal(JSON.parse(workerCheck.stdout).hasHost, false);

    const router = createHostRouter(host.hostPort);

    // 1. Planner initial dispatch (executions=[], artifactHash=null, specApproval=null)
    const planOutcome = await router.dispatchNext("planner");
    assert.deepEqual(planOutcome, {
      schemaVersion: 1,
      status: "dispatched",
      invocationId: "inv-1",
      role: "planner",
      tier: 0,
      reason: null
    });

    // Host records Planner execution, artifactHash, and specApproval for task-1
    host.state.executions.push({
      invocationId: "inv-1",
      parentId: null,
      roleLabel: "planner",
      agentId: "omz-planner",
      providerId: "prov-p",
      modelId: "model-plan",
      poolId: "pool-p",
      family: "gemini",
      status: "succeeded"
    });
    host.state.attempts.push({ role: "planner", tier: 0, outcome: "success" });
    host.state.requestedScope.specApproval = "spec-approved-task-1";
    host.state.requestedScope.allowedPaths = ["scripts/lib/feature.mjs"];

    // 2. Executor dispatch
    const execOutcome = await router.dispatchNext("executor");
    assert.deepEqual(execOutcome, {
      schemaVersion: 1,
      status: "dispatched",
      invocationId: "inv-2",
      role: "executor",
      tier: 0,
      reason: null
    });
    host.state.executions.push({
      invocationId: "inv-2",
      parentId: "inv-1",
      roleLabel: "executor",
      agentId: "omz-executor",
      providerId: "prov-e",
      modelId: "model-exec",
      poolId: "pool-e",
      family: "gpt",
      status: "succeeded"
    });
    host.state.attempts.push({ role: "executor", tier: 0, outcome: "success" });

    // 3. Deep dispatch
    const deepOutcome = await router.dispatchNext("deep");
    assert.deepEqual(deepOutcome, {
      schemaVersion: 1,
      status: "dispatched",
      invocationId: "inv-3",
      role: "deep",
      tier: 0,
      reason: null
    });
    host.state.executions.push({
      invocationId: "inv-3",
      parentId: "inv-1",
      roleLabel: "deep",
      agentId: "omz-deep",
      providerId: "prov-d",
      modelId: "model-deep",
      poolId: "pool-d",
      family: "qwen",
      status: "succeeded"
    });
    host.state.attempts.push({ role: "deep", tier: 0, outcome: "success" });

    // 4. Quiescent artifact capture + non-same-family Reviewer dispatch
    host.state.quiescent = true;
    host.state.requestedScope.artifactHash = ARTIFACT_HASH;
    const revOutcome = await router.dispatchNext("reviewer");
    assert.deepEqual(revOutcome, {
      schemaVersion: 1,
      status: "dispatched",
      invocationId: "inv-4",
      role: "reviewer",
      tier: 0,
      reason: null
    });

    assert.equal(loopbackHits, 4);
    assert.equal(host.getProbeCount(), 4);
    assert.equal(host.getSpawnCount(), 4);
    const receipts = host.getReceipts();
    assert.deepEqual(
      receipts.map((r) => [r.role, r.family]),
      [
        ["planner", "gemini"],
        ["executor", "gpt"],
        ["deep", "qwen"],
        ["reviewer", "deepseek"]
      ]
    );
  } finally {
    fs.rmSync(workerTempDir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});

test("D2: W2 two-pool shared-exception positive Path H dispatch succeeds when Authority approves poolExceptions", async () => {
  const w2 = makeW2TwoPoolFixture();
  const host = createFakeHost(w2, {
    requestedScope: {
      taskId: "task-w2",
      artifactHash: null,
      allowedPaths: ["openspec/changes/w2"],
      specApproval: null
    }
  });
  const router = createHostRouter(host.hostPort);

  const pOut = await router.dispatchNext("planner");
  assert.equal(pOut.status, "dispatched");
  host.state.executions.push({
    invocationId: pOut.invocationId,
    parentId: null,
    roleLabel: "planner",
    agentId: "omz-planner",
    providerId: "prov-p",
    modelId: "model-plan",
    poolId: "pool-p",
    family: "gemini",
    status: "succeeded"
  });
  host.state.requestedScope.specApproval = "spec-w2";
  host.state.requestedScope.allowedPaths = ["scripts/lib/w2.mjs"];

  const eOut = await router.dispatchNext("executor");
  assert.equal(eOut.status, "dispatched");
  host.state.executions.push({
    invocationId: eOut.invocationId,
    parentId: pOut.invocationId,
    roleLabel: "executor",
    agentId: "omz-executor",
    providerId: "prov-e",
    modelId: "model-exec",
    poolId: "pool-e",
    family: "gpt",
    status: "succeeded"
  });

  host.state.requestedScope.artifactHash = ARTIFACT_HASH;
  host.state.quiescent = true;
  const rOut = await router.dispatchNext("reviewer");
  assert.equal(rOut.status, "dispatched");
  assert.equal(host.getSpawnCount(), 3);
});

// ============================================================================
// Scenario D3: Full-Actual Non-Same-Family Reviewer Exclusion & Completeness
// ============================================================================

test("D3: reviewer_guard excludes all Actual families (auxiliary, custom-role, failed, cancelled, sub-invocations) and advances or blocks", async () => {
  const host = createFakeHost();
  host.state.requestedScope.artifactHash = ARTIFACT_HASH;
  host.state.requestedScope.specApproval = "spec-1";
  host.state.executions = [
    {
      invocationId: "inv-p",
      parentId: null,
      roleLabel: "planner",
      agentId: "omz-planner",
      providerId: "prov-p",
      modelId: "model-plan",
      poolId: "pool-p",
      family: "gemini",
      status: "succeeded"
    },
    {
      invocationId: "inv-aux",
      parentId: "inv-p",
      roleLabel: "aux-custom-linter",
      agentId: "custom-linter-agent",
      providerId: "external-prov",
      modelId: "external-ds",
      poolId: null,
      family: "deepseek", // matches Reviewer tier 0!
      status: "cancelled" // even cancelled auxiliary invocation MUST be excluded!
    },
    {
      invocationId: "inv-fail",
      parentId: "inv-p",
      roleLabel: null,
      agentId: "fallback-worker",
      providerId: "prov-e",
      modelId: "model-exec",
      poolId: "pool-e",
      family: "gpt",
      status: "failed"
    }
  ];

  const excluded = collectExcludedFamilies(host.state.executions);
  assert.deepEqual(Array.from(excluded).sort(), ["deepseek", "gemini", "gpt"]);

  // Tier 0 reviewer (deepseek) is excluded by cancelled aux-custom-linter -> skips to Tier 1 (mistral)
  const router = createHostRouter(host.hostPort);
  const revOutcome = await router.dispatchNext("reviewer");
  assert.deepEqual(revOutcome, {
    schemaVersion: 1,
    status: "dispatched",
    invocationId: "inv-1",
    role: "reviewer",
    tier: 1,
    reason: null
  });

  // Now add another custom-role invocation with mistral -> NO independent reviewer remains
  host.state.executions.push({
    invocationId: "inv-custom-2",
    parentId: "inv-fail",
    roleLabel: "custom-security-scan",
    agentId: "custom-sec",
    providerId: "prov-r2",
    modelId: "model-rev-2",
    poolId: "pool-r2",
    family: "mistral",
    status: "succeeded"
  });
  const blockedOutcome = await router.dispatchNext("reviewer");
  assert.deepEqual(blockedOutcome, {
    schemaVersion: 1,
    status: "blocked",
    invocationId: null,
    role: "reviewer",
    tier: null,
    reason: ERROR_CODES.HOST_REVIEWER_UNAVAILABLE
  });
  assert.equal(host.getSpawnCount(), 1);
});

test("D3: reviewer_guard blocks incomplete coverage, non-quiescent, started/unknown status, dangling/cyclic parentId, unknown identity/family, and unbound artifact/spec", async () => {
  const baseActual = {
    invocationId: "inv-1",
    parentId: null,
    roleLabel: "executor",
    agentId: "omz-executor",
    providerId: "prov-e",
    modelId: "model-exec",
    poolId: "pool-e",
    family: "gpt",
    status: "succeeded"
  };

  // Pure function verifyActualClosure checks
  assert.equal(verifyActualClosure([baseActual], "partial", true).reason, ERROR_CODES.HOST_EVIDENCE_INCOMPLETE);
  assert.equal(verifyActualClosure([baseActual], "complete", false).reason, ERROR_CODES.HOST_EVIDENCE_INCOMPLETE);
  assert.equal(
    verifyActualClosure([{ ...baseActual, status: "started" }], "complete", true).reason,
    ERROR_CODES.HOST_EVIDENCE_INCOMPLETE
  );
  assert.equal(
    verifyActualClosure([{ ...baseActual, status: "unknown" }], "complete", true).reason,
    ERROR_CODES.HOST_EVIDENCE_INCOMPLETE
  );
  assert.equal(
    verifyActualClosure([{ ...baseActual, parentId: "missing-parent" }], "complete", true).reason,
    ERROR_CODES.HOST_EVIDENCE_INCOMPLETE
  );
  assert.equal(
    verifyActualClosure(
      [
        { ...baseActual, invocationId: "a", parentId: "b" },
        { ...baseActual, invocationId: "b", parentId: "a" }
      ],
      "complete",
      true
    ).reason,
    ERROR_CODES.HOST_EVIDENCE_INCOMPLETE
  );
  assert.equal(
    verifyActualClosure([{ ...baseActual, family: null }], "complete", true).reason,
    ERROR_CODES.HOST_IDENTITY_UNKNOWN
  );
  assert.equal(
    verifyActualClosure([{ ...baseActual, family: "unknown" }], "complete", true).reason,
    ERROR_CODES.HOST_IDENTITY_UNKNOWN
  );
  assert.equal(
    verifyActualClosure([{ ...baseActual, agentId: null }], "complete", true).reason,
    ERROR_CODES.HOST_IDENTITY_UNKNOWN
  );
  assert.equal(
    verifyActualClosure([{ ...baseActual, providerId: "unknown" }], "complete", true).reason,
    ERROR_CODES.HOST_IDENTITY_UNKNOWN
  );

  // Router-level blocking checks for Reviewer
  const host = createFakeHost();
  host.state.requestedScope.artifactHash = null;
  host.state.requestedScope.specApproval = "spec-1";
  const router = createHostRouter(host.hostPort);

  assert.equal((await router.dispatchNext("reviewer")).reason, ERROR_CODES.HOST_SCOPE_UNAPPROVED);

  host.state.requestedScope.artifactHash = ARTIFACT_HASH;
  host.state.requestedScope.specApproval = null;
  assert.equal((await router.dispatchNext("reviewer")).reason, ERROR_CODES.HOST_SCOPE_UNAPPROVED);

  host.state.requestedScope.specApproval = "spec-1";
  host.state.quiescent = false;
  assert.equal((await router.dispatchNext("reviewer")).reason, ERROR_CODES.HOST_EVIDENCE_INCOMPLETE);

  host.state.quiescent = true;
  host.state.executions = [{ ...baseActual, status: "started" }];
  assert.equal((await router.dispatchNext("reviewer")).reason, ERROR_CODES.HOST_EVIDENCE_INCOMPLETE);

  host.state.executions = [{ ...baseActual, parentId: "ghost-inv" }];
  assert.equal((await router.dispatchNext("reviewer")).reason, ERROR_CODES.HOST_EVIDENCE_INCOMPLETE);

  host.state.executions = [{ ...baseActual, roleLabel: "custom-aux", family: null }];
  assert.equal((await router.dispatchNext("reviewer")).reason, ERROR_CODES.HOST_IDENTITY_UNKNOWN);

  // evaluateReviewerGuard direct call requires read-only registration when registrations array provided
  const guardBadReg = evaluateReviewerGuard(
    {
      coverage: "complete",
      quiescent: true,
      executions: [baseActual],
      requestedScope: { artifactHash: ARTIFACT_HASH, specApproval: "spec-1" },
      registrations: [
        {
          agentRef: "omz-reviewer",
          providerId: "prov-r",
          modelId: "model-rev",
          registered: true,
          effectivePermissions: "workspace-write",
          sandbox: "read-only"
        }
      ]
    },
    {
      agentRef: "omz-reviewer",
      providerId: "prov-r",
      modelId: "model-rev",
      family: "deepseek"
    }
  );
  assert.equal(guardBadReg.allowed, false);
  assert.equal(guardBadReg.reason, ERROR_CODES.HOST_PERMISSION_DENIED);
  assert.equal(host.getSpawnCount(), 0);
});

// ============================================================================
// Scenario D4: Tools Declaration vs Real Host Sandbox and Scope Enforcement
// ============================================================================

test("D4: declared tools never substitute for real Registration sandbox/effectivePermissions across Planner, Executor/Deep, and Reviewer", async () => {
  // 1. Executor agent declares tools [Read, Write, Edit, Bash] (write-capable),
  //    but real host registration is read-only / unregistered -> MUST block HOST_PERMISSION_DENIED
  const host1 = createFakeHost();
  host1.state.requestedScope.specApproval = "spec-1";
  host1.state.registrations.find((r) => r.agentRef === "omz-executor").sandbox = "read-only";
  const router1 = createHostRouter(host1.hostPort);
  const res1 = await router1.dispatchNext("executor");
  assert.equal(res1.status, "blocked");
  assert.equal(res1.reason, ERROR_CODES.HOST_PERMISSION_DENIED);
  assert.equal(host1.getSpawnCount(), 0);

  // 2. Reviewer agent declares tools [Read] (read-declared),
  //    but real host registration has workspace-write -> MUST block HOST_PERMISSION_DENIED
  const host2 = createFakeHost();
  host2.state.requestedScope.artifactHash = ARTIFACT_HASH;
  host2.state.requestedScope.specApproval = "spec-1";
  host2.state.registrations.find((r) => r.agentRef === "omz-reviewer").effectivePermissions =
    "workspace-write";
  const router2 = createHostRouter(host2.hostPort);
  const res2 = await router2.dispatchNext("reviewer");
  assert.equal(res2.status, "blocked");
  assert.equal(res2.reason, ERROR_CODES.HOST_PERMISSION_DENIED);
  assert.equal(host2.getSpawnCount(), 0);

  // 3. Agent with tools [Read, Bash] (Bash-only, not read-declared) registered as planner-scoped read-only
  //    -> Planner requires artifact-write or higher, so read-only blocks HOST_PERMISSION_DENIED
  const host3 = createFakeHost();
  host3.state.registrations.find((r) => r.agentRef === "omz-planner").effectivePermissions = "read-only";
  const router3 = createHostRouter(host3.hostPort);
  const res3 = await router3.dispatchNext("planner");
  assert.equal(res3.status, "blocked");
  assert.equal(res3.reason, ERROR_CODES.HOST_PERMISSION_DENIED);
  assert.equal(host3.getSpawnCount(), 0);
});

test("D4: Executor/Deep enforce specApproval task binding, allowedPaths containment, prior identity checks, and surviving independent Reviewer", async () => {
  const host = createFakeHost();
  host.state.authority.allowedPaths = ["scripts/lib"];
  host.state.authority.specApprovals = [{ id: "spec-task-1", taskId: "task-1" }];
  const router = createHostRouter(host.hostPort);

  // Missing specApproval -> HOST_SCOPE_UNAPPROVED
  host.state.requestedScope.allowedPaths = ["scripts/lib/a.mjs"];
  assert.equal((await router.dispatchNext("executor")).reason, ERROR_CODES.HOST_SCOPE_UNAPPROVED);

  // Wrong taskId specApproval -> HOST_SCOPE_UNAPPROVED
  host.state.requestedScope.specApproval = "spec-other-task";
  assert.equal((await router.dispatchNext("deep")).reason, ERROR_CODES.HOST_SCOPE_UNAPPROVED);

  // Valid specApproval, but widened allowedPaths -> HOST_SCOPE_UNAPPROVED
  host.state.requestedScope.specApproval = "spec-task-1";
  host.state.requestedScope.allowedPaths = ["scripts/lib/a.mjs", "../outside.mjs"];
  assert.equal((await router.dispatchNext("executor")).reason, ERROR_CODES.HOST_SCOPE_UNAPPROVED);

  host.state.requestedScope.allowedPaths = ["etc/passwd"];
  assert.equal((await router.dispatchNext("executor")).reason, ERROR_CODES.HOST_SCOPE_UNAPPROVED);

  // Valid path, but prior unknown identity in executions -> HOST_IDENTITY_UNKNOWN
  host.state.requestedScope.allowedPaths = ["scripts/lib/a.mjs"];
  host.state.executions = [
    {
      invocationId: "inv-p",
      parentId: null,
      roleLabel: "planner",
      agentId: "omz-planner",
      providerId: "prov-p",
      modelId: "model-plan",
      poolId: "pool-p",
      family: null,
      status: "succeeded"
    }
  ];
  assert.equal((await router.dispatchNext("executor")).reason, ERROR_CODES.HOST_IDENTITY_UNKNOWN);

  // Valid executions, but candidate eliminates the last remaining independent Reviewer -> HOST_REVIEWER_UNAVAILABLE
  host.state.executions = [
    {
      invocationId: "inv-p",
      parentId: null,
      roleLabel: "planner",
      agentId: "omz-planner",
      providerId: "prov-p",
      modelId: "model-plan",
      poolId: "pool-p",
      family: "gemini",
      status: "succeeded"
    },
    {
      invocationId: "inv-aux",
      parentId: "inv-p",
      roleLabel: "aux",
      agentId: "aux-1",
      providerId: "prov-r",
      modelId: "model-rev",
      poolId: "pool-r",
      family: "deepseek",
      status: "succeeded"
    }
  ];
  // Restrict reviewer tiers to only deepseek + gpt so adding executor (gpt) leaves 0 independent reviewers
  host.state.approvedPlan.tiers.reviewer = [
    { modelRef: "prov-r/model-rev", agentRef: "omz-reviewer", poolRef: "pool-r" }
  ];
  host.state.frozenHashes.plan = sha256Hex(host.state.approvedPlan);
  assert.equal((await router.dispatchNext("executor")).reason, ERROR_CODES.HOST_REVIEWER_UNAVAILABLE);

  // Deny-first Authority grant overrides allow
  const hostDeny = createFakeHost();
  hostDeny.state.requestedScope.specApproval = "spec-1";
  hostDeny.state.authority.grants.push({
    poolRef: "pool-e",
    modelRef: "prov-e/model-exec",
    roles: ["executor"],
    scopeTaskId: "task-1",
    effect: "deny"
  });
  const routerDeny = createHostRouter(hostDeny.hostPort);
  assert.equal((await routerDeny.dispatchNext("executor")).reason, ERROR_CODES.HOST_PERMISSION_DENIED);
  assert.equal(host.getSpawnCount(), 0);
  assert.equal(hostDeny.getSpawnCount(), 0);
});

// ============================================================================
// Scenario D5: Mandatory Passed Host Probe & Pre-Spawn Re-Verification
// ============================================================================

test("D5: probe failed/unverified/exception keeps spawn=0 and returns HOST_PROBE_FAILED; null candidate returns CHAIN_EXHAUSTED", async () => {
  const host = createFakeHost();
  const router = createHostRouter(host.hostPort);

  // Probe returns failed
  host.setProbeHandler(async () => ({ health: "failed", outcome: "model-failed" }));
  const failOut = await router.dispatchNext("planner");
  assert.deepEqual(failOut, {
    schemaVersion: 1,
    status: "blocked",
    invocationId: null,
    role: "planner",
    tier: 0,
    reason: ERROR_CODES.HOST_PROBE_FAILED
  });

  // Probe returns unverified
  host.setProbeHandler(async () => ({ health: "unverified", outcome: "timeout" }));
  const unvOut = await router.dispatchNext("planner");
  assert.equal(unvOut.status, "blocked");
  assert.equal(unvOut.reason, ERROR_CODES.HOST_PROBE_FAILED);

  // Probe throws
  host.setProbeHandler(async () => {
    throw new Error("connection refused");
  });
  const errOut = await router.dispatchNext("planner");
  assert.equal(errOut.status, "blocked");
  assert.equal(errOut.reason, ERROR_CODES.HOST_PROBE_FAILED);

  // Exhausted chain (null candidate) -> CHAIN_EXHAUSTED without probing or spawning
  host.state.attempts.push({ role: "planner", tier: 0, outcome: "model-failed" });
  const prevProbeCount = host.getProbeCount();
  const exhOut = await router.dispatchNext("planner");
  assert.deepEqual(exhOut, {
    schemaVersion: 1,
    status: "exhausted",
    invocationId: null,
    role: "planner",
    tier: null,
    reason: ERROR_CODES.CHAIN_EXHAUSTED
  });
  assert.equal(host.getProbeCount(), prevProbeCount);
  assert.equal(host.getSpawnCount(), 0);
});

test("D5: atomic spawn re-verification blocks tampered scope or missing probe receipt even after probe", async () => {
  const host = createFakeHost();
  const router = createHostRouter(host.hostPort);

  // Mutate host.state.requestedScope during probe so spawn detects scope mismatch atomically
  host.setProbeHandler(async () => {
    host.state.requestedScope.allowedPaths = ["different/path"];
    return { health: "passed", outcome: "success" };
  });

  const out = await router.dispatchNext("planner");
  assert.equal(out.status, "blocked");
  assert.equal(out.reason, ERROR_CODES.HOST_SCOPE_UNAPPROVED);
  assert.equal(host.getSpawnCount(), 0);
});

// ============================================================================
// Scenario D6: Frozen Chain Progression, Mismatches, Revision, Reviewer Exhaustion
// ============================================================================

test("D6: frozen chain progression (success retains, model-failed/timeout advance, pool-failed/auth-failed skip pool, replay rejects jumps)", async () => {
  const host = createFakeHost();
  host.state.requestedScope.specApproval = "spec-1";
  // Put executor tier 0 and tier 1 on the SAME poolRef for pool-skip verification
  host.state.approvedPlan.tiers.executor = [
    { modelRef: "prov-e/model-exec", agentRef: "omz-executor", poolRef: "pool-e" },
    { modelRef: "prov-e2/model-exec-2", agentRef: "omz-executor-2", poolRef: "pool-e" },
    { modelRef: "prov-e3/model-exec-3", agentRef: "omz-executor-3", poolRef: "pool-e3" }
  ];
  host.state.approvedInventory.models.find((m) => m.id === "prov-e2/model-exec-2").poolRef = "pool-e";
  host.state.approvedInventory.pools.find((p) => p.id === "pool-e").grants[0].modelRefs.push(
    "prov-e2/model-exec-2"
  );
  host.state.frozenHashes.inventory = sha256Hex(host.state.approvedInventory);
  host.state.approvedPlan.inventoryHash = host.state.frozenHashes.inventory;
  host.state.frozenHashes.plan = sha256Hex(host.state.approvedPlan);
  host.state.authority.grants.push({
    poolRef: "pool-e",
    modelRef: "prov-e2/model-exec-2",
    roles: ["executor"],
    scopeTaskId: "task-1",
    effect: "allow"
  });

  const router = createHostRouter(host.hostPort);

  // Success retains tier 0
  host.state.attempts = [{ role: "executor", tier: 0, outcome: "success" }];
  assert.equal((await router.dispatchNext("executor")).tier, 0);

  // model-failed advances 0 -> 1
  host.state.attempts = [{ role: "executor", tier: 0, outcome: "model-failed" }];
  assert.equal((await router.dispatchNext("executor")).tier, 1);

  // timeout advances 1 -> 2
  host.state.attempts = [
    { role: "executor", tier: 0, outcome: "model-failed" },
    { role: "executor", tier: 1, outcome: "timeout" }
  ];
  assert.equal((await router.dispatchNext("executor")).tier, 2);

  // pool-failed on tier 0 (pool-e) skips tier 1 (also pool-e) -> tier 2 (pool-e3)
  host.state.attempts = [{ role: "executor", tier: 0, outcome: "pool-failed" }];
  assert.equal((await router.dispatchNext("executor")).tier, 2);

  // auth-failed on tier 0 (pool-e) also skips pool-e -> tier 2 (pool-e3)
  host.state.attempts = [{ role: "executor", tier: 0, outcome: "auth-failed" }];
  assert.equal((await router.dispatchNext("executor")).tier, 2);

  // Replay rejects backward jump (1 -> 0)
  host.state.attempts = [
    { role: "executor", tier: 0, outcome: "model-failed" },
    { role: "executor", tier: 1, outcome: "model-failed" },
    { role: "executor", tier: 0, outcome: "success" }
  ];
  assert.equal((await router.dispatchNext("executor")).reason, ERROR_CODES.HOST_PLAN_MISMATCH);

  // Replay rejects unexplained forward jump (0 -> 2 without pool-skip)
  host.state.attempts = [
    { role: "executor", tier: 0, outcome: "model-failed" },
    { role: "executor", tier: 2, outcome: "success" }
  ];
  assert.equal((await router.dispatchNext("executor")).reason, ERROR_CODES.HOST_PLAN_MISMATCH);
});

test("D6: frozen hash mismatch returns HOST_PLAN_MISMATCH; revision change after passed probe returns HOST_REVISION_CHANGED; Reviewer exhaustion returns CHAIN_EXHAUSTED", async () => {
  // 1. Hash mismatch & staticEligible=false -> HOST_PLAN_MISMATCH
  const hostHash = createFakeHost();
  hostHash.state.frozenHashes.plan = "f".repeat(64);
  const routerHash = createHostRouter(hostHash.hostPort);
  assert.equal((await routerHash.dispatchNext("planner")).reason, ERROR_CODES.HOST_PLAN_MISMATCH);
  assert.equal(hostHash.getSpawnCount(), 0);

  const hostIneligible = createFakeHost();
  hostIneligible.state.approvedPlan.staticEligible = false;
  hostIneligible.state.frozenHashes.plan = sha256Hex(hostIneligible.state.approvedPlan);
  assert.equal(
    (await createHostRouter(hostIneligible.hostPort).dispatchNext("planner")).reason,
    ERROR_CODES.HOST_PLAN_MISMATCH
  );

  // 2. Revision changes during/after passed probe -> HOST_REVISION_CHANGED with spawn=0
  const hostRev = createFakeHost();
  hostRev.setProbeHandler(async () => {
    hostRev.state.revision += 1; // Concurrent host state change after probe!
    return { health: "passed", outcome: "success" };
  });
  const revOut = await createHostRouter(hostRev.hostPort).dispatchNext("planner");
  assert.deepEqual(revOut, {
    schemaVersion: 1,
    status: "blocked",
    invocationId: null,
    role: "planner",
    tier: 0,
    reason: ERROR_CODES.HOST_REVISION_CHANGED
  });
  assert.equal(hostRev.getSpawnCount(), 0);

  // 3. Reviewer final-tier exhaustion -> exhausted / CHAIN_EXHAUSTED (no out-of-chain judge)
  const hostExh = createFakeHost();
  hostExh.state.requestedScope.artifactHash = ARTIFACT_HASH;
  hostExh.state.requestedScope.specApproval = "spec-1";
  hostExh.state.attempts = [
    { role: "reviewer", tier: 0, outcome: "model-failed" },
    { role: "reviewer", tier: 1, outcome: "timeout" }
  ];
  const exhOut = await createHostRouter(hostExh.hostPort).dispatchNext("reviewer");
  assert.deepEqual(exhOut, {
    schemaVersion: 1,
    status: "exhausted",
    invocationId: null,
    role: "reviewer",
    tier: null,
    reason: ERROR_CODES.CHAIN_EXHAUSTED
  });
  assert.equal(hostExh.getSpawnCount(), 0);
});

test("D3/D5: NFC/NFD family equivalence cannot bypass reviewer_guard and PROBE_BUDGET_EXHAUSTED blocks with spawn=0", async () => {
  const nfdFamily = "fam-caf\u0065\u0301";
  const nfcFamily = "fam-caf\u00e9";
  const guard = evaluateReviewerGuard(
    {
      coverage: "complete",
      quiescent: true,
      executions: [
        {
          invocationId: "inv-nfd",
          parentId: null,
          roleLabel: "aux",
          agentId: "aux-1",
          providerId: "p1",
          modelId: "m1",
          poolId: null,
          family: nfdFamily,
          status: "succeeded"
        }
      ],
      requestedScope: { artifactHash: ARTIFACT_HASH, specApproval: "spec-1" }
    },
    {
      providerId: "p2",
      modelId: "m2",
      family: nfcFamily
    }
  );
  assert.equal(guard.allowed, false);
  assert.equal(guard.reason, ERROR_CODES.HOST_REVIEWER_UNAVAILABLE);

  const host = createFakeHost();
  host.state.probeLimits.maxAttempts = 0;
  const router = createHostRouter(host.hostPort);
  const budgetOut = await router.dispatchNext("planner");
  assert.equal(budgetOut.status, "blocked");
  assert.equal(budgetOut.reason, ERROR_CODES.PROBE_BUDGET_EXHAUSTED);
  assert.equal(host.getProbeCount(), 0);
  assert.equal(host.getSpawnCount(), 0);
});
