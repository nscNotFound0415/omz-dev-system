import * as crypto from "node:crypto";

export const SCHEMA_VERSION = 1;
export const ALGORITHM_VERSION = 1;

export const VALID_ROLES = Object.freeze(["planner", "executor", "deep", "reviewer"]);
export const SOURCE_ADAPTERS = Object.freeze(["zcode", "generic-manifest"]);
export const ROLE_SOURCES = Object.freeze(["explicit", "host-convention", "policy", "unknown"]);
export const DECLARED_ACCESS_VALUES = Object.freeze([
  "write-capable",
  "shell-capable",
  "read-declared",
  "unknown"
]);
export const GRANT_EFFECTS = Object.freeze(["allow", "deny"]);
export const EVIDENCE_ASSERTIONS = Object.freeze([
  "identity",
  "role",
  "pool",
  "authorization",
  "capability",
  "cost",
  "capacity",
  "family",
  "tools"
]);
export const EVIDENCE_ASSURANCES = Object.freeze(["declared", "local-metadata"]);
export const DIAGNOSTIC_SEVERITIES = Object.freeze(["info", "warning", "error"]);
export const HEALTH_STATUSES = Object.freeze(["unverified", "passed", "failed"]);
export const ATTEMPT_OUTCOMES = Object.freeze([
  "success",
  "model-failed",
  "pool-failed",
  "auth-failed",
  "timeout",
  "cancelled"
]);

export const SCHEMA_KINDS = Object.freeze([
  "manifest",
  "inventory",
  "model",
  "agent",
  "pool",
  "evidence",
  "policy",
  "plan",
  "advisory",
  "diagnostic",
  "result",
  "attempt",
  "probe-config"
]);

export const ERROR_CODES = Object.freeze({
  INVALID_ARGUMENT: "INVALID_ARGUMENT",
  INVALID_SCHEMA: "INVALID_SCHEMA",
  UNSUPPORTED_VERSION: "UNSUPPORTED_VERSION",
  AMBIGUOUS_IDENTITY: "AMBIGUOUS_IDENTITY",
  BINDING_CONFLICT: "BINDING_CONFLICT",
  STATIC_REQUIREMENT_FAILED: "STATIC_REQUIREMENT_FAILED",
  INDEPENDENT_REVIEW_UNAVAILABLE: "INDEPENDENT_REVIEW_UNAVAILABLE",
  CHAIN_EXHAUSTED: "CHAIN_EXHAUSTED",
  PROBE_BUDGET_EXHAUSTED: "PROBE_BUDGET_EXHAUSTED",
  IO_FAILED: "IO_FAILED",
  UNSUPPORTED_SOURCE_VERSION: "UNSUPPORTED_SOURCE_VERSION",
  PATH_OUTSIDE_ROOT: "PATH_OUTSIDE_ROOT",
  DISCOVERY_LIMIT_EXCEEDED: "DISCOVERY_LIMIT_EXCEEDED",
  AUTH_DENIED: "AUTH_DENIED",
  AUTH_UNKNOWN: "AUTH_UNKNOWN",
  POOL_UNKNOWN: "POOL_UNKNOWN",
  CAPABILITY_UNKNOWN: "CAPABILITY_UNKNOWN",
  FAMILY_UNKNOWN: "FAMILY_UNKNOWN",
  POOL_EXCEPTION_REQUIRED: "POOL_EXCEPTION_REQUIRED",
  NO_INDEPENDENT_REVIEWER: "NO_INDEPENDENT_REVIEWER",
  AGENT_METADATA_INVALID: "AGENT_METADATA_INVALID",
  METADATA_PROJECTION_REQUIRED: "METADATA_PROJECTION_REQUIRED",
  METADATA_MISSING: "METADATA_MISSING",
  SAME_POOL_REDUNDANT: "SAME_POOL_REDUNDANT",
  PROBE_MODEL_FAILED: "PROBE_MODEL_FAILED",
  PROBE_POOL_FAILED: "PROBE_POOL_FAILED",
  HOST_CONTROL_UNAVAILABLE: "HOST_CONTROL_UNAVAILABLE",
  HOST_EVIDENCE_INCOMPLETE: "HOST_EVIDENCE_INCOMPLETE",
  HOST_IDENTITY_UNKNOWN: "HOST_IDENTITY_UNKNOWN",
  HOST_PERMISSION_DENIED: "HOST_PERMISSION_DENIED",
  HOST_SCOPE_UNAPPROVED: "HOST_SCOPE_UNAPPROVED",
  HOST_PLAN_MISMATCH: "HOST_PLAN_MISMATCH",
  HOST_REVIEWER_UNAVAILABLE: "HOST_REVIEWER_UNAVAILABLE",
  HOST_PROBE_FAILED: "HOST_PROBE_FAILED",
  HOST_REVISION_CHANGED: "HOST_REVISION_CHANGED"
});

export const DEFAULT_POLICY = Object.freeze({
  kind: "policy",
  schemaVersion: 1,
  minimum: Object.freeze({
    planner: 1,
    executor: 1,
    deep: 1,
    reviewer: 1
  }),
  plannerCostLimit: 3,
  bindings: Object.freeze([]),
  roleOverrides: Object.freeze([]),
  poolExceptions: Object.freeze([])
});

export function createDefaultPolicy() {
  return {
    kind: "policy",
    schemaVersion: 1,
    minimum: {
      planner: 1,
      executor: 1,
      deep: 1,
      reviewer: 1
    },
    plannerCostLimit: 3,
    bindings: [],
    roleOverrides: [],
    poolExceptions: []
  };
}

const VALID_ROLE_SET = new Set(VALID_ROLES);
const SOURCE_ADAPTER_SET = new Set(SOURCE_ADAPTERS);
const ROLE_SOURCE_SET = new Set(ROLE_SOURCES);
const DECLARED_ACCESS_SET = new Set(DECLARED_ACCESS_VALUES);
const GRANT_EFFECT_SET = new Set(GRANT_EFFECTS);
const EVIDENCE_ASSERTION_SET = new Set(EVIDENCE_ASSERTIONS);
const EVIDENCE_ASSURANCE_SET = new Set(EVIDENCE_ASSURANCES);
const DIAGNOSTIC_SEVERITY_SET = new Set(DIAGNOSTIC_SEVERITIES);
const HEALTH_STATUS_SET = new Set(HEALTH_STATUSES);
const ATTEMPT_OUTCOME_SET = new Set(ATTEMPT_OUTCOMES);
const DIAGNOSTIC_CODE_SET = new Set(Object.values(ERROR_CODES));

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const SCHEMA_FIELD_PATH_RE =
  /^[a-zA-Z][a-zA-Z0-9_]*(\[[0-9]+\])?(\.[a-zA-Z][a-zA-Z0-9_]*(\[[0-9]+\])?)*$/;
const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export class ContractError extends Error {
  constructor(code, message, { field = null, subjectRef = null, severity = "error" } = {}) {
    super(message);
    this.name = "ContractError";
    this.code = code;
    this.field = field;
    this.subjectRef = subjectRef;
    this.severity = severity;
  }

  toDiagnostic() {
    return {
      code: this.code,
      severity: this.severity,
      subjectRef: this.subjectRef,
      field: this.field
    };
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isWellFormedUnicode(str) {
  if (typeof str.isWellFormed === "function") {
    return str.isWellFormed();
  }
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
      } else {
        return false;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

function joinField(prefix, key) {
  if (!prefix) return key;
  if (key.startsWith("[")) return `${prefix}${key}`;
  return `${prefix}.${key}`;
}

function assertPlainObject(value, field) {
  if (!isPlainObject(value)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Expected object at ${field || "root"}`, {
      field: field || null
    });
  }
}

function assertExactKeys(obj, allowedKeys, field) {
  assertPlainObject(obj, field);
  const allowedSet = new Set(allowedKeys);
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Unknown field`, {
        field: joinField(field, key)
      });
    }
  }
  for (const required of allowedKeys) {
    if (!Object.hasOwn(obj, required)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Missing required field`, {
        field: joinField(field, required)
      });
    }
  }
}

function assertNonEmptyNfcString(value, field) {
  if (typeof value !== "string" || value.length === 0) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Expected non-empty string`, {
      field
    });
  }
  if (!isWellFormedUnicode(value) || value !== value.normalize("NFC")) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Expected well-formed NFC string`, {
      field
    });
  }
}

function assertNullableNfcString(value, field) {
  if (value === null) return;
  assertNonEmptyNfcString(value, field);
}

function assertSha256Hex(value, field) {
  if (typeof value !== "string" || !SHA256_HEX_RE.test(value)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Expected 64-char lowercase SHA-256 hex`, {
      field
    });
  }
}

function assertBoolean(value, field) {
  if (typeof value !== "boolean") {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Expected boolean`, { field });
  }
}

function assertIntegerInRange(value, min, max, field) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new ContractError(
      ERROR_CODES.INVALID_SCHEMA,
      `Expected integer in range ${min}..${max}`,
      { field }
    );
  }
}

function assertNullableScore(value, field) {
  if (value === null) return;
  assertIntegerInRange(value, 0, 5, field);
}

function assertArray(value, field) {
  if (!Array.isArray(value)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Expected array`, { field });
  }
}

function assertRole(value, field) {
  if (typeof value !== "string" || !VALID_ROLE_SET.has(value)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid role`, { field });
  }
}

function assertRoleArray(value, field) {
  assertArray(value, field);
  for (let i = 0; i < value.length; i++) {
    assertRole(value[i], `${field}[${i}]`);
  }
}

function assertNfcIdArray(value, field) {
  assertArray(value, field);
  for (let i = 0; i < value.length; i++) {
    assertNonEmptyNfcString(value[i], `${field}[${i}]`);
  }
}

function assertSchemaVersion(value, field = "schemaVersion") {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid schemaVersion`, { field });
  }
  if (value !== SCHEMA_VERSION) {
    throw new ContractError(ERROR_CODES.UNSUPPORTED_VERSION, `Unsupported schemaVersion`, {
      field
    });
  }
}

function validateDiagnosticObject(value, field = null) {
  assertExactKeys(value, ["code", "severity", "subjectRef", "field"], field);

  if (typeof value.code !== "string" || !DIAGNOSTIC_CODE_SET.has(value.code)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid diagnostic code`, {
      field: joinField(field, "code")
    });
  }

  if (typeof value.severity !== "string" || !DIAGNOSTIC_SEVERITY_SET.has(value.severity)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid diagnostic severity`, {
      field: joinField(field, "severity")
    });
  }

  if (value.subjectRef !== null) {
    const sf = joinField(field, "subjectRef");
    assertNonEmptyNfcString(value.subjectRef, sf);
    if (
      /[\s\x00-\x1f\x7f]/.test(value.subjectRef) ||
      value.subjectRef.startsWith("/") ||
      /^[A-Za-z]:[\\/]/.test(value.subjectRef) ||
      value.subjectRef.includes("\\") ||
      value.subjectRef.includes("://") ||
      value.subjectRef.includes("@") ||
      /[{}[\]<>?=;"'`]/.test(value.subjectRef) ||
      /^(Error|TypeError|SyntaxError|RangeError|ReferenceError):/i.test(value.subjectRef) ||
      /^(Bearer|Basic|api[_-]?key)/i.test(value.subjectRef)
    ) {
      throw new ContractError(
        ERROR_CODES.INVALID_SCHEMA,
        `Diagnostic subjectRef violates sanitization boundary`,
        { field: sf }
      );
    }
  }

  if (value.field !== null) {
    const ff = joinField(field, "field");
    assertNonEmptyNfcString(value.field, ff);
    if (!SCHEMA_FIELD_PATH_RE.test(value.field)) {
      throw new ContractError(
        ERROR_CODES.INVALID_SCHEMA,
        `Diagnostic field must be a schema path`,
        { field: ff }
      );
    }
  }
}

function validateSourceObject(value, field, { isManifest = false } = {}) {
  assertExactKeys(value, ["id", "adapter", "version", "label"], field);
  assertNonEmptyNfcString(value.id, joinField(field, "id"));
  if (typeof value.adapter !== "string" || !SOURCE_ADAPTER_SET.has(value.adapter)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid source adapter`, {
      field: joinField(field, "adapter")
    });
  }
  if (isManifest && value.adapter !== "generic-manifest") {
    throw new ContractError(
      ERROR_CODES.INVALID_SCHEMA,
      `Manifest source adapter must be generic-manifest`,
      { field: joinField(field, "adapter"), subjectRef: value.id }
    );
  }
  assertNonEmptyNfcString(value.version, joinField(field, "version"));
  assertNonEmptyNfcString(value.label, joinField(field, "label"));
}

function validateModelObject(value, field = null) {
  assertExactKeys(
    value,
    [
      "id",
      "providerId",
      "modelId",
      "poolRef",
      "family",
      "capability",
      "cost",
      "capacity",
      "evidenceRefs"
    ],
    field
  );
  assertNonEmptyNfcString(value.id, joinField(field, "id"));
  assertNonEmptyNfcString(value.providerId, joinField(field, "providerId"));
  assertNonEmptyNfcString(value.modelId, joinField(field, "modelId"));
  assertNullableNfcString(value.poolRef, joinField(field, "poolRef"));
  assertNullableNfcString(value.family, joinField(field, "family"));
  assertNullableScore(value.capability, joinField(field, "capability"));
  assertNullableScore(value.cost, joinField(field, "cost"));
  assertNullableScore(value.capacity, joinField(field, "capacity"));
  assertNfcIdArray(value.evidenceRefs, joinField(field, "evidenceRefs"));
}

function validateAgentObject(value, field = null) {
  assertExactKeys(
    value,
    ["id", "name", "modelRef", "roles", "roleSource", "tools", "declaredAccess", "evidenceRefs"],
    field
  );
  assertNonEmptyNfcString(value.id, joinField(field, "id"));
  assertNonEmptyNfcString(value.name, joinField(field, "name"));
  assertNullableNfcString(value.modelRef, joinField(field, "modelRef"));
  assertRoleArray(value.roles, joinField(field, "roles"));
  if (typeof value.roleSource !== "string" || !ROLE_SOURCE_SET.has(value.roleSource)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid roleSource`, {
      field: joinField(field, "roleSource")
    });
  }
  assertNfcIdArray(value.tools, joinField(field, "tools"));
  if (
    typeof value.declaredAccess !== "string" ||
    !DECLARED_ACCESS_SET.has(value.declaredAccess)
  ) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid declaredAccess`, {
      field: joinField(field, "declaredAccess")
    });
  }
  assertNfcIdArray(value.evidenceRefs, joinField(field, "evidenceRefs"));
}

function validatePoolObject(value, field = null) {
  assertExactKeys(value, ["id", "grants"], field);
  assertNonEmptyNfcString(value.id, joinField(field, "id"));
  const grantsField = joinField(field, "grants");
  assertArray(value.grants, grantsField);
  for (let i = 0; i < value.grants.length; i++) {
    const gf = `${grantsField}[${i}]`;
    const g = value.grants[i];
    assertExactKeys(g, ["effect", "roles", "modelRefs", "evidenceRefs"], gf);
    if (typeof g.effect !== "string" || !GRANT_EFFECT_SET.has(g.effect)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid grant effect`, {
        field: joinField(gf, "effect")
      });
    }
    assertRoleArray(g.roles, joinField(gf, "roles"));
    assertNfcIdArray(g.modelRefs, joinField(gf, "modelRefs"));
    assertNfcIdArray(g.evidenceRefs, joinField(gf, "evidenceRefs"));
  }
}

function validateEvidenceObject(value, field = null, { isManifest = false } = {}) {
  assertExactKeys(
    value,
    ["id", "sourceRef", "subjectRef", "assertion", "valueHash", "assurance"],
    field
  );
  assertNonEmptyNfcString(value.id, joinField(field, "id"));
  assertNonEmptyNfcString(value.sourceRef, joinField(field, "sourceRef"));
  assertNonEmptyNfcString(value.subjectRef, joinField(field, "subjectRef"));
  if (typeof value.assertion !== "string" || !EVIDENCE_ASSERTION_SET.has(value.assertion)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid evidence assertion`, {
      field: joinField(field, "assertion")
    });
  }
  assertSha256Hex(value.valueHash, joinField(field, "valueHash"));
  if (typeof value.assurance !== "string" || !EVIDENCE_ASSURANCE_SET.has(value.assurance)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid evidence assurance`, {
      field: joinField(field, "assurance")
    });
  }
  if (isManifest && value.assurance !== "declared") {
    throw new ContractError(
      ERROR_CODES.INVALID_SCHEMA,
      `Manifest evidence assurance must be declared`,
      { field: joinField(field, "assurance"), subjectRef: value.id }
    );
  }
}

function collectUniqueIds(items, arrayField) {
  const ids = new Set();
  for (let i = 0; i < items.length; i++) {
    const id = items[i].id;
    if (ids.has(id)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Duplicate entity id`, {
        field: `${arrayField}[${i}].id`,
        subjectRef: id
      });
    }
    ids.add(id);
  }
  return ids;
}

function validateInventoryOrManifest(expectedKind, value, field = null) {
  const isManifest = expectedKind === "manifest";
  assertExactKeys(
    value,
    ["kind", "schemaVersion", "sources", "models", "agents", "pools", "evidence", "diagnostics"],
    field
  );
  if (value.kind !== expectedKind) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid document kind`, {
      field: joinField(field, "kind")
    });
  }
  assertSchemaVersion(value.schemaVersion, joinField(field, "schemaVersion"));

  const sourcesField = joinField(field, "sources");
  assertArray(value.sources, sourcesField);
  for (let i = 0; i < value.sources.length; i++) {
    validateSourceObject(value.sources[i], `${sourcesField}[${i}]`, { isManifest });
  }

  const modelsField = joinField(field, "models");
  assertArray(value.models, modelsField);
  for (let i = 0; i < value.models.length; i++) {
    validateModelObject(value.models[i], `${modelsField}[${i}]`);
  }

  const agentsField = joinField(field, "agents");
  assertArray(value.agents, agentsField);
  for (let i = 0; i < value.agents.length; i++) {
    validateAgentObject(value.agents[i], `${agentsField}[${i}]`);
  }

  const poolsField = joinField(field, "pools");
  assertArray(value.pools, poolsField);
  for (let i = 0; i < value.pools.length; i++) {
    validatePoolObject(value.pools[i], `${poolsField}[${i}]`);
  }

  const evidenceField = joinField(field, "evidence");
  assertArray(value.evidence, evidenceField);
  for (let i = 0; i < value.evidence.length; i++) {
    validateEvidenceObject(value.evidence[i], `${evidenceField}[${i}]`, { isManifest });
  }

  const diagnosticsField = joinField(field, "diagnostics");
  assertArray(value.diagnostics, diagnosticsField);
  for (let i = 0; i < value.diagnostics.length; i++) {
    validateDiagnosticObject(value.diagnostics[i], `${diagnosticsField}[${i}]`);
  }

  const sourceIds = collectUniqueIds(value.sources, sourcesField);
  const modelIds = collectUniqueIds(value.models, modelsField);
  const agentIds = collectUniqueIds(value.agents, agentsField);
  const poolIds = collectUniqueIds(value.pools, poolsField);
  const evidenceIds = collectUniqueIds(value.evidence, evidenceField);

  for (let i = 0; i < value.models.length; i++) {
    const m = value.models[i];
    if (m.poolRef !== null && !poolIds.has(m.poolRef)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling poolRef`, {
        field: `${modelsField}[${i}].poolRef`,
        subjectRef: m.id
      });
    }
    for (let j = 0; j < m.evidenceRefs.length; j++) {
      if (!evidenceIds.has(m.evidenceRefs[j])) {
        throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling model evidenceRef`, {
          field: `${modelsField}[${i}].evidenceRefs[${j}]`,
          subjectRef: m.id
        });
      }
    }
  }

  for (let i = 0; i < value.agents.length; i++) {
    const a = value.agents[i];
    if (a.modelRef !== null && !modelIds.has(a.modelRef)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling agent modelRef`, {
        field: `${agentsField}[${i}].modelRef`,
        subjectRef: a.id
      });
    }
    for (let j = 0; j < a.evidenceRefs.length; j++) {
      if (!evidenceIds.has(a.evidenceRefs[j])) {
        throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling agent evidenceRef`, {
          field: `${agentsField}[${i}].evidenceRefs[${j}]`,
          subjectRef: a.id
        });
      }
    }
  }

  for (let i = 0; i < value.pools.length; i++) {
    const p = value.pools[i];
    for (let j = 0; j < p.grants.length; j++) {
      const g = p.grants[j];
      for (let k = 0; k < g.modelRefs.length; k++) {
        if (!modelIds.has(g.modelRefs[k])) {
          throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling pool grant modelRef`, {
            field: `${poolsField}[${i}].grants[${j}].modelRefs[${k}]`,
            subjectRef: p.id
          });
        }
      }
      for (let k = 0; k < g.evidenceRefs.length; k++) {
        if (!evidenceIds.has(g.evidenceRefs[k])) {
          throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling pool grant evidenceRef`, {
            field: `${poolsField}[${i}].grants[${j}].evidenceRefs[${k}]`,
            subjectRef: p.id
          });
        }
      }
    }
  }

  for (let i = 0; i < value.evidence.length; i++) {
    const e = value.evidence[i];
    if (!sourceIds.has(e.sourceRef)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling evidence sourceRef`, {
        field: `${evidenceField}[${i}].sourceRef`,
        subjectRef: e.id
      });
    }
    if (
      !modelIds.has(e.subjectRef) &&
      !agentIds.has(e.subjectRef) &&
      !poolIds.has(e.subjectRef) &&
      !sourceIds.has(e.subjectRef)
    ) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling evidence subjectRef`, {
        field: `${evidenceField}[${i}].subjectRef`,
        subjectRef: e.id
      });
    }
  }
}

function extractInventoryIndex(context) {
  if (!context) return null;
  const inv =
    context.kind === "inventory" || context.kind === "manifest" ? context : context.inventory;
  if (!inv) return null;
  validateInventoryOrManifest(inv.kind, inv, null);
  return {
    inventory: inv,
    modelIds: new Set(inv.models.map((m) => m.id)),
    agentIds: new Set(inv.agents.map((a) => a.id)),
    poolIds: new Set(inv.pools.map((p) => p.id)),
    evidenceIds: new Set(inv.evidence.map((e) => e.id))
  };
}

function validatePolicyObject(value, field = null, context = undefined) {
  assertExactKeys(
    value,
    [
      "kind",
      "schemaVersion",
      "minimum",
      "plannerCostLimit",
      "bindings",
      "roleOverrides",
      "poolExceptions"
    ],
    field
  );
  if (value.kind !== "policy") {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid document kind`, {
      field: joinField(field, "kind")
    });
  }
  assertSchemaVersion(value.schemaVersion, joinField(field, "schemaVersion"));

  const minField = joinField(field, "minimum");
  assertExactKeys(value.minimum, VALID_ROLES, minField);
  for (const role of VALID_ROLES) {
    assertIntegerInRange(value.minimum[role], 0, Number.MAX_SAFE_INTEGER, joinField(minField, role));
  }

  assertIntegerInRange(
    value.plannerCostLimit,
    0,
    Number.MAX_SAFE_INTEGER,
    joinField(field, "plannerCostLimit")
  );

  const bindingsField = joinField(field, "bindings");
  assertArray(value.bindings, bindingsField);
  for (let i = 0; i < value.bindings.length; i++) {
    const bf = `${bindingsField}[${i}]`;
    const b = value.bindings[i];
    assertExactKeys(b, ["role", "modelRef", "agentRef"], bf);
    assertRole(b.role, joinField(bf, "role"));
    assertNonEmptyNfcString(b.modelRef, joinField(bf, "modelRef"));
    assertNonEmptyNfcString(b.agentRef, joinField(bf, "agentRef"));
  }

  const overridesField = joinField(field, "roleOverrides");
  assertArray(value.roleOverrides, overridesField);
  for (let i = 0; i < value.roleOverrides.length; i++) {
    const of = `${overridesField}[${i}]`;
    const o = value.roleOverrides[i];
    assertExactKeys(o, ["agentRef", "roles"], of);
    assertNonEmptyNfcString(o.agentRef, joinField(of, "agentRef"));
    assertRoleArray(o.roles, joinField(of, "roles"));
  }

  const exceptionsField = joinField(field, "poolExceptions");
  assertArray(value.poolExceptions, exceptionsField);
  for (let i = 0; i < value.poolExceptions.length; i++) {
    const ef = `${exceptionsField}[${i}]`;
    const ex = value.poolExceptions[i];
    assertExactKeys(ex, ["poolRef", "roles", "modelRefs", "evidenceRef"], ef);
    assertNonEmptyNfcString(ex.poolRef, joinField(ef, "poolRef"));
    assertRoleArray(ex.roles, joinField(ef, "roles"));
    assertNfcIdArray(ex.modelRefs, joinField(ef, "modelRefs"));
    assertNonEmptyNfcString(ex.evidenceRef, joinField(ef, "evidenceRef"));
  }

  const invIndex = extractInventoryIndex(context);
  if (invIndex) {
    for (let i = 0; i < value.bindings.length; i++) {
      const b = value.bindings[i];
      if (!invIndex.modelIds.has(b.modelRef)) {
        throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling policy binding modelRef`, {
          field: `${bindingsField}[${i}].modelRef`
        });
      }
      if (!invIndex.agentIds.has(b.agentRef)) {
        throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling policy binding agentRef`, {
          field: `${bindingsField}[${i}].agentRef`
        });
      }
    }
    for (let i = 0; i < value.roleOverrides.length; i++) {
      const o = value.roleOverrides[i];
      if (!invIndex.agentIds.has(o.agentRef)) {
        throw new ContractError(
          ERROR_CODES.INVALID_SCHEMA,
          `Dangling policy roleOverride agentRef`,
          { field: `${overridesField}[${i}].agentRef` }
        );
      }
    }
    for (let i = 0; i < value.poolExceptions.length; i++) {
      const ex = value.poolExceptions[i];
      if (!invIndex.poolIds.has(ex.poolRef)) {
        throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling policy poolException poolRef`, {
          field: `${exceptionsField}[${i}].poolRef`
        });
      }
      for (let j = 0; j < ex.modelRefs.length; j++) {
        if (!invIndex.modelIds.has(ex.modelRefs[j])) {
          throw new ContractError(
            ERROR_CODES.INVALID_SCHEMA,
            `Dangling policy poolException modelRef`,
            { field: `${exceptionsField}[${i}].modelRefs[${j}]` }
          );
        }
      }
      if (!invIndex.evidenceIds.has(ex.evidenceRef)) {
        throw new ContractError(
          ERROR_CODES.INVALID_SCHEMA,
          `Dangling policy poolException evidenceRef`,
          { field: `${exceptionsField}[${i}].evidenceRef` }
        );
      }
    }
  }
}

function validatePlanObject(value, field = null, context = undefined) {
  assertExactKeys(
    value,
    [
      "kind",
      "schemaVersion",
      "algorithmVersion",
      "inventoryHash",
      "policyHash",
      "chainId",
      "tiers",
      "staticEligible",
      "degraded",
      "poolCompliant",
      "distinctPrimaryPools",
      "missingPools",
      "excluded"
    ],
    field
  );
  if (value.kind !== "plan") {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid document kind`, {
      field: joinField(field, "kind")
    });
  }
  assertSchemaVersion(value.schemaVersion, joinField(field, "schemaVersion"));

  const algField = joinField(field, "algorithmVersion");
  if (typeof value.algorithmVersion !== "number" || !Number.isInteger(value.algorithmVersion)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid algorithmVersion`, {
      field: algField
    });
  }
  if (value.algorithmVersion !== ALGORITHM_VERSION) {
    throw new ContractError(ERROR_CODES.UNSUPPORTED_VERSION, `Unsupported algorithmVersion`, {
      field: algField
    });
  }

  assertSha256Hex(value.inventoryHash, joinField(field, "inventoryHash"));
  assertSha256Hex(value.policyHash, joinField(field, "policyHash"));
  assertNonEmptyNfcString(value.chainId, joinField(field, "chainId"));

  const tiersField = joinField(field, "tiers");
  assertExactKeys(value.tiers, VALID_ROLES, tiersField);
  for (const role of VALID_ROLES) {
    const rf = joinField(tiersField, role);
    assertArray(value.tiers[role], rf);
    for (let i = 0; i < value.tiers[role].length; i++) {
      const tf = `${rf}[${i}]`;
      const tierItem = value.tiers[role][i];
      assertExactKeys(tierItem, ["modelRef", "agentRef", "poolRef"], tf);
      assertNonEmptyNfcString(tierItem.modelRef, joinField(tf, "modelRef"));
      assertNonEmptyNfcString(tierItem.agentRef, joinField(tf, "agentRef"));
      assertNullableNfcString(tierItem.poolRef, joinField(tf, "poolRef"));
    }
  }

  assertBoolean(value.staticEligible, joinField(field, "staticEligible"));
  assertBoolean(value.degraded, joinField(field, "degraded"));
  assertBoolean(value.poolCompliant, joinField(field, "poolCompliant"));
  assertIntegerInRange(value.distinctPrimaryPools, 0, 4, joinField(field, "distinctPrimaryPools"));
  assertIntegerInRange(value.missingPools, 0, 4, joinField(field, "missingPools"));
  if (value.distinctPrimaryPools + value.missingPools !== 4) {
    throw new ContractError(
      ERROR_CODES.INVALID_SCHEMA,
      `Plan distinctPrimaryPools + missingPools must equal 4`,
      { field: joinField(field, "missingPools") }
    );
  }

  const excludedField = joinField(field, "excluded");
  assertArray(value.excluded, excludedField);
  for (let i = 0; i < value.excluded.length; i++) {
    validateDiagnosticObject(value.excluded[i], `${excludedField}[${i}]`);
  }

  const invIndex = extractInventoryIndex(context);
  if (invIndex) {
    for (const role of VALID_ROLES) {
      const list = value.tiers[role];
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        const tf = `${joinField(tiersField, role)}[${i}]`;
        if (!invIndex.modelIds.has(t.modelRef)) {
          throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling plan tier modelRef`, {
            field: joinField(tf, "modelRef")
          });
        }
        if (!invIndex.agentIds.has(t.agentRef)) {
          throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling plan tier agentRef`, {
            field: joinField(tf, "agentRef")
          });
        }
        if (t.poolRef !== null && !invIndex.poolIds.has(t.poolRef)) {
          throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling plan tier poolRef`, {
            field: joinField(tf, "poolRef")
          });
        }
      }
    }
    if (context?.verifyHashes) {
      if (value.inventoryHash !== sha256Hex(invIndex.inventory)) {
        throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Plan inventoryHash mismatch`, {
          field: joinField(field, "inventoryHash")
        });
      }
      if (context.policy) {
        validatePolicyObject(context.policy, null);
        if (value.policyHash !== sha256Hex(context.policy)) {
          throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Plan policyHash mismatch`, {
            field: joinField(field, "policyHash")
          });
        }
      }
    }
  }
}

function validateAdvisoryObject(value, field = null, context = undefined) {
  assertExactKeys(
    value,
    [
      "kind",
      "schemaVersion",
      "role",
      "candidate",
      "dispatchable",
      "reviewerAcceptance",
      "health",
      "diagnostics"
    ],
    field
  );
  if (value.kind !== "advisory") {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid document kind`, {
      field: joinField(field, "kind")
    });
  }
  assertSchemaVersion(value.schemaVersion, joinField(field, "schemaVersion"));
  assertRole(value.role, joinField(field, "role"));

  const candField = joinField(field, "candidate");
  if (value.candidate !== null) {
    assertExactKeys(value.candidate, ["tier", "agentRef", "modelRef", "poolRef"], candField);
    assertIntegerInRange(
      value.candidate.tier,
      0,
      Number.MAX_SAFE_INTEGER,
      joinField(candField, "tier")
    );
    assertNonEmptyNfcString(value.candidate.agentRef, joinField(candField, "agentRef"));
    assertNonEmptyNfcString(value.candidate.modelRef, joinField(candField, "modelRef"));
    assertNullableNfcString(value.candidate.poolRef, joinField(candField, "poolRef"));
  }

  if (value.dispatchable !== false) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Advisory dispatchable must be false`, {
      field: joinField(field, "dispatchable")
    });
  }

  if (value.reviewerAcceptance !== "unavailable") {
    throw new ContractError(
      ERROR_CODES.INVALID_SCHEMA,
      `Advisory reviewerAcceptance must be unavailable`,
      { field: joinField(field, "reviewerAcceptance") }
    );
  }

  if (typeof value.health !== "string" || !HEALTH_STATUS_SET.has(value.health)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid advisory health status`, {
      field: joinField(field, "health")
    });
  }

  const diagField = joinField(field, "diagnostics");
  assertArray(value.diagnostics, diagField);
  for (let i = 0; i < value.diagnostics.length; i++) {
    validateDiagnosticObject(value.diagnostics[i], `${diagField}[${i}]`);
  }

  const invIndex = extractInventoryIndex(context);
  if (invIndex && value.candidate !== null) {
    if (!invIndex.agentIds.has(value.candidate.agentRef)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling advisory agentRef`, {
        field: joinField(candField, "agentRef")
      });
    }
    if (!invIndex.modelIds.has(value.candidate.modelRef)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling advisory modelRef`, {
        field: joinField(candField, "modelRef")
      });
    }
    if (value.candidate.poolRef !== null && !invIndex.poolIds.has(value.candidate.poolRef)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Dangling advisory poolRef`, {
        field: joinField(candField, "poolRef")
      });
    }
  }
}

function validateAttemptObject(value, field = null) {
  assertExactKeys(value, ["role", "tier", "outcome"], field);
  assertRole(value.role, joinField(field, "role"));
  assertIntegerInRange(value.tier, 0, Number.MAX_SAFE_INTEGER, joinField(field, "tier"));
  if (typeof value.outcome !== "string" || !ATTEMPT_OUTCOME_SET.has(value.outcome)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid attempt outcome`, {
      field: joinField(field, "outcome")
    });
  }
}

function validateResultObject(value, field = null, context = undefined) {
  assertExactKeys(
    value,
    ["kind", "schemaVersion", "ok", "data", "attempts", "diagnostics"],
    field
  );
  if (value.kind !== "result") {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid document kind`, {
      field: joinField(field, "kind")
    });
  }
  assertSchemaVersion(value.schemaVersion, joinField(field, "schemaVersion"));
  assertBoolean(value.ok, joinField(field, "ok"));

  const dataField = joinField(field, "data");
  if (value.data !== null) {
    assertPlainObject(value.data, dataField);
    if (value.data.kind === "inventory") {
      validateInventoryOrManifest("inventory", value.data, dataField);
    } else if (value.data.kind === "plan") {
      validatePlanObject(value.data, dataField, context);
    } else if (value.data.kind === "advisory") {
      validateAdvisoryObject(value.data, dataField, context);
    } else {
      throw new ContractError(
        ERROR_CODES.INVALID_SCHEMA,
        `Result data must be null, inventory, plan, or advisory`,
        { field: joinField(dataField, "kind") }
      );
    }
  }

  const attemptsField = joinField(field, "attempts");
  assertArray(value.attempts, attemptsField);
  for (let i = 0; i < value.attempts.length; i++) {
    validateAttemptObject(value.attempts[i], `${attemptsField}[${i}]`);
  }

  const diagField = joinField(field, "diagnostics");
  assertArray(value.diagnostics, diagField);
  for (let i = 0; i < value.diagnostics.length; i++) {
    validateDiagnosticObject(value.diagnostics[i], `${diagField}[${i}]`);
  }
}

function validateProbeConfigObject(value, field = null) {
  assertExactKeys(
    value,
    ["kind", "schemaVersion", "targets", "timeoutMs", "maxAttempts", "maxOutputTokens"],
    field
  );
  if (value.kind !== "probe-config") {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid document kind`, {
      field: joinField(field, "kind")
    });
  }
  assertSchemaVersion(value.schemaVersion, joinField(field, "schemaVersion"));

  const targetsField = joinField(field, "targets");
  assertArray(value.targets, targetsField);
  const seenProviders = new Set();
  for (let i = 0; i < value.targets.length; i++) {
    const tf = `${targetsField}[${i}]`;
    const t = value.targets[i];
    assertExactKeys(t, ["providerId", "baseUrl", "credentialEnv"], tf);
    assertNonEmptyNfcString(t.providerId, joinField(tf, "providerId"));
    if (seenProviders.has(t.providerId)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Duplicate probe target providerId`, {
        field: joinField(tf, "providerId"),
        subjectRef: t.providerId
      });
    }
    seenProviders.add(t.providerId);

    const urlField = joinField(tf, "baseUrl");
    assertNonEmptyNfcString(t.baseUrl, urlField);
    if (t.baseUrl.includes("?") || t.baseUrl.includes("#")) {
      throw new ContractError(
        ERROR_CODES.INVALID_SCHEMA,
        `Probe target baseUrl must not include query string or fragment`,
        { field: urlField }
      );
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(t.baseUrl);
    } catch {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid probe target baseUrl`, {
        field: urlField
      });
    }
    if (parsedUrl.username !== "" || parsedUrl.password !== "") {
      throw new ContractError(
        ERROR_CODES.INVALID_SCHEMA,
        `Probe target baseUrl must not contain userinfo`,
        { field: urlField }
      );
    }
    if (parsedUrl.protocol === "https:") {
      // allowed
    } else if (parsedUrl.protocol === "http:" && LOOPBACK_HOSTS.has(parsedUrl.hostname)) {
      // loopback HTTP allowed for controlled tests
    } else {
      throw new ContractError(
        ERROR_CODES.INVALID_SCHEMA,
        `Probe target baseUrl must use HTTPS or loopback HTTP`,
        { field: urlField }
      );
    }

    const credField = joinField(tf, "credentialEnv");
    if (t.credentialEnv !== null) {
      assertNonEmptyNfcString(t.credentialEnv, credField);
      if (!ENV_VAR_NAME_RE.test(t.credentialEnv)) {
        throw new ContractError(
          ERROR_CODES.INVALID_SCHEMA,
          `Invalid credentialEnv variable name`,
          { field: credField }
        );
      }
    }
  }

  assertIntegerInRange(value.timeoutMs, 1, 20000, joinField(field, "timeoutMs"));
  assertIntegerInRange(value.maxAttempts, 1, 32, joinField(field, "maxAttempts"));
  assertIntegerInRange(value.maxOutputTokens, 1, 128, joinField(field, "maxOutputTokens"));
}

export function validate(kind, value, context = undefined) {
  if (typeof kind !== "string" || !SCHEMA_KINDS.includes(kind)) {
    throw new ContractError(ERROR_CODES.INVALID_ARGUMENT, `Unknown schema kind`);
  }
  switch (kind) {
    case "manifest":
      validateInventoryOrManifest("manifest", value, null);
      break;
    case "inventory":
      validateInventoryOrManifest("inventory", value, null);
      break;
    case "model":
      validateModelObject(value, null);
      break;
    case "agent":
      validateAgentObject(value, null);
      break;
    case "pool":
      validatePoolObject(value, null);
      break;
    case "evidence":
      validateEvidenceObject(value, null);
      break;
    case "policy":
      validatePolicyObject(value, null, context);
      break;
    case "plan":
      validatePlanObject(value, null, context);
      break;
    case "advisory":
      validateAdvisoryObject(value, null, context);
      break;
    case "diagnostic":
      validateDiagnosticObject(value, null);
      break;
    case "result":
      validateResultObject(value, null, context);
      break;
    case "attempt":
      validateAttemptObject(value, null);
      break;
    case "probe-config":
      validateProbeConfigObject(value, null);
      break;
    default:
      throw new ContractError(ERROR_CODES.INVALID_ARGUMENT, `Unknown schema kind`);
  }
  return value;
}

const MAX_JSON_DEPTH = 256;

export function parseDocument(text, expectedKind = undefined) {
  if (typeof text !== "string") {
    throw new ContractError(ERROR_CODES.INVALID_ARGUMENT, `Expected JSON string input`);
  }

  let pos = 0;
  const len = text.length;

  function skipWs() {
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        pos++;
      } else {
        break;
      }
    }
  }

  function syntaxError(msg) {
    return new ContractError(ERROR_CODES.INVALID_SCHEMA, msg);
  }

  function parseString() {
    if (text.charCodeAt(pos) !== 0x22) {
      throw syntaxError("Expected string");
    }
    pos++;
    let out = "";
    let chunkStart = pos;
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 0x22) {
        out += text.slice(chunkStart, pos);
        pos++;
        return out;
      }
      if (ch < 0x20) {
        throw syntaxError("Unescaped control character in JSON string");
      }
      if (ch === 0x5c) {
        out += text.slice(chunkStart, pos);
        pos++;
        if (pos >= len) throw syntaxError("Unterminated escape sequence");
        const esc = text.charCodeAt(pos);
        pos++;
        switch (esc) {
          case 0x22:
            out += '"';
            break;
          case 0x5c:
            out += "\\";
            break;
          case 0x2f:
            out += "/";
            break;
          case 0x62:
            out += "\b";
            break;
          case 0x66:
            out += "\f";
            break;
          case 0x6e:
            out += "\n";
            break;
          case 0x72:
            out += "\r";
            break;
          case 0x74:
            out += "\t";
            break;
          case 0x75: {
            if (pos + 4 > len) throw syntaxError("Incomplete unicode escape");
            const hex = text.slice(pos, pos + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
              throw syntaxError("Invalid unicode escape");
            }
            out += String.fromCharCode(parseInt(hex, 16));
            pos += 4;
            break;
          }
          default:
            throw syntaxError("Invalid JSON escape sequence");
        }
        chunkStart = pos;
      } else {
        pos++;
      }
    }
    throw syntaxError("Unterminated JSON string");
  }

  function parseNumber() {
    const start = pos;
    if (text.charCodeAt(pos) === 0x2d) pos++;
    if (pos >= len) throw syntaxError("Invalid JSON number");
    const first = text.charCodeAt(pos);
    if (first === 0x30) {
      pos++;
      if (pos < len && text.charCodeAt(pos) >= 0x30 && text.charCodeAt(pos) <= 0x39) {
        throw syntaxError("Leading zero in JSON number");
      }
    } else if (first >= 0x31 && first <= 0x39) {
      while (pos < len && text.charCodeAt(pos) >= 0x30 && text.charCodeAt(pos) <= 0x39) {
        pos++;
      }
    } else {
      throw syntaxError("Invalid JSON number");
    }

    if (pos < len && text.charCodeAt(pos) === 0x2e) {
      pos++;
      if (pos >= len || text.charCodeAt(pos) < 0x30 || text.charCodeAt(pos) > 0x39) {
        throw syntaxError("Invalid fraction in JSON number");
      }
      while (pos < len && text.charCodeAt(pos) >= 0x30 && text.charCodeAt(pos) <= 0x39) {
        pos++;
      }
    }

    if (pos < len && (text.charCodeAt(pos) === 0x65 || text.charCodeAt(pos) === 0x45)) {
      pos++;
      if (pos < len && (text.charCodeAt(pos) === 0x2b || text.charCodeAt(pos) === 0x2d)) {
        pos++;
      }
      if (pos >= len || text.charCodeAt(pos) < 0x30 || text.charCodeAt(pos) > 0x39) {
        throw syntaxError("Invalid exponent in JSON number");
      }
      while (pos < len && text.charCodeAt(pos) >= 0x30 && text.charCodeAt(pos) <= 0x39) {
        pos++;
      }
    }

    const num = Number(text.slice(start, pos));
    if (!Number.isFinite(num)) {
      throw syntaxError("Non-finite JSON number");
    }
    return Object.is(num, -0) ? 0 : num;
  }

  function parseValue(depth) {
    if (depth > MAX_JSON_DEPTH) {
      throw syntaxError("JSON nesting depth exceeded");
    }
    skipWs();
    if (pos >= len) throw syntaxError("Unexpected end of JSON input");
    const ch = text.charCodeAt(pos);
    if (ch === 0x7b) return parseObject(depth + 1);
    if (ch === 0x5b) return parseArray(depth + 1);
    if (ch === 0x22) return parseString();
    if (ch === 0x74) {
      if (text.startsWith("true", pos)) {
        pos += 4;
        return true;
      }
      throw syntaxError("Invalid JSON literal");
    }
    if (ch === 0x66) {
      if (text.startsWith("false", pos)) {
        pos += 5;
        return false;
      }
      throw syntaxError("Invalid JSON literal");
    }
    if (ch === 0x6e) {
      if (text.startsWith("null", pos)) {
        pos += 4;
        return null;
      }
      throw syntaxError("Invalid JSON literal");
    }
    if (ch === 0x2d || (ch >= 0x30 && ch <= 0x39)) {
      return parseNumber();
    }
    throw syntaxError("Unexpected token in JSON");
  }

  function parseArray(depth) {
    pos++; // '['
    skipWs();
    const arr = [];
    if (pos < len && text.charCodeAt(pos) === 0x5d) {
      pos++;
      return arr;
    }
    while (true) {
      arr.push(parseValue(depth));
      skipWs();
      if (pos >= len) throw syntaxError("Unterminated JSON array");
      const ch = text.charCodeAt(pos);
      if (ch === 0x5d) {
        pos++;
        return arr;
      }
      if (ch !== 0x2c) {
        throw syntaxError("Expected ',' or ']' in JSON array");
      }
      pos++;
    }
  }

  function parseObject(depth) {
    pos++; // '{'
    skipWs();
    const obj = {};
    if (pos < len && text.charCodeAt(pos) === 0x7d) {
      pos++;
      return obj;
    }
    const seenKeys = new Set();
    while (true) {
      skipWs();
      if (pos >= len || text.charCodeAt(pos) !== 0x22) {
        throw syntaxError("Expected JSON object key string");
      }
      const key = parseString();
      if (seenKeys.has(key)) {
        throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Duplicate JSON key rejected`);
      }
      seenKeys.add(key);

      skipWs();
      if (pos >= len || text.charCodeAt(pos) !== 0x3a) {
        throw syntaxError("Expected ':' after JSON object key");
      }
      pos++;
      const val = parseValue(depth);
      Object.defineProperty(obj, key, {
        value: val,
        writable: true,
        enumerable: true,
        configurable: true
      });

      skipWs();
      if (pos >= len) throw syntaxError("Unterminated JSON object");
      const ch = text.charCodeAt(pos);
      if (ch === 0x7d) {
        pos++;
        return obj;
      }
      if (ch !== 0x2c) {
        throw syntaxError("Expected ',' or '}' in JSON object");
      }
      pos++;
    }
  }

  const root = parseValue(0);
  skipWs();
  if (pos !== len) {
    throw syntaxError("Unexpected trailing characters after JSON document");
  }
  if (!isPlainObject(root)) {
    throw syntaxError("JSON document root must be an object");
  }

  if (expectedKind !== undefined) {
    validate(expectedKind, root);
  }
  return root;
}

function compareUtf8Bytes(a, b) {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

const STRING_SET_KEYS = new Set(["evidenceRefs", "roles", "tools", "modelRefs"]);
const ID_COLLECTION_KEYS = new Set(["sources", "models", "agents", "pools", "evidence"]);
const CANONICAL_SORTED_OBJECT_ARRAY_KEYS = new Set([
  "grants",
  "bindings",
  "roleOverrides",
  "poolExceptions",
  "excluded",
  "diagnostics",
  "targets"
]);

function normalizeStringForCanonical(str, field) {
  if (!isWellFormedUnicode(str)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Lone surrogate in string`, { field });
  }
  return str.normalize("NFC");
}

function serializeCanonical(value, currentKey = null, parentKey = null, field = null) {
  if (value === null) {
    return "null";
  }
  const t = typeof value;
  if (t === "boolean") {
    return value ? "true" : "false";
  }
  if (t === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new ContractError(
        ERROR_CODES.INVALID_SCHEMA,
        `Canonical serialization only allows finite integers`,
        { field }
      );
    }
    return String(Object.is(value, -0) ? 0 : value);
  }
  if (t === "string") {
    return JSON.stringify(normalizeStringForCanonical(value, field));
  }
  if (Array.isArray(value)) {
    const isPreservedOrder =
      parentKey === "tiers" || currentKey === "attempts";

    if (!isPreservedOrder && currentKey && STRING_SET_KEYS.has(currentKey)) {
      const normalized = [];
      const seen = new Set();
      for (let i = 0; i < value.length; i++) {
        const el = value[i];
        if (typeof el !== "string") {
          throw new ContractError(
            ERROR_CODES.INVALID_SCHEMA,
            `Expected string in set field`,
            { field: `${field || currentKey}[${i}]` }
          );
        }
        const nfc = normalizeStringForCanonical(el, `${field || currentKey}[${i}]`);
        if (!seen.has(nfc)) {
          seen.add(nfc);
          normalized.push(nfc);
        }
      }
      normalized.sort(compareUtf8Bytes);
      return `[${normalized.map((s) => JSON.stringify(s)).join(",")}]`;
    }

    if (!isPreservedOrder && currentKey && ID_COLLECTION_KEYS.has(currentKey)) {
      const entries = value.map((item, i) => {
        const itemField = `${field || currentKey}[${i}]`;
        const serialized = serializeCanonical(item, null, currentKey, itemField);
        const id =
          isPlainObject(item) && typeof item.id === "string"
            ? normalizeStringForCanonical(item.id, `${itemField}.id`)
            : null;
        return { id, serialized };
      });
      entries.sort((a, b) => {
        if (a.id !== null && b.id !== null) {
          const cmp = compareUtf8Bytes(a.id, b.id);
          if (cmp !== 0) return cmp;
        }
        return compareUtf8Bytes(a.serialized, b.serialized);
      });
      return `[${entries.map((e) => e.serialized).join(",")}]`;
    }

    if (!isPreservedOrder && currentKey && CANONICAL_SORTED_OBJECT_ARRAY_KEYS.has(currentKey)) {
      const serializedItems = value.map((item, i) =>
        serializeCanonical(item, null, currentKey, `${field || currentKey}[${i}]`)
      );
      serializedItems.sort(compareUtf8Bytes);
      return `[${serializedItems.join(",")}]`;
    }

    const parts = value.map((item, i) =>
      serializeCanonical(item, null, currentKey, `${field || currentKey || "root"}[${i}]`)
    );
    return `[${parts.join(",")}]`;
  }
  if (isPlainObject(value)) {
    const rawKeys = Object.keys(value);
    const nfcMap = new Map();
    for (const rawKey of rawKeys) {
      const nfcKey = normalizeStringForCanonical(rawKey, joinField(field, rawKey));
      if (nfcMap.has(nfcKey)) {
        throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Duplicate NFC key in object`, {
          field: joinField(field, nfcKey)
        });
      }
      nfcMap.set(nfcKey, value[rawKey]);
    }
    const sortedKeys = Array.from(nfcMap.keys()).sort(compareUtf8Bytes);
    const props = [];
    for (const key of sortedKeys) {
      const serializedVal = serializeCanonical(
        nfcMap.get(key),
        key,
        currentKey,
        joinField(field, key)
      );
      props.push(`${JSON.stringify(key)}:${serializedVal}`);
    }
    return `{${props.join(",")}}`;
  }

  throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Unsupported value type in canonicalBytes`, {
    field
  });
}

export function canonicalJson(value) {
  return serializeCanonical(value, null, null, null);
}

export function canonicalBytes(value) {
  return Buffer.from(canonicalJson(value), "utf8");
}

export function sha256Hex(value) {
  const bytes =
    value instanceof Uint8Array || Buffer.isBuffer(value) ? value : canonicalBytes(value);
  return crypto.createHash("sha256").update(bytes).digest("hex");
}
