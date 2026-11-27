import test from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";

import {
  ALGORITHM_VERSION,
  ContractError,
  DEFAULT_POLICY,
  ERROR_CODES,
  SCHEMA_KINDS,
  SCHEMA_VERSION,
  VALID_ROLES,
  canonicalBytes,
  canonicalJson,
  createDefaultPolicy,
  parseDocument,
  sha256Hex,
  validate
} from "../scripts/lib/routing_contract.mjs";

const ZERO_HASH = "0".repeat(64);
const SAMPLE_HASH_A = "a".repeat(64);
const SAMPLE_HASH_B = "b".repeat(64);

function makeValidManifest() {
  return {
    kind: "manifest",
    schemaVersion: 1,
    sources: [
      {
        id: "src-manifest-1",
        adapter: "generic-manifest",
        version: "1.0.0",
        label: "Supplemental Manifest"
      }
    ],
    models: [
      {
        id: "local-provider/model-a",
        providerId: "local-provider",
        modelId: "model-a",
        poolRef: "pool-p",
        family: "claude",
        capability: 4,
        cost: 2,
        capacity: 5,
        evidenceRefs: ["ev-pool-1"]
      }
    ],
    agents: [
      {
        id: "openspec-executor-local",
        name: "openspec-executor-local",
        modelRef: "local-provider/model-a",
        roles: ["executor", "deep"],
        roleSource: "explicit",
        tools: ["Read", "Write", "Edit", "Bash"],
        declaredAccess: "write-capable",
        evidenceRefs: ["ev-role-1"]
      }
    ],
    pools: [
      {
        id: "pool-p",
        grants: [
          {
            effect: "allow",
            roles: ["executor", "deep"],
            modelRefs: ["local-provider/model-a"],
            evidenceRefs: ["ev-pool-1"]
          }
        ]
      }
    ],
    evidence: [
      {
        id: "ev-pool-1",
        sourceRef: "src-manifest-1",
        subjectRef: "local-provider/model-a",
        assertion: "pool",
        valueHash: SAMPLE_HASH_A,
        assurance: "declared"
      },
      {
        id: "ev-role-1",
        sourceRef: "src-manifest-1",
        subjectRef: "openspec-executor-local",
        assertion: "role",
        valueHash: SAMPLE_HASH_B,
        assurance: "declared"
      }
    ],
    diagnostics: [
      {
        code: ERROR_CODES.METADATA_MISSING,
        severity: "info",
        subjectRef: "local-provider/model-a",
        field: "models[0].family"
      }
    ]
  };
}

function makeValidInventory() {
  const inv = makeValidManifest();
  inv.kind = "inventory";
  inv.sources[0].adapter = "zcode";
  inv.evidence[0].assurance = "local-metadata";
  return inv;
}

function makeValidPlan(inventory = makeValidInventory(), policy = createDefaultPolicy()) {
  return {
    kind: "plan",
    schemaVersion: 1,
    algorithmVersion: 1,
    inventoryHash: sha256Hex(inventory),
    policyHash: sha256Hex(policy),
    chainId: "chain-default",
    tiers: {
      planner: [
        { modelRef: "local-provider/model-a", agentRef: "openspec-executor-local", poolRef: "pool-p" }
      ],
      executor: [
        { modelRef: "local-provider/model-a", agentRef: "openspec-executor-local", poolRef: "pool-p" }
      ],
      deep: [
        { modelRef: "local-provider/model-a", agentRef: "openspec-executor-local", poolRef: "pool-p" }
      ],
      reviewer: []
    },
    staticEligible: false,
    degraded: true,
    poolCompliant: false,
    distinctPrimaryPools: 1,
    missingPools: 3,
    excluded: [
      {
        code: ERROR_CODES.NO_INDEPENDENT_REVIEWER,
        severity: "error",
        subjectRef: null,
        field: "tiers.reviewer"
      }
    ]
  };
}

function makeValidAdvisory() {
  return {
    kind: "advisory",
    schemaVersion: 1,
    role: "executor",
    candidate: {
      tier: 0,
      agentRef: "openspec-executor-local",
      modelRef: "local-provider/model-a",
      poolRef: "pool-p"
    },
    dispatchable: false,
    reviewerAcceptance: "unavailable",
    health: "unverified",
    diagnostics: []
  };
}

function makeValidResult() {
  return {
    kind: "result",
    schemaVersion: 1,
    ok: true,
    data: makeValidAdvisory(),
    attempts: [
      { role: "executor", tier: 0, outcome: "model-failed" },
      { role: "executor", tier: 1, outcome: "success" }
    ],
    diagnostics: []
  };
}

function makeValidProbeConfig() {
  return {
    kind: "probe-config",
    schemaVersion: 1,
    targets: [
      {
        providerId: "local-provider",
        baseUrl: "http://127.0.0.1:4010/v1",
        credentialEnv: "LOCAL_PROBE_KEY"
      },
      {
        providerId: "remote-provider",
        baseUrl: "https://example.invalid/v1",
        credentialEnv: null
      }
    ],
    timeoutMs: 5000,
    maxAttempts: 4,
    maxOutputTokens: 16
  };
}

test("A1: constants and all 13 schema kinds validate cleanly", () => {
  assert.equal(SCHEMA_VERSION, 1);
  assert.equal(ALGORITHM_VERSION, 1);
  assert.deepEqual(VALID_ROLES, ["planner", "executor", "deep", "reviewer"]);
  assert.equal(SCHEMA_KINDS.length, 13);

  const manifest = makeValidManifest();
  const inventory = makeValidInventory();
  const policy = createDefaultPolicy();
  const plan = makeValidPlan(inventory, policy);
  const advisory = makeValidAdvisory();
  const result = makeValidResult();
  const probeConfig = makeValidProbeConfig();

  assert.equal(validate("manifest", manifest), manifest);
  assert.equal(validate("inventory", inventory), inventory);
  assert.equal(validate("model", inventory.models[0]), inventory.models[0]);
  assert.equal(validate("agent", inventory.agents[0]), inventory.agents[0]);
  assert.equal(validate("pool", inventory.pools[0]), inventory.pools[0]);
  assert.equal(validate("evidence", inventory.evidence[0]), inventory.evidence[0]);
  assert.equal(validate("policy", policy, { inventory }), policy);
  assert.equal(validate("policy", DEFAULT_POLICY), DEFAULT_POLICY);
  assert.equal(validate("plan", plan, { inventory, policy, verifyHashes: true }), plan);
  assert.equal(validate("advisory", advisory, { inventory }), advisory);
  assert.equal(validate("diagnostic", inventory.diagnostics[0]), inventory.diagnostics[0]);
  assert.equal(validate("attempt", result.attempts[0]), result.attempts[0]);
  assert.equal(validate("result", result, { inventory }), result);
  assert.equal(validate("probe-config", probeConfig), probeConfig);

  assert.deepEqual(policy, {
    kind: "policy",
    schemaVersion: 1,
    minimum: { planner: 1, executor: 1, deep: 1, reviewer: 1 },
    plannerCostLimit: 3,
    bindings: [],
    roleOverrides: [],
    poolExceptions: []
  });
});

test("A1: parseDocument rejects duplicate JSON keys including nested and unicode-escaped keys", () => {
  assert.throws(
    () => parseDocument('{"kind":"policy","kind":"plan"}'),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.INVALID_SCHEMA
  );

  assert.throws(
    () =>
      parseDocument(
        '{"kind":"policy","schemaVersion":1,"minimum":{"planner":1,"planner":2},"plannerCostLimit":3,"bindings":[],"roleOverrides":[],"poolExceptions":[]}'
      ),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.INVALID_SCHEMA
  );

  assert.throws(
    () => parseDocument('{"items":[{"id":"a","\\u0069d":"b"}]}'),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.INVALID_SCHEMA
  );

  // __proto__ must not pollute Object.prototype and must fail unknown-field check on validation
  const protoDoc = parseDocument('{"__proto__":{"polluted":true},"kind":"policy"}');
  assert.equal({}.polluted, undefined);
  assert.throws(
    () => validate("policy", protoDoc),
    (err) => err instanceof ContractError && err.code === ERROR_CODES.INVALID_SCHEMA
  );

  // Invalid non-object or malformed JSON
  assert.throws(() => parseDocument("[]"), ContractError);
  assert.throws(() => parseDocument("null"), ContractError);
  assert.throws(() => parseDocument('{"a":1,}'), ContractError);
  assert.throws(() => parseDocument('{"a":1} trailing'), ContractError);
  assert.throws(() => parseDocument(123), (err) => err.code === ERROR_CODES.INVALID_ARGUMENT);

  // Valid round-trip with expectedKind
  const parsedPolicy = parseDocument(JSON.stringify(createDefaultPolicy()), "policy");
  assert.equal(parsedPolicy.plannerCostLimit, 3);
});

test("A1: rejects unknown fields, unsupported versions, invalid roles/scores/hashes, and non-NFC ids", () => {
  // Unknown field
  const badModel = { ...makeValidInventory().models[0], extra: true };
  assert.throws(
    () => validate("model", badModel),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "extra"
  );

  // Unsupported schemaVersion & algorithmVersion
  const badVerPolicy = { ...createDefaultPolicy(), schemaVersion: 2 };
  assert.throws(
    () => validate("policy", badVerPolicy),
    (err) => err.code === ERROR_CODES.UNSUPPORTED_VERSION
  );

  const badAlgPlan = { ...makeValidPlan(), algorithmVersion: 2 };
  assert.throws(
    () => validate("plan", badAlgPlan),
    (err) => err.code === ERROR_CODES.UNSUPPORTED_VERSION
  );

  // Non-integer or out-of-range scores
  for (const badScore of [-1, 6, 3.5, "3", Number.NaN]) {
    assert.throws(
      () => validate("model", { ...makeValidInventory().models[0], capability: badScore }),
      (err) => err.code === ERROR_CODES.INVALID_SCHEMA
    );
  }
  assert.doesNotThrow(() =>
    validate("model", { ...makeValidInventory().models[0], capability: 0, cost: 5, capacity: null })
  );

  // Non-NFC id and lone surrogate
  const nfdId = "model-cafe\u0301";
  const nfcId = "model-caf\u00e9";
  assert.throws(
    () => validate("model", { ...makeValidInventory().models[0], id: nfdId }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );
  assert.doesNotThrow(() =>
    validate("model", { ...makeValidInventory().models[0], id: nfcId })
  );
  assert.throws(
    () => validate("model", { ...makeValidInventory().models[0], id: "bad-\uD800" }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );
  assert.throws(
    () => validate("model", { ...makeValidInventory().models[0], id: "" }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );

  // Invalid hash format (uppercase, wrong length, non-hex)
  for (const badHash of ["A".repeat(64), "a".repeat(63), "g".repeat(64), 123]) {
    assert.throws(
      () => validate("evidence", { ...makeValidInventory().evidence[0], valueHash: badHash }),
      (err) => err.code === ERROR_CODES.INVALID_SCHEMA
    );
  }

  // Invalid role
  assert.throws(
    () => validate("attempt", { role: "admin", tier: 0, outcome: "success" }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );
});

test("A1: rejects dangling references and duplicate entity IDs", () => {
  // Duplicate model ID
  const dupInv = makeValidInventory();
  dupInv.models.push({ ...dupInv.models[0] });
  assert.throws(
    () => validate("inventory", dupInv),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );

  // Dangling Model.poolRef
  const badPoolRef = makeValidInventory();
  badPoolRef.models[0].poolRef = "nonexistent-pool";
  assert.throws(
    () => validate("inventory", badPoolRef),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "models[0].poolRef"
  );

  // Dangling Model.evidenceRefs
  const badModelEv = makeValidInventory();
  badModelEv.models[0].evidenceRefs = ["missing-ev"];
  assert.throws(
    () => validate("inventory", badModelEv),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "models[0].evidenceRefs[0]"
  );

  // Dangling Agent.modelRef
  const badAgentModel = makeValidInventory();
  badAgentModel.agents[0].modelRef = "missing-model";
  assert.throws(
    () => validate("inventory", badAgentModel),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "agents[0].modelRef"
  );

  // Dangling Pool.grants[].modelRefs
  const badGrantModel = makeValidInventory();
  badGrantModel.pools[0].grants[0].modelRefs = ["missing-model"];
  assert.throws(
    () => validate("inventory", badGrantModel),
    (err) =>
      err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "pools[0].grants[0].modelRefs[0]"
  );

  // Dangling Evidence.sourceRef and subjectRef
  const badEvSrc = makeValidInventory();
  badEvSrc.evidence[0].sourceRef = "missing-src";
  assert.throws(
    () => validate("inventory", badEvSrc),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "evidence[0].sourceRef"
  );

  const badEvSubj = makeValidInventory();
  badEvSubj.evidence[0].subjectRef = "missing-subj";
  assert.throws(
    () => validate("inventory", badEvSubj),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "evidence[0].subjectRef"
  );

  // Dangling Policy.bindings and Policy.poolExceptions.evidenceRef against inventory
  const inv = makeValidInventory();
  const badBindingPolicy = {
    ...createDefaultPolicy(),
    bindings: [{ role: "executor", modelRef: "missing-model", agentRef: "openspec-executor-local" }]
  };
  assert.throws(
    () => validate("policy", badBindingPolicy, { inventory: inv }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "bindings[0].modelRef"
  );

  const badExceptionPolicy = {
    ...createDefaultPolicy(),
    poolExceptions: [
      {
        poolRef: "pool-p",
        roles: ["executor"],
        modelRefs: ["local-provider/model-a"],
        evidenceRef: "missing-ev"
      }
    ]
  };
  assert.throws(
    () => validate("policy", badExceptionPolicy, { inventory: inv }),
    (err) =>
      err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "poolExceptions[0].evidenceRef"
  );
});

test("A1: ProbeConfig bounds and URL safety validation", () => {
  const base = makeValidProbeConfig();
  assert.throws(
    () => validate("probe-config", { ...base, timeoutMs: 20001 }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );
  assert.throws(
    () => validate("probe-config", { ...base, maxAttempts: 33 }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );
  assert.throws(
    () => validate("probe-config", { ...base, maxOutputTokens: 129 }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );

  for (const badUrl of [
    "http://example.invalid/v1",
    "https://user:pass@example.invalid/v1",
    "https://example.invalid/v1?foo=bar",
    "https://example.invalid/v1#frag"
  ]) {
    assert.throws(
      () =>
        validate("probe-config", {
          ...base,
          targets: [{ providerId: "p1", baseUrl: badUrl, credentialEnv: null }]
        }),
      (err) => err.code === ERROR_CODES.INVALID_SCHEMA
    );
  }

  assert.throws(
    () =>
      validate("probe-config", {
        ...base,
        targets: [{ providerId: "p1", baseUrl: "https://example.invalid/v1", credentialEnv: "sk-raw-secret" }]
      }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );
});

test("A1: canonicalBytes enforces UTF-8 byte key sorting, NFC normalization, set sorting, preserved tiers/attempts order, and golden SHA-256 vectors", () => {
  // Unsigned UTF-8 byte order vs UTF-16 order:
  // U+E000 (\uE000 -> UTF-8 EF 80 80) < U+1F600 (\u{1F600} -> UTF-8 F0 9F 98 80)
  // even though in UTF-16 code units 0xD83D < 0xE000.
  const utf8Obj = { "\u{1F600}": 1, "\uE000": 2, b: 3, a: 4 };
  assert.equal(canonicalJson(utf8Obj), '{"a":4,"b":3,"\uE000":2,"\u{1F600}":1}');

  // NFC normalization on strings and keys
  assert.deepEqual(
    canonicalBytes({ label: "cafe\u0301" }),
    canonicalBytes({ label: "caf\u00e9" })
  );
  assert.throws(
    () => canonicalBytes({ "cafe\u0301": 1, "caf\u00e9": 2 }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );

  // Integer-only enforcement and -0 normalization
  assert.equal(canonicalJson({ n: -0 }), '{"n":0}');
  for (const badNum of [1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(
      () => canonicalBytes({ n: badNum }),
      (err) => err.code === ERROR_CODES.INVALID_SCHEMA
    );
  }

  // Preserved tiers & attempts ordering vs sorted sets & entities
  const planA = {
    kind: "plan",
    schemaVersion: 1,
    algorithmVersion: 1,
    inventoryHash: ZERO_HASH,
    policyHash: ZERO_HASH,
    chainId: "chain-golden",
    tiers: {
      planner: [
        { modelRef: "z/model", agentRef: "z-agent", poolRef: "z-pool" },
        { modelRef: "a/model", agentRef: "a-agent", poolRef: "a-pool" }
      ],
      executor: [],
      deep: [],
      reviewer: []
    },
    staticEligible: false,
    degraded: true,
    poolCompliant: false,
    distinctPrimaryPools: 1,
    missingPools: 3,
    excluded: [
      { code: ERROR_CODES.POOL_UNKNOWN, severity: "warning", subjectRef: "z/model", field: null },
      { code: ERROR_CODES.AUTH_UNKNOWN, severity: "warning", subjectRef: "a/model", field: null }
    ]
  };
  const planBytes = canonicalBytes(planA);
  assert.ok(Buffer.isBuffer(planBytes));
  assert.equal(planBytes.includes(0x0d), false);

  const expectedGoldenPlanJson =
    '{"algorithmVersion":1,"chainId":"chain-golden","degraded":true,"distinctPrimaryPools":1,' +
    '"excluded":[{"code":"AUTH_UNKNOWN","field":null,"severity":"warning","subjectRef":"a/model"},' +
    '{"code":"POOL_UNKNOWN","field":null,"severity":"warning","subjectRef":"z/model"}],' +
    `"inventoryHash":"${ZERO_HASH}","kind":"plan","missingPools":3,"policyHash":"${ZERO_HASH}",` +
    '"poolCompliant":false,"schemaVersion":1,"staticEligible":false,' +
    '"tiers":{"deep":[],"executor":[],"planner":[' +
    '{"agentRef":"z-agent","modelRef":"z/model","poolRef":"z-pool"},' +
    '{"agentRef":"a-agent","modelRef":"a/model","poolRef":"a-pool"}],' +
    '"reviewer":[]}}';
  const expectedPlanSha256 = crypto
    .createHash("sha256")
    .update(expectedGoldenPlanJson, "utf8")
    .digest("hex");

  assert.equal(planBytes.toString("utf8"), expectedGoldenPlanJson);
  assert.equal(sha256Hex(planA), expectedPlanSha256);
  // Fixed golden hash vector verification
  assert.equal(
    sha256Hex(planA),
    "de09673ef84f2a59406277bdaf157d31b403f70063b37dd77a788753c4b8e169"
  );

  // Inventory entity collection sorting independence
  const invA = makeValidInventory();
  const invB = makeValidInventory();
  invB.evidence = [...invB.evidence].reverse();
  assert.deepEqual(canonicalBytes(invA), canonicalBytes(invB));
  assert.equal(sha256Hex(invA), sha256Hex(invB));

  // Attempts order preserved, Policy golden SHA-256 vector
  const goldenPolicyJson =
    '{"bindings":[],"kind":"policy","minimum":{"deep":1,"executor":1,"planner":1,"reviewer":1},' +
    '"plannerCostLimit":3,"poolExceptions":[],"roleOverrides":[],"schemaVersion":1}';
  assert.equal(canonicalBytes(DEFAULT_POLICY).toString("utf8"), goldenPolicyJson);
  assert.equal(
    sha256Hex(DEFAULT_POLICY),
    "8403a56dfaf432943d6aeb90e061b7f3b4dc1f6759f600d3c274e22d5c8a5647"
  );
  assert.equal(
    crypto.createHash("sha256").update(goldenPolicyJson, "utf8").digest("hex"),
    "8403a56dfaf432943d6aeb90e061b7f3b4dc1f6759f600d3c274e22d5c8a5647"
  );

  // Set deduplication/sorting vs attempts preservation
  const res1 = {
    kind: "result",
    schemaVersion: 1,
    ok: false,
    data: null,
    attempts: [
      { role: "reviewer", tier: 1, outcome: "timeout" },
      { role: "reviewer", tier: 0, outcome: "model-failed" }
    ],
    diagnostics: []
  };
  assert.equal(
    canonicalJson(res1),
    '{"attempts":[{"outcome":"timeout","role":"reviewer","tier":1},{"outcome":"model-failed","role":"reviewer","tier":0}],"data":null,"diagnostics":[],"kind":"result","ok":false,"schemaVersion":1}'
  );

  const modelOrderA = {
    id: "m1",
    providerId: "p",
    modelId: "m",
    poolRef: null,
    family: null,
    capability: 3,
    cost: 2,
    capacity: 4,
    evidenceRefs: ["ev-2", "ev-1", "ev-2"]
  };
  const modelOrderB = { ...modelOrderA, evidenceRefs: ["ev-1", "ev-2"] };
  assert.deepEqual(canonicalBytes(modelOrderA), canonicalBytes(modelOrderB));
});

test("A2: manifest rejects zcode, local-metadata, host-attested, and privileged runtime fields", () => {
  // Reject zcode adapter in manifest
  const zcodeSpoof = makeValidManifest();
  zcodeSpoof.sources[0].adapter = "zcode";
  assert.throws(
    () => validate("manifest", zcodeSpoof),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "sources[0].adapter"
  );

  // Reject local-metadata assurance in manifest
  const localMetaSpoof = makeValidManifest();
  localMetaSpoof.evidence[0].assurance = "local-metadata";
  assert.throws(
    () => validate("manifest", localMetaSpoof),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "evidence[0].assurance"
  );

  // Reject host-attested assurance in both manifest and inventory
  for (const kind of ["manifest", "inventory"]) {
    const doc = kind === "manifest" ? makeValidManifest() : makeValidInventory();
    doc.evidence[0].assurance = "host-attested";
    assert.throws(
      () => validate(kind, doc),
      (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "evidence[0].assurance"
    );
  }

  // Reject privileged runtime fields on manifest, agent, policy, advisory
  const privAgent = { ...makeValidManifest().agents[0], sandbox: "workspace-scoped", registered: true };
  assert.throws(
    () => validate("agent", privAgent),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );

  const privPolicy = { ...createDefaultPolicy(), grants: [{ effect: "allow" }] };
  assert.throws(
    () => validate("policy", privPolicy),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "grants"
  );

  const privManifest = { ...makeValidManifest(), controlPlaneIsolated: true };
  assert.throws(
    () => validate("manifest", privManifest),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "controlPlaneIsolated"
  );
});

test("A2: Advisory locks dispatchable=false and reviewerAcceptance=unavailable", () => {
  const advTrue = { ...makeValidAdvisory(), dispatchable: true };
  assert.throws(
    () => validate("advisory", advTrue),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "dispatchable"
  );

  for (const badAccept of ["accepted", "available", "passed", null]) {
    assert.throws(
      () => validate("advisory", { ...makeValidAdvisory(), reviewerAcceptance: badAccept }),
      (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "reviewerAcceptance"
    );
  }
});

test("A2: Diagnostic forbids free text, raw exceptions, accounts, absolute paths, and HTTP bodies", () => {
  // Extra free-text fields rejected
  for (const extraKey of ["message", "detail", "error", "stack", "body", "raw"]) {
    assert.throws(
      () =>
        validate("diagnostic", {
          code: ERROR_CODES.IO_FAILED,
          severity: "error",
          subjectRef: null,
          field: null,
          [extraKey]: "free text"
        }),
      (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === extraKey
    );
  }

  // Unknown/free-form diagnostic code rejected
  assert.throws(
    () =>
      validate("diagnostic", {
        code: "FREE_TEXT_ERROR /home/ubuntu/.zcode",
        severity: "error",
        subjectRef: null,
        field: null
      }),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "code"
  );

  // Absolute paths, URLs, accounts, raw exceptions, HTTP bodies rejected in subjectRef
  for (const unsafeRef of [
    "/home/ubuntu/.zcode/v2/provider_config.json",
    "C:\\Users\\alice\\.zcode",
    "\\\\server\\share\\file",
    "https://api.example.com/v1",
    "user@example.com",
    "Error: ENOENT",
    "HTTP/1.1 401 Unauthorized",
    "Bearer sk-secret",
    "some free form text"
  ]) {
    assert.throws(
      () =>
        validate("diagnostic", {
          code: ERROR_CODES.IO_FAILED,
          severity: "error",
          subjectRef: unsafeRef,
          field: null
        }),
      (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "subjectRef"
    );
  }

  // Non-schema-path rejected in field
  for (const unsafeField of [
    "/home/ubuntu/.zcode",
    "agents[0].modelRef: bad value",
    "Error: something failed"
  ]) {
    assert.throws(
      () =>
        validate("diagnostic", {
          code: ERROR_CODES.INVALID_SCHEMA,
          severity: "error",
          subjectRef: null,
          field: unsafeField
        }),
      (err) => err.code === ERROR_CODES.INVALID_SCHEMA && err.field === "field"
    );
  }

  // Valid sanitized diagnostic accepted
  assert.doesNotThrow(() =>
    validate("diagnostic", {
      code: ERROR_CODES.POOL_UNKNOWN,
      severity: "warning",
      subjectRef: "local-provider/model-a",
      field: "models[0].poolRef"
    })
  );
});
