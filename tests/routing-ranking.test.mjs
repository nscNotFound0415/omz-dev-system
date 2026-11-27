import test from "node:test";
import assert from "node:assert/strict";

import {
  ContractError,
  ERROR_CODES,
  canonicalBytes,
  createDefaultPolicy,
  sha256Hex,
  validate
} from "../scripts/lib/routing_contract.mjs";
import {
  evaluatePoolGrant,
  extractLegacyRoleTiers,
  generate
} from "../scripts/lib/static_ranking.mjs";

const HASH_A = "a".repeat(64);

function makeBaseInventory({ models = [], agents = [], pools = [] } = {}) {
  return {
    kind: "inventory",
    schemaVersion: 1,
    sources: [
      {
        id: "src-1",
        adapter: "zcode",
        version: "1.0.0",
        label: "Synthetic ZCode"
      }
    ],
    models,
    agents,
    pools,
    evidence: [
      {
        id: "ev-1",
        sourceRef: "src-1",
        subjectRef: "src-1",
        assertion: "identity",
        valueHash: HASH_A,
        assurance: "local-metadata"
      }
    ],
    diagnostics: []
  };
}

function makeModel(id, opts = {}) {
  const slash = id.indexOf("/");
  const providerId = opts.providerId ?? (slash > 0 ? id.slice(0, slash) : "prov");
  const modelId = opts.modelId ?? (slash > 0 ? id.slice(slash + 1) : id);
  return {
    id,
    providerId,
    modelId,
    poolRef: opts.poolRef === undefined ? "pool-1" : opts.poolRef,
    family: opts.family === undefined ? "claude" : opts.family,
    capability: opts.capability === undefined ? 4 : opts.capability,
    cost: opts.cost === undefined ? 2 : opts.cost,
    capacity: opts.capacity === undefined ? 4 : opts.capacity,
    evidenceRefs: []
  };
}

function makeAgent(id, modelRef, roles, opts = {}) {
  return {
    id,
    name: opts.name ?? id,
    modelRef,
    roles,
    roleSource: opts.roleSource ?? "explicit",
    tools: opts.tools ?? ["Read", "Write"],
    declaredAccess: opts.declaredAccess ?? "write-capable",
    evidenceRefs: []
  };
}

function allowAllGrants(roles, modelRefs) {
  return [{ effect: "allow", roles, modelRefs, evidenceRefs: [] }];
}

test("C1: enforces role-specific scoring tuples, planner cost limit, and unknown cost/capacity sorting", () => {
  // 4 distinct pools, multiple candidates to test exact tuple orderings
  const models = [
    // Planner candidates in pool-p1:
    // p-over-cost: cap 5, cost 4 (> limit 3) -> excluded
    // p-null-cost: cap 5, cost null -> fails planner cost eligibility
    // p-best: cap 4, cost 2, capacity 5 -> wins planner
    // p-tie-lower-cap: cap 4, cost 2, capacity 3
    makeModel("prov/p-over-cost", { poolRef: "pool-p1", family: "claude", capability: 5, cost: 4, capacity: 5 }),
    makeModel("prov/p-null-cost", { poolRef: "pool-p1", family: "claude", capability: 5, cost: null, capacity: 5 }),
    makeModel("prov/p-tie-lower-cap", { poolRef: "pool-p1", family: "claude", capability: 4, cost: 2, capacity: 3 }),
    makeModel("prov/p-best", { poolRef: "pool-p1", family: "claude", capability: 4, cost: 2, capacity: 5 }),

    // Executor candidates in pool-p2: tuple is (capacity desc, cost asc, capability desc)
    // e-null-cap: cap 5, cost 1, capacity null -> sorts AFTER known capacity
    // e-best: cap 2, cost 2, capacity 5 -> wins executor over e-high-cap-low-capty!
    // e-lower-cost-same-capty: cap 1, cost 1, capacity 5 -> beats e-best on cost!
    makeModel("prov/e-null-cap", { poolRef: "pool-p2", family: "gpt", capability: 5, cost: 1, capacity: null }),
    makeModel("prov/e-best-cap", { poolRef: "pool-p2", family: "gpt", capability: 5, cost: 3, capacity: 5 }),
    makeModel("prov/e-wins", { poolRef: "pool-p2", family: "gpt", capability: 1, cost: 1, capacity: 5 }),

    // Deep candidate in pool-p3: (capability desc, cost asc, capacity desc)
    makeModel("prov/d-best", { poolRef: "pool-p3", family: "deepseek", capability: 5, cost: 3, capacity: 3 }),
    makeModel("prov/d-null-cost", { poolRef: "pool-p3", family: "deepseek", capability: 5, cost: null, capacity: 5 }),

    // Reviewer candidate in pool-p4: independent family "gemini"
    makeModel("prov/r-best", { poolRef: "pool-p4", family: "gemini", capability: 4, cost: 1, capacity: 4 })
  ];

  const agents = [
    makeAgent("a-p-over", "prov/p-over-cost", ["planner"]),
    makeAgent("a-p-null", "prov/p-null-cost", ["planner"]),
    makeAgent("a-p-low", "prov/p-tie-lower-cap", ["planner"]),
    makeAgent("a-p-best", "prov/p-best", ["planner"]),
    makeAgent("a-e-null", "prov/e-null-cap", ["executor"]),
    makeAgent("a-e-cap", "prov/e-best-cap", ["executor"]),
    makeAgent("a-e-wins", "prov/e-wins", ["executor"]),
    makeAgent("a-d-best", "prov/d-best", ["deep"]),
    makeAgent("a-d-null", "prov/d-null-cost", ["deep"]),
    makeAgent("a-r-best", "prov/r-best", ["reviewer"])
  ];

  const pools = [
    {
      id: "pool-p1",
      grants: allowAllGrants(
        ["planner"],
        ["prov/p-over-cost", "prov/p-null-cost", "prov/p-tie-lower-cap", "prov/p-best"]
      )
    },
    {
      id: "pool-p2",
      grants: allowAllGrants(["executor"], ["prov/e-null-cap", "prov/e-best-cap", "prov/e-wins"])
    },
    {
      id: "pool-p3",
      grants: allowAllGrants(["deep"], ["prov/d-best", "prov/d-null-cost"])
    },
    {
      id: "pool-p4",
      grants: allowAllGrants(["reviewer"], ["prov/r-best"])
    }
  ];

  const inventory = makeBaseInventory({ models, agents, pools });
  const policy = createDefaultPolicy();
  const plan = generate(inventory, policy);

  assert.equal(validate("plan", plan, { inventory, policy, verifyHashes: true }), plan);
  assert.equal(plan.staticEligible, true);
  assert.equal(plan.degraded, false);
  assert.equal(plan.poolCompliant, true);
  assert.equal(plan.distinctPrimaryPools, 4);
  assert.equal(plan.missingPools, 0);
  assert.equal(plan.distinctPrimaryPools + plan.missingPools, 4);

  assert.deepEqual(plan.tiers.planner, [
    { modelRef: "prov/p-best", agentRef: "a-p-best", poolRef: "pool-p1" }
  ]);
  assert.deepEqual(plan.tiers.executor, [
    { modelRef: "prov/e-wins", agentRef: "a-e-wins", poolRef: "pool-p2" }
  ]);
  assert.deepEqual(plan.tiers.deep, [
    { modelRef: "prov/d-best", agentRef: "a-d-best", poolRef: "pool-p3" }
  ]);
  assert.deepEqual(plan.tiers.reviewer, [
    { modelRef: "prov/r-best", agentRef: "a-r-best", poolRef: "pool-p4" }
  ]);

  // SAME_POOL_REDUNDANT emitted for dropped same-pool duplicates
  assert.ok(
    plan.excluded.some(
      (d) => d.code === ERROR_CODES.SAME_POOL_REDUNDANT && d.subjectRef === "prov/p-tie-lower-cap"
    )
  );
  assert.ok(
    plan.excluded.some(
      (d) => d.code === ERROR_CODES.SAME_POOL_REDUNDANT && d.subjectRef === "prov/e-null-cap"
    )
  );
  assert.ok(
    plan.excluded.some(
      (d) => d.code === ERROR_CODES.SAME_POOL_REDUNDANT && d.subjectRef === "prov/d-null-cost"
    )
  );

  // Also test non-planner unknown cost/capacity sorting across distinct pools:
  // unknown capacity/cost sorts AFTER known values while still staying staticEligible=true
  const invNonPlannerUnknown = makeBaseInventory({
    models: [
      makeModel("prov/p1", { poolRef: "pool-1", family: "claude", capability: 4, cost: 2, capacity: 4 }),
      makeModel("prov/e-known", { poolRef: "pool-2", family: "gpt", capability: 2, cost: 3, capacity: 1 }),
      makeModel("prov/e-unk", { poolRef: "pool-3", family: "gpt", capability: 5, cost: null, capacity: null }),
      makeModel("prov/d1", { poolRef: "pool-4", family: "deepseek", capability: 4, cost: null, capacity: 3 }),
      makeModel("prov/r1", { poolRef: "pool-5", family: "gemini", capability: 4, cost: 1, capacity: 4 })
    ],
    agents: [
      makeAgent("ap1", "prov/p1", ["planner"]),
      makeAgent("ae1", "prov/e-known", ["executor"]),
      makeAgent("ae2", "prov/e-unk", ["executor"]),
      makeAgent("ad1", "prov/d1", ["deep"]),
      makeAgent("ar1", "prov/r1", ["reviewer"])
    ],
    pools: [
      { id: "pool-1", grants: allowAllGrants(["planner"], ["prov/p1"]) },
      { id: "pool-2", grants: allowAllGrants(["executor"], ["prov/e-known"]) },
      { id: "pool-3", grants: allowAllGrants(["executor"], ["prov/e-unk"]) },
      { id: "pool-4", grants: allowAllGrants(["deep"], ["prov/d1"]) },
      { id: "pool-5", grants: allowAllGrants(["reviewer"], ["prov/r1"]) }
    ]
  });
  const planUnk = generate(invNonPlannerUnknown, policy);
  assert.equal(planUnk.staticEligible, true);
  assert.equal(planUnk.tiers.executor[0].modelRef, "prov/e-known");
  assert.equal(planUnk.tiers.executor[1].modelRef, "prov/e-unk");
});

test("C1: primary selection maximizes distinctPrimaryPools first and breaks ties Planner->Executor->Deep->Reviewer; provider !== pool", () => {
  // Planner prefers pool-1 (cap 5) over pool-2 (cap 4), but Executor ONLY has pool-1.
  // To maximize distinctPrimaryPools (4 instead of 3), Planner MUST yield pool-1 to Executor and take pool-2!
  // Also notice all models share the SAME providerId "shared-prov" — provider !== pool!
  const models = [
    makeModel("shared-prov/m-p1", { providerId: "shared-prov", poolRef: "pool-1", family: "claude", capability: 5, cost: 1, capacity: 5 }),
    makeModel("shared-prov/m-p2", { providerId: "shared-prov", poolRef: "pool-2", family: "claude", capability: 4, cost: 1, capacity: 5 }),
    makeModel("shared-prov/m-d3", { providerId: "shared-prov", poolRef: "pool-3", family: "deepseek", capability: 4, cost: 1, capacity: 4 }),
    makeModel("shared-prov/m-r4", { providerId: "shared-prov", poolRef: "pool-4", family: "gemini", capability: 4, cost: 1, capacity: 4 })
  ];
  const agents = [
    makeAgent("a-plan-1", "shared-prov/m-p1", ["planner"]),
    makeAgent("a-plan-2", "shared-prov/m-p2", ["planner"]),
    makeAgent("a-exec-1", "shared-prov/m-p1", ["executor"]),
    makeAgent("a-deep-3", "shared-prov/m-d3", ["deep"]),
    makeAgent("a-rev-4", "shared-prov/m-r4", ["reviewer"])
  ];
  const pools = [
    { id: "pool-1", grants: allowAllGrants(["planner", "executor"], ["shared-prov/m-p1"]) },
    { id: "pool-2", grants: allowAllGrants(["planner"], ["shared-prov/m-p2"]) },
    { id: "pool-3", grants: allowAllGrants(["deep"], ["shared-prov/m-d3"]) },
    { id: "pool-4", grants: allowAllGrants(["reviewer"], ["shared-prov/m-r4"]) }
  ];
  const inv = makeBaseInventory({ models, agents, pools });
  const plan = generate(inv, createDefaultPolicy());

  assert.equal(plan.distinctPrimaryPools, 4);
  assert.equal(plan.missingPools, 0);
  assert.equal(plan.poolCompliant, true);
  assert.equal(plan.degraded, false);
  assert.equal(plan.staticEligible, true);
  assert.equal(plan.tiers.planner[0].poolRef, "pool-2");
  assert.equal(plan.tiers.planner[1].poolRef, "pool-1");
  assert.equal(plan.tiers.executor[0].poolRef, "pool-1");

  // Tie-break test: Planner and Executor both share {pool-a, pool-b} with equal max distinct pools (4).
  // Planner must get its top-ranked pool-a, Executor yields to pool-b.
  const tieInv = makeBaseInventory({
    models: [
      makeModel("p/a", { poolRef: "pool-a", family: "claude", capability: 5, cost: 1, capacity: 5 }),
      makeModel("p/b", { poolRef: "pool-b", family: "claude", capability: 4, cost: 1, capacity: 4 }),
      makeModel("p/c", { poolRef: "pool-c", family: "deepseek", capability: 4, cost: 1, capacity: 4 }),
      makeModel("p/d", { poolRef: "pool-d", family: "gemini", capability: 4, cost: 1, capacity: 4 })
    ],
    agents: [
      makeAgent("ap-a", "p/a", ["planner"]),
      makeAgent("ap-b", "p/b", ["planner"]),
      makeAgent("ae-a", "p/a", ["executor"]),
      makeAgent("ae-b", "p/b", ["executor"]),
      makeAgent("ad-c", "p/c", ["deep"]),
      makeAgent("ar-d", "p/d", ["reviewer"])
    ],
    pools: [
      { id: "pool-a", grants: allowAllGrants(["planner", "executor"], ["p/a"]) },
      { id: "pool-b", grants: allowAllGrants(["planner", "executor"], ["p/b"]) },
      { id: "pool-c", grants: allowAllGrants(["deep"], ["p/c"]) },
      { id: "pool-d", grants: allowAllGrants(["reviewer"], ["p/d"]) }
    ]
  });
  const tiePlan = generate(tieInv, createDefaultPolicy());
  assert.equal(tiePlan.distinctPrimaryPools, 4);
  assert.equal(tiePlan.tiers.planner[0].poolRef, "pool-a");
  assert.equal(tiePlan.tiers.executor[0].poolRef, "pool-b");
});

test("C2 (W1): pool authorization deny-first, empty scope non-wildcard, narrow grant non-expansion, missingPools=3", () => {
  // W1: personal pool P authorized, enterprise pool E unauthorized (empty grants / deny / empty scope arrays)
  const models = [
    makeModel("personal/p-claude", { poolRef: "pool-P", family: "claude", capability: 4, cost: 2, capacity: 4 }),
    makeModel("personal/p-gemini", { poolRef: "pool-P", family: "gemini", capability: 4, cost: 2, capacity: 4 }),
    makeModel("ent/model-x", { poolRef: "pool-E", family: "gpt", capability: 5, cost: 1, capacity: 5 }),
    makeModel("ent/model-y", { poolRef: "pool-E", family: "deepseek", capability: 5, cost: 1, capacity: 5 })
  ];
  const agents = [
    makeAgent("a-p-plan", "personal/p-claude", ["planner"]),
    makeAgent("a-p-exec", "personal/p-claude", ["executor"]),
    makeAgent("a-p-deep", "personal/p-claude", ["deep"]),
    makeAgent("a-p-rev", "personal/p-gemini", ["reviewer"]),
    makeAgent("a-e-x-all", "ent/model-x", ["planner", "executor", "deep", "reviewer"]),
    makeAgent("a-e-y-exec", "ent/model-y", ["executor"])
  ];

  // Subcase 1: pool-E has empty scope allow (must NOT match!), and explicit deny overriding allow
  const poolsUnauthE = [
    {
      id: "pool-P",
      grants: [
        { effect: "allow", roles: ["planner", "executor", "deep"], modelRefs: ["personal/p-claude"], evidenceRefs: [] },
        { effect: "allow", roles: ["reviewer"], modelRefs: ["personal/p-gemini"], evidenceRefs: [] }
      ]
    },
    {
      id: "pool-E",
      grants: [
        // Empty roles/modelRefs must NEVER match all
        { effect: "allow", roles: [], modelRefs: ["ent/model-x"], evidenceRefs: [] },
        { effect: "allow", roles: ["planner", "executor", "deep", "reviewer"], modelRefs: [], evidenceRefs: [] },
        // Allow + Deny for model-y: deny MUST override allow
        { effect: "allow", roles: ["executor"], modelRefs: ["ent/model-y"], evidenceRefs: [] },
        { effect: "deny", roles: ["executor"], modelRefs: ["ent/model-y"], evidenceRefs: [] }
      ]
    }
  ];

  assert.equal(evaluatePoolGrant(poolsUnauthE[1], "executor", "ent/model-x"), "unknown");
  assert.equal(evaluatePoolGrant(poolsUnauthE[1], "executor", "ent/model-y"), "deny");

  const inv1 = makeBaseInventory({ models, agents, pools: poolsUnauthE });
  const plan1 = generate(inv1, createDefaultPolicy());

  assert.equal(plan1.distinctPrimaryPools, 1);
  assert.equal(plan1.missingPools, 3);
  assert.equal(plan1.degraded, true);
  assert.equal(plan1.poolCompliant, false);
  assert.equal(plan1.staticEligible, false);
  for (const role of ["planner", "executor", "deep", "reviewer"]) {
    assert.ok(plan1.tiers[role].every((t) => t.poolRef === "pool-P"));
  }
  assert.ok(plan1.excluded.some((d) => d.code === ERROR_CODES.AUTH_DENIED && d.subjectRef === "ent/model-y"));
  assert.ok(plan1.excluded.some((d) => d.code === ERROR_CODES.AUTH_UNKNOWN && d.subjectRef === "ent/model-x"));
  assert.ok(plan1.excluded.some((d) => d.code === ERROR_CODES.POOL_EXCEPTION_REQUIRED));

  // Subcase 2: pool-E authorized SOLELY for executor x ent/model-x; never expands to other roles or model-y
  const poolsNarrowE = [
    poolsUnauthE[0],
    {
      id: "pool-E",
      grants: [
        { effect: "allow", roles: ["executor"], modelRefs: ["ent/model-x"], evidenceRefs: [] }
      ]
    }
  ];
  const inv2 = makeBaseInventory({ models, agents, pools: poolsNarrowE });
  const plan2 = generate(inv2, createDefaultPolicy());

  // Only executor gets ent/model-x from pool-E; planner/deep/reviewer remain strictly on pool-P
  assert.equal(plan2.tiers.executor[0].modelRef, "ent/model-x");
  assert.equal(plan2.tiers.executor[0].poolRef, "pool-E");
  assert.equal(plan2.tiers.planner.some((t) => t.poolRef === "pool-E"), false);
  assert.equal(plan2.tiers.deep.some((t) => t.poolRef === "pool-E"), false);
  assert.equal(plan2.tiers.reviewer.some((t) => t.poolRef === "pool-E"), false);
  assert.equal(plan2.tiers.executor.some((t) => t.modelRef === "ent/model-y"), false);
});

test("C3 (W2): two-pool shared positive static eligibility with exact poolExceptions vs rejection without exemption", () => {
  const models = [
    makeModel("p/plan-claude", { poolRef: "pool-P", family: "claude", capability: 5, cost: 2, capacity: 4 }),
    makeModel("p/rev-gemini", { poolRef: "pool-P", family: "gemini", capability: 5, cost: 2, capacity: 4 }),
    makeModel("e/exec-gpt", { poolRef: "pool-E", family: "gpt", capability: 4, cost: 2, capacity: 5 }),
    makeModel("e/deep-gpt", { poolRef: "pool-E", family: "gpt", capability: 5, cost: 2, capacity: 4 })
  ];
  const agents = [
    makeAgent("ag-plan", "p/plan-claude", ["planner"]),
    makeAgent("ag-rev", "p/rev-gemini", ["reviewer"]),
    makeAgent("ag-exec", "e/exec-gpt", ["executor"]),
    makeAgent("ag-deep", "e/deep-gpt", ["deep"])
  ];
  const pools = [
    {
      id: "pool-P",
      grants: [
        { effect: "allow", roles: ["planner"], modelRefs: ["p/plan-claude"], evidenceRefs: [] },
        { effect: "allow", roles: ["reviewer"], modelRefs: ["p/rev-gemini"], evidenceRefs: [] }
      ]
    },
    {
      id: "pool-E",
      grants: [
        { effect: "allow", roles: ["executor"], modelRefs: ["e/exec-gpt"], evidenceRefs: [] },
        { effect: "allow", roles: ["deep"], modelRefs: ["e/deep-gpt"], evidenceRefs: [] }
      ]
    }
  ];
  const inventory = makeBaseInventory({ models, agents, pools });

  // Without poolExceptions -> POOL_EXCEPTION_REQUIRED & staticEligible: false
  const planNoEx = generate(inventory, createDefaultPolicy());
  assert.equal(planNoEx.distinctPrimaryPools, 2);
  assert.equal(planNoEx.missingPools, 2);
  assert.equal(planNoEx.degraded, true);
  assert.equal(planNoEx.poolCompliant, false);
  assert.equal(planNoEx.staticEligible, false);
  assert.ok(planNoEx.excluded.some((d) => d.code === ERROR_CODES.POOL_EXCEPTION_REQUIRED));

  // Partial / empty-array poolExceptions -> still rejected!
  const policyPartialEx = {
    ...createDefaultPolicy(),
    poolExceptions: [
      { poolRef: "pool-P", roles: ["planner"], modelRefs: ["p/plan-claude"], evidenceRef: "ev-1" },
      { poolRef: "pool-P", roles: [], modelRefs: ["p/rev-gemini"], evidenceRef: "ev-1" },
      { poolRef: "pool-E", roles: ["executor", "deep"], modelRefs: ["e/exec-gpt", "e/deep-gpt"], evidenceRef: "ev-1" }
    ]
  };
  const planPartial = generate(inventory, policyPartialEx);
  assert.equal(planPartial.staticEligible, false);
  assert.ok(
    planPartial.excluded.some(
      (d) => d.code === ERROR_CODES.POOL_EXCEPTION_REQUIRED && d.subjectRef === "p/rev-gemini"
    )
  );

  // Complete exact role x modelRef poolExceptions -> staticEligible: true, degraded: true, poolCompliant: false, missingPools: 2
  const policyExactEx = {
    ...createDefaultPolicy(),
    poolExceptions: [
      { poolRef: "pool-P", roles: ["planner"], modelRefs: ["p/plan-claude"], evidenceRef: "ev-1" },
      { poolRef: "pool-P", roles: ["reviewer"], modelRefs: ["p/rev-gemini"], evidenceRef: "ev-1" },
      { poolRef: "pool-E", roles: ["executor"], modelRefs: ["e/exec-gpt"], evidenceRef: "ev-1" },
      { poolRef: "pool-E", roles: ["deep"], modelRefs: ["e/deep-gpt"], evidenceRef: "ev-1" }
    ]
  };
  const planPositive = generate(inventory, policyExactEx);
  assert.equal(validate("plan", planPositive, { inventory, policy: policyExactEx, verifyHashes: true }), planPositive);
  assert.equal(planPositive.staticEligible, true);
  assert.equal(planPositive.degraded, true);
  assert.equal(planPositive.poolCompliant, false);
  assert.equal(planPositive.distinctPrimaryPools, 2);
  assert.equal(planPositive.missingPools, 2);
});

test("C4: AMBIGUOUS_IDENTITY, BINDING_CONFLICT, roleOverrides, partial discovery diagnostics, and legacy roleTiers intersection", () => {
  // 1. Ambiguous identity when 2 agents match same (role, modelRef) without binding
  const ambigInv = makeBaseInventory({
    models: [makeModel("p/m1", { poolRef: "pool-1", family: "claude" })],
    agents: [
      makeAgent("a1", "p/m1", ["executor"]),
      makeAgent("a2", "p/m1", ["executor"])
    ],
    pools: [{ id: "pool-1", grants: allowAllGrants(["executor"], ["p/m1"]) }]
  });
  assert.throws(
    () => generate(ambigInv, createDefaultPolicy()),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.AMBIGUOUS_IDENTITY
  );

  // Resolving via unique binding succeeds
  const resolvedPolicy = {
    ...createDefaultPolicy(),
    bindings: [{ role: "executor", modelRef: "p/m1", agentRef: "a2" }]
  };
  const resolvedPlan = generate(ambigInv, resolvedPolicy);
  assert.equal(resolvedPlan.tiers.executor[0].agentRef, "a2");

  // 2. BINDING_CONFLICT: contradictory bindings, duplicate binding, mismatched modelRef, mismatched role
  const invForConflict = makeBaseInventory({
    models: [
      makeModel("p/m1", { poolRef: "pool-1", family: "claude" }),
      makeModel("p/m2", { poolRef: "pool-1", family: "gpt" })
    ],
    agents: [
      makeAgent("a1", "p/m1", ["executor"]),
      makeAgent("a2", "p/m1", ["executor"]),
      makeAgent("a3", "p/m2", ["planner"])
    ],
    pools: [{ id: "pool-1", grants: allowAllGrants(["executor", "planner"], ["p/m1", "p/m2"]) }]
  });

  // Contradictory bindings for same (role, modelRef)
  assert.throws(
    () =>
      generate(invForConflict, {
        ...createDefaultPolicy(),
        bindings: [
          { role: "executor", modelRef: "p/m1", agentRef: "a1" },
          { role: "executor", modelRef: "p/m1", agentRef: "a2" }
        ]
      }),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.BINDING_CONFLICT
  );

  // Duplicate binding
  assert.throws(
    () =>
      generate(invForConflict, {
        ...createDefaultPolicy(),
        bindings: [
          { role: "executor", modelRef: "p/m1", agentRef: "a1" },
          { role: "executor", modelRef: "p/m1", agentRef: "a1" }
        ]
      }),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.BINDING_CONFLICT
  );

  // Mismatched agent.modelRef
  assert.throws(
    () =>
      generate(invForConflict, {
        ...createDefaultPolicy(),
        bindings: [{ role: "executor", modelRef: "p/m1", agentRef: "a3" }]
      }),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.BINDING_CONFLICT
  );

  // Mismatched role vs effective roles
  assert.throws(
    () =>
      generate(invForConflict, {
        ...createDefaultPolicy(),
        bindings: [{ role: "reviewer", modelRef: "p/m1", agentRef: "a1" }]
      }),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.BINDING_CONFLICT
  );

  // 3. Partial discovery retains gapped candidates with itemized diagnostics and staticEligible=false, never guesses from names
  const partialInv = makeBaseInventory({
    models: [
      makeModel("local-provider/claude-sonnet-4-6", {
        poolRef: null,
        family: null,
        capability: null,
        cost: null,
        capacity: null
      })
    ],
    agents: [
      makeAgent("openspec-executor-local", "local-provider/claude-sonnet-4-6", ["executor", "deep"], {
        roleSource: "host-convention"
      }),
      makeAgent("no-model-agent", null, [], { roleSource: "unknown", declaredAccess: "unknown", tools: [] })
    ],
    pools: []
  });
  const partialPlan = generate(partialInv, createDefaultPolicy());
  assert.equal(partialPlan.staticEligible, false);
  assert.equal(partialPlan.distinctPrimaryPools, 0);
  assert.equal(partialPlan.missingPools, 4);
  assert.deepEqual(partialPlan.tiers.executor, [
    { modelRef: "local-provider/claude-sonnet-4-6", agentRef: "openspec-executor-local", poolRef: null }
  ]);
  assert.deepEqual(partialPlan.tiers.deep, [
    { modelRef: "local-provider/claude-sonnet-4-6", agentRef: "openspec-executor-local", poolRef: null }
  ]);
  const diagCodes = new Set(partialPlan.excluded.map((d) => d.code));
  assert.ok(diagCodes.has(ERROR_CODES.POOL_UNKNOWN));
  assert.ok(diagCodes.has(ERROR_CODES.AUTH_UNKNOWN));
  assert.ok(diagCodes.has(ERROR_CODES.CAPABILITY_UNKNOWN));
  assert.ok(diagCodes.has(ERROR_CODES.FAMILY_UNKNOWN));
  assert.ok(diagCodes.has(ERROR_CODES.METADATA_MISSING));

  // 4. Legacy chain import via roleTiers: intersects inventory, preserves original tier order, never expands inventory/grants
  const legacyCfg = {
    activeChain: "core",
    chains: {
      core: {
        models: {
          planner: {
            primary: { provider: "p1", model: "plan-low" },
            fallbacks: [{ provider: "p1", model: "unlisted-ghost" }]
          },
          executor_pool: [
            { provider: "p2", model: "exec-first-low-cap" },
            { provider: "p3", model: "exec-second-high-cap" },
            { provider: "p4", model: "exec-denied" }
          ],
          deep_pool: [{ provider: "p5", model: "deep-only" }],
          reviewer: {
            primary: { provider: "p6", model: "rev-same-family" },
            fallbacks: [{ provider: "p6", model: "rev-independent" }]
          }
        }
      }
    }
  };
  const extracted = extractLegacyRoleTiers(legacyCfg);
  assert.deepEqual(extracted.planner.map((x) => x.modelRef), ["p1/plan-low", "p1/unlisted-ghost"]);
  assert.deepEqual(extracted.executor.map((x) => x.modelRef), [
    "p2/exec-first-low-cap",
    "p3/exec-second-high-cap",
    "p4/exec-denied"
  ]);

  const legacyInv = makeBaseInventory({
    models: [
      makeModel("p1/plan-low", { poolRef: "pool-1", family: "claude", capability: 3, cost: 2, capacity: 3 }),
      makeModel("p2/exec-first-low-cap", { poolRef: "pool-2", family: "gpt", capability: 2, cost: 3, capacity: 1 }),
      makeModel("p3/exec-second-high-cap", { poolRef: "pool-3", family: "gpt", capability: 5, cost: 1, capacity: 5 }),
      makeModel("p4/exec-denied", { poolRef: "pool-4", family: "qwen", capability: 5, cost: 1, capacity: 5 }),
      makeModel("p5/deep-only", { poolRef: "pool-5", family: "deepseek", capability: 4, cost: 2, capacity: 4 }),
      makeModel("p6/rev-same-family", { poolRef: "pool-6", family: "claude", capability: 5, cost: 1, capacity: 5 }),
      makeModel("p6/rev-independent", { poolRef: "pool-6", family: "gemini", capability: 3, cost: 2, capacity: 3 })
    ],
    agents: [
      makeAgent("al-p", "p1/plan-low", ["planner"]),
      makeAgent("al-e1", "p2/exec-first-low-cap", ["executor"]),
      makeAgent("al-e2", "p3/exec-second-high-cap", ["executor"]),
      makeAgent("al-e3", "p4/exec-denied", ["executor"]),
      makeAgent("al-d", "p5/deep-only", ["deep"]),
      makeAgent("al-r1", "p6/rev-same-family", ["reviewer"]),
      makeAgent("al-r2", "p6/rev-independent", ["reviewer"])
    ],
    pools: [
      { id: "pool-1", grants: allowAllGrants(["planner"], ["p1/plan-low"]) },
      { id: "pool-2", grants: allowAllGrants(["executor"], ["p2/exec-first-low-cap"]) },
      { id: "pool-3", grants: allowAllGrants(["executor"], ["p3/exec-second-high-cap"]) },
      { id: "pool-4", grants: [{ effect: "deny", roles: ["executor"], modelRefs: ["p4/exec-denied"], evidenceRefs: [] }] },
      { id: "pool-5", grants: allowAllGrants(["deep"], ["p5/deep-only"]) },
      { id: "pool-6", grants: allowAllGrants(["reviewer"], ["p6/rev-same-family", "p6/rev-independent"]) }
    ]
  });

  const legacyPlan = generate(legacyInv, createDefaultPolicy(), legacyCfg);
  assert.equal(legacyPlan.staticEligible, true);
  assert.equal(legacyPlan.distinctPrimaryPools, 4);
  // Preserves original tier order for executor (exec-first-low-cap stays tier 0 despite lower capacity)
  assert.deepEqual(
    legacyPlan.tiers.executor.map((t) => t.modelRef),
    ["p2/exec-first-low-cap", "p3/exec-second-high-cap"]
  );
  // Ghost & denied excluded, same-family reviewer excluded before deduplicating pool-6
  assert.deepEqual(
    legacyPlan.tiers.planner.map((t) => t.modelRef),
    ["p1/plan-low"]
  );
  assert.deepEqual(
    legacyPlan.tiers.reviewer.map((t) => t.modelRef),
    ["p6/rev-independent"]
  );
});

test("C5: NFC validation, case-sensitive IDs, unsigned UTF-8 byte tie-breaking, and reversed input byte determinism", () => {
  // Unsigned UTF-8 byte order vs UTF-16 code-unit order:
  // U+E000 (\uE000 -> UTF-8 EF 80 80) < U+1F600 (\u{1F600} -> UTF-8 F0 9F 98 80)
  // Case sensitivity: "Model-A" (0x4D) < "model-a" (0x6D) in ASCII/UTF-8
  const idE000 = "prov/\uE000-tie";
  const idEmoji = "prov/\u{1F600}-tie";
  const idCjkA = "prov/模型甲";
  const idCjkB = "prov/模型乙";
  const idUpper = "prov/Model-A";
  const idLower = "prov/model-a";

  const models = [
    makeModel(idEmoji, { poolRef: "pool-p1", family: "claude", capability: 4, cost: 2, capacity: 4 }),
    makeModel(idE000, { poolRef: "pool-p2", family: "claude", capability: 4, cost: 2, capacity: 4 }),
    makeModel(idCjkB, { poolRef: "pool-p3", family: "gpt", capability: 4, cost: 2, capacity: 4 }),
    makeModel(idCjkA, { poolRef: "pool-p4", family: "gpt", capability: 4, cost: 2, capacity: 4 }),
    makeModel(idLower, { poolRef: "pool-p5", family: "deepseek", capability: 4, cost: 2, capacity: 4 }),
    makeModel(idUpper, { poolRef: "pool-p6", family: "deepseek", capability: 4, cost: 2, capacity: 4 }),
    makeModel("prov/rev-独立", { poolRef: "pool-p7", family: "gemini", capability: 4, cost: 2, capacity: 4 })
  ];
  const agents = [
    makeAgent("ag-emoji", idEmoji, ["planner"]),
    makeAgent("ag-e000", idE000, ["planner"]),
    makeAgent("ag-cjkb", idCjkB, ["executor"]),
    makeAgent("ag-cjka", idCjkA, ["executor"]),
    makeAgent("ag-lower", idLower, ["deep"]),
    makeAgent("ag-upper", idUpper, ["deep"]),
    makeAgent("ag-rev", "prov/rev-独立", ["reviewer"])
  ];
  const pools = [
    { id: "pool-p1", grants: allowAllGrants(["planner"], [idEmoji]) },
    { id: "pool-p2", grants: allowAllGrants(["planner"], [idE000]) },
    { id: "pool-p3", grants: allowAllGrants(["executor"], [idCjkB]) },
    { id: "pool-p4", grants: allowAllGrants(["executor"], [idCjkA]) },
    { id: "pool-p5", grants: allowAllGrants(["deep"], [idLower]) },
    { id: "pool-p6", grants: allowAllGrants(["deep"], [idUpper]) },
    { id: "pool-p7", grants: allowAllGrants(["reviewer"], ["prov/rev-独立"]) }
  ];

  const invForward = makeBaseInventory({ models, agents, pools });
  const invReversed = makeBaseInventory({
    models: [...models].reverse(),
    agents: [...agents].reverse(),
    pools: [...pools].reverse().map((p) => ({ ...p, grants: [...p.grants].reverse() }))
  });

  const policyForward = {
    ...createDefaultPolicy(),
    bindings: [
      { role: "planner", modelRef: idE000, agentRef: "ag-e000" },
      { role: "executor", modelRef: idCjkA, agentRef: "ag-cjka" }
    ]
  };
  const policyReversed = {
    ...policyForward,
    bindings: [...policyForward.bindings].reverse()
  };

  const planA = generate(invForward, policyForward);
  const planB = generate(invReversed, policyReversed);

  assert.deepEqual(canonicalBytes(planA), canonicalBytes(planB));
  assert.equal(sha256Hex(planA), sha256Hex(planB));

  // Verify exact unsigned UTF-8 byte order tie-breaking:
  // U+4E59 ("乙", E4 B9 99) < U+7532 ("甲", E7 94 B2) in UTF-8 bytes (unlike pinyin localeCompare!)
  assert.equal(planA.tiers.planner[0].modelRef, idE000);
  assert.equal(planA.tiers.planner[1].modelRef, idEmoji);
  assert.equal(planA.tiers.executor[0].modelRef, idCjkB);
  assert.equal(planA.tiers.executor[1].modelRef, idCjkA);
  assert.equal(planA.tiers.deep[0].modelRef, idUpper);
  assert.equal(planA.tiers.deep[1].modelRef, idLower);

  // Plan contains zero paths, timestamps, or probe results
  const serialized = canonicalBytes(planA).toString("utf8");
  assert.equal(serialized.includes("timestamp"), false);
  assert.equal(serialized.includes("probe"), false);

  // Reject NFD strings in inventory and NFC key collisions in legacy
  const nfdInv = makeBaseInventory({
    models: [makeModel("prov/cafe\u0301", { poolRef: "pool-1" })],
    agents: [makeAgent("a1", "prov/cafe\u0301", ["executor"])],
    pools: [{ id: "pool-1", grants: allowAllGrants(["executor"], ["prov/cafe\u0301"]) }]
  });
  assert.throws(
    () => generate(nfdInv, createDefaultPolicy()),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.INVALID_SCHEMA
  );

  assert.throws(
    () =>
      extractLegacyRoleTiers({
        chains: {
          "cafe\u0301": { models: {} },
          "caf\u00e9": { models: {} }
        }
      }),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.INVALID_SCHEMA
  );
});

test("C6: static independent Reviewer excludes union of reachable Planner/Executor/Deep families and rejects empty difference", () => {
  // Planner has fallback tier[1] in family "gpt" while primary is "claude"; Deep is "deepseek".
  // Reviewer candidate in pool-4 has BOTH a higher-scored "gpt" model and a lower-scored "gemini" model.
  // Exclusion MUST happen before pool-4 deduplication so "gemini" survives!
  const models = [
    makeModel("p/plan-1", { poolRef: "pool-1", family: "claude", capability: 5, cost: 1, capacity: 4 }),
    makeModel("p/plan-2", { poolRef: "pool-2", family: "gpt", capability: 3, cost: 2, capacity: 4 }),
    makeModel("p/exec-1", { poolRef: "pool-2", family: "gpt", capability: 4, cost: 1, capacity: 5 }),
    makeModel("p/deep-1", { poolRef: "pool-3", family: "deepseek", capability: 4, cost: 2, capacity: 4 }),
    makeModel("p/rev-same-as-fallback", { poolRef: "pool-4", family: "gpt", capability: 5, cost: 1, capacity: 5 }),
    makeModel("p/rev-indep", { poolRef: "pool-4", family: "gemini", capability: 2, cost: 3, capacity: 2 })
  ];
  const agents = [
    makeAgent("ap1", "p/plan-1", ["planner"]),
    makeAgent("ap2", "p/plan-2", ["planner"]),
    makeAgent("ae1", "p/exec-1", ["executor"]),
    makeAgent("ad1", "p/deep-1", ["deep"]),
    makeAgent("ar1", "p/rev-same-as-fallback", ["reviewer"]),
    makeAgent("ar2", "p/rev-indep", ["reviewer"])
  ];
  const pools = [
    { id: "pool-1", grants: allowAllGrants(["planner"], ["p/plan-1"]) },
    { id: "pool-2", grants: allowAllGrants(["planner", "executor"], ["p/plan-2", "p/exec-1"]) },
    { id: "pool-3", grants: allowAllGrants(["deep"], ["p/deep-1"]) },
    { id: "pool-4", grants: allowAllGrants(["reviewer"], ["p/rev-same-as-fallback", "p/rev-indep"]) }
  ];
  const inv = makeBaseInventory({ models, agents, pools });
  const plan = generate(inv, createDefaultPolicy());
  assert.equal(plan.staticEligible, true);
  assert.deepEqual(plan.tiers.reviewer, [
    { modelRef: "p/rev-indep", agentRef: "ar2", poolRef: "pool-4" }
  ]);

  // Empty difference set -> NO_INDEPENDENT_REVIEWER & staticEligible=false; poolExceptions CANNOT waive it
  const noIndepInv = makeBaseInventory({
    models: [
      makeModel("p/plan-1", { poolRef: "pool-1", family: "claude", capability: 5, cost: 1, capacity: 4 }),
      makeModel("p/exec-1", { poolRef: "pool-2", family: "gpt", capability: 4, cost: 1, capacity: 5 }),
      makeModel("p/deep-1", { poolRef: "pool-3", family: "deepseek", capability: 4, cost: 2, capacity: 4 }),
      makeModel("p/rev-claude", { poolRef: "pool-4", family: "claude", capability: 5, cost: 1, capacity: 5 })
    ],
    agents: [
      makeAgent("ap1", "p/plan-1", ["planner"]),
      makeAgent("ae1", "p/exec-1", ["executor"]),
      makeAgent("ad1", "p/deep-1", ["deep"]),
      makeAgent("ar1", "p/rev-claude", ["reviewer"])
    ],
    pools: [
      { id: "pool-1", grants: allowAllGrants(["planner"], ["p/plan-1"]) },
      { id: "pool-2", grants: allowAllGrants(["executor"], ["p/exec-1"]) },
      { id: "pool-3", grants: allowAllGrants(["deep"], ["p/deep-1"]) },
      { id: "pool-4", grants: allowAllGrants(["reviewer"], ["p/rev-claude"]) }
    ]
  });
  const policyWithEx = {
    ...createDefaultPolicy(),
    poolExceptions: [
      { poolRef: "pool-4", roles: ["reviewer"], modelRefs: ["p/rev-claude"], evidenceRef: "ev-1" }
    ]
  };
  const noIndepPlan = generate(noIndepInv, policyWithEx);
  assert.equal(noIndepPlan.staticEligible, false);
  assert.deepEqual(noIndepPlan.tiers.reviewer, []);
  assert.ok(noIndepPlan.excluded.some((d) => d.code === ERROR_CODES.NO_INDEPENDENT_REVIEWER));
});

test("C1/C4: default policy, minimum tier enforcement, roleOverrides, and diagnostic subjectRef sanitization", () => {
  const models = [
    makeModel("prov/m1", { poolRef: "pool-1", family: "claude", capability: 4, cost: 2, capacity: 4 }),
    makeModel("prov/m2", { poolRef: "pool-2", family: "gpt", capability: 4, cost: 2, capacity: 4 }),
    makeModel("prov/m3", { poolRef: "pool-3", family: "deepseek", capability: 4, cost: 2, capacity: 4 }),
    makeModel("prov/m4", { poolRef: "pool-4", family: "gemini", capability: 4, cost: 2, capacity: 4 }),
    // Model id with '@' and space (valid Model.id, sanitized to null in Diagnostic.subjectRef)
    makeModel("user@host/bad id", { poolRef: null, family: null, capability: null, cost: null, capacity: null })
  ];
  const agents = [
    makeAgent("ag1", "prov/m1", ["planner"]),
    makeAgent("ag2", "prov/m2", ["executor"]),
    makeAgent("ag3", "prov/m3", ["deep"]),
    makeAgent("ag4", "prov/m4", ["executor"]) // overridden to reviewer below
  ];
  const pools = [
    { id: "pool-1", grants: allowAllGrants(["planner"], ["prov/m1"]) },
    { id: "pool-2", grants: allowAllGrants(["executor"], ["prov/m2"]) },
    { id: "pool-3", grants: allowAllGrants(["deep"], ["prov/m3"]) },
    { id: "pool-4", grants: allowAllGrants(["reviewer"], ["prov/m4"]) }
  ];
  const inv = makeBaseInventory({ models, agents, pools });

  // Without roleOverride, reviewer is missing -> NO_INDEPENDENT_REVIEWER (default policy omitted)
  const defaultPlan = generate(inv);
  assert.equal(defaultPlan.staticEligible, false);
  assert.ok(defaultPlan.excluded.some((d) => d.code === ERROR_CODES.NO_INDEPENDENT_REVIEWER));
  assert.ok(defaultPlan.excluded.some((d) => d.code === ERROR_CODES.POOL_UNKNOWN && d.subjectRef === null));

  // With roleOverride reassigning ag4 to reviewer -> staticEligible=true
  const ovPolicy = {
    ...createDefaultPolicy(),
    roleOverrides: [{ agentRef: "ag4", roles: ["reviewer"] }]
  };
  const ovPlan = generate(inv, ovPolicy);
  assert.equal(ovPlan.staticEligible, true);
  assert.equal(ovPlan.tiers.reviewer[0].agentRef, "ag4");

  // Minimum requirement failure when executor minimum=2 but only 1 pool serves executor
  const minFailPolicy = {
    ...ovPolicy,
    minimum: { planner: 1, executor: 2, deep: 1, reviewer: 1 }
  };
  const minFailPlan = generate(inv, minFailPolicy);
  assert.equal(minFailPlan.staticEligible, false);
  assert.ok(
    minFailPlan.excluded.some(
      (d) => d.code === ERROR_CODES.STATIC_REQUIREMENT_FAILED && d.field === "tiers.executor"
    )
  );

  // Duplicate roleOverride for same agentRef throws BINDING_CONFLICT
  assert.throws(
    () =>
      generate(inv, {
        ...createDefaultPolicy(),
        roleOverrides: [
          { agentRef: "ag4", roles: ["reviewer"] },
          { agentRef: "ag4", roles: ["deep"] }
        ]
      }),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.BINDING_CONFLICT
  );
});
