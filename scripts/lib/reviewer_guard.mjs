import { ERROR_CODES } from "./routing_contract.mjs";

export const TERMINAL_ACTUAL_STATUSES = Object.freeze(["succeeded", "failed", "cancelled"]);
export const KNOWN_ACTUAL_STATUSES = Object.freeze([
  "started",
  "succeeded",
  "failed",
  "cancelled",
  "unknown"
]);

const TERMINAL_STATUS_SET = new Set(TERMINAL_ACTUAL_STATUSES);
const KNOWN_STATUS_SET = new Set(KNOWN_ACTUAL_STATUSES);
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isKnownIdentityValue(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.toLowerCase() === "unknown") return false;
  if (typeof value.isWellFormed === "function" && !value.isWellFormed()) return false;
  return true;
}

function isValidNonEmptyNfcString(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  if (typeof value.isWellFormed === "function" && !value.isWellFormed()) return false;
  return value === value.normalize("NFC");
}

function isValidSha256Hex(value) {
  return typeof value === "string" && SHA256_HEX_RE.test(value);
}

export function collectExcludedFamilies(executions) {
  const families = new Set();
  if (!Array.isArray(executions)) return families;
  for (const ex of executions) {
    if (isPlainObject(ex) && isKnownIdentityValue(ex.family)) {
      families.add(ex.family.normalize("NFC"));
    }
  }
  return families;
}

export function verifyExecutions(
  executions,
  coverage,
  quiescent,
  {
    requireQuiescent = false,
    requireTerminated = false,
    requireParentClosure = false,
    inventoryModelsByPair = null
  } = {}
) {
  if (coverage !== "complete") {
    return {
      ok: false,
      reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
      excludedFamilies: []
    };
  }

  if (requireQuiescent && quiescent !== true) {
    return {
      ok: false,
      reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
      excludedFamilies: []
    };
  }

  if (!Array.isArray(executions)) {
    return {
      ok: false,
      reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
      excludedFamilies: []
    };
  }

  const invocationIds = new Set();
  const parentMap = new Map();

  for (const ex of executions) {
    if (!isPlainObject(ex)) {
      return {
        ok: false,
        reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
        excludedFamilies: []
      };
    }

    if (typeof ex.invocationId !== "string" || ex.invocationId.length === 0) {
      return {
        ok: false,
        reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
        excludedFamilies: []
      };
    }
    if (invocationIds.has(ex.invocationId)) {
      return {
        ok: false,
        reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
        excludedFamilies: []
      };
    }
    invocationIds.add(ex.invocationId);
    parentMap.set(ex.invocationId, ex.parentId);

    if (typeof ex.status !== "string" || !KNOWN_STATUS_SET.has(ex.status)) {
      return {
        ok: false,
        reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
        excludedFamilies: []
      };
    }
    if (ex.status === "unknown") {
      return {
        ok: false,
        reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
        excludedFamilies: []
      };
    }
    if (requireTerminated && !TERMINAL_STATUS_SET.has(ex.status)) {
      return {
        ok: false,
        reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
        excludedFamilies: []
      };
    }
  }

  if (requireParentClosure) {
    for (const [invId, parentId] of parentMap.entries()) {
      if (parentId !== null) {
        if (typeof parentId !== "string" || parentId.length === 0 || !invocationIds.has(parentId)) {
          return {
            ok: false,
            reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
            excludedFamilies: []
          };
        }
        const visited = new Set([invId]);
        let cursor = parentId;
        while (cursor !== null) {
          if (visited.has(cursor)) {
            return {
              ok: false,
              reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
              excludedFamilies: []
            };
          }
          visited.add(cursor);
          cursor = parentMap.get(cursor) ?? null;
        }
      }
    }
  }

  const excludedFamilies = new Set();
  for (const ex of executions) {
    if (
      !isKnownIdentityValue(ex.agentId) ||
      !isKnownIdentityValue(ex.providerId) ||
      !isKnownIdentityValue(ex.modelId) ||
      !isKnownIdentityValue(ex.family)
    ) {
      return {
        ok: false,
        reason: ERROR_CODES.HOST_IDENTITY_UNKNOWN,
        excludedFamilies: Array.from(excludedFamilies)
      };
    }

    if (ex.poolId !== null && !isKnownIdentityValue(ex.poolId)) {
      return {
        ok: false,
        reason: ERROR_CODES.HOST_IDENTITY_UNKNOWN,
        excludedFamilies: Array.from(excludedFamilies)
      };
    }

    const familyNfc = ex.family.normalize("NFC");
    if (inventoryModelsByPair) {
      const pairKey = `${ex.providerId}\u0000${ex.modelId}`;
      const knownModel = inventoryModelsByPair.get(pairKey);
      if (knownModel && isKnownIdentityValue(knownModel.family)) {
        if (knownModel.family.normalize("NFC") !== familyNfc) {
          return {
            ok: false,
            reason: ERROR_CODES.HOST_IDENTITY_UNKNOWN,
            excludedFamilies: Array.from(excludedFamilies)
          };
        }
      }
    }

    excludedFamilies.add(familyNfc);
  }

  return {
    ok: true,
    reason: null,
    excludedFamilies: Array.from(excludedFamilies)
  };
}

export function verifyActualClosure(executions, coverage, quiescent) {
  return verifyExecutions(executions, coverage, quiescent, {
    requireQuiescent: true,
    requireTerminated: true,
    requireParentClosure: true
  });
}

function findMatchingRegistration(registrations, candidateModel) {
  const agentRef = candidateModel.agentRef ?? candidateModel.agentId ?? null;
  for (const reg of registrations) {
    if (!isPlainObject(reg)) continue;
    if (
      agentRef !== null &&
      reg.agentRef === agentRef &&
      reg.providerId === candidateModel.providerId &&
      reg.modelId === candidateModel.modelId
    ) {
      return reg;
    }
  }
  return null;
}

export function evaluateReviewerGuard(snapshot, candidateModel) {
  if (!isPlainObject(snapshot)) {
    return {
      ok: false,
      allowed: false,
      reason: ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
      excludedFamilies: []
    };
  }

  let inventoryModelsByPair = null;
  if (isPlainObject(snapshot.approvedInventory) && Array.isArray(snapshot.approvedInventory.models)) {
    inventoryModelsByPair = new Map();
    for (const m of snapshot.approvedInventory.models) {
      if (isPlainObject(m) && typeof m.providerId === "string" && typeof m.modelId === "string") {
        inventoryModelsByPair.set(`${m.providerId}\u0000${m.modelId}`, m);
      }
    }
  }

  const closure = verifyExecutions(snapshot.executions, snapshot.coverage, snapshot.quiescent, {
    requireQuiescent: true,
    requireTerminated: true,
    requireParentClosure: true,
    inventoryModelsByPair
  });

  if (!closure.ok) {
    return {
      ok: false,
      allowed: false,
      reason: closure.reason,
      excludedFamilies: closure.excludedFamilies
    };
  }

  const scope = snapshot.requestedScope;
  if (
    !isPlainObject(scope) ||
    !isValidSha256Hex(scope.artifactHash) ||
    !isValidNonEmptyNfcString(scope.specApproval)
  ) {
    return {
      ok: false,
      allowed: false,
      reason: ERROR_CODES.HOST_SCOPE_UNAPPROVED,
      excludedFamilies: closure.excludedFamilies
    };
  }

  if (!isPlainObject(candidateModel)) {
    return {
      ok: false,
      allowed: false,
      reason: ERROR_CODES.HOST_REVIEWER_UNAVAILABLE,
      excludedFamilies: closure.excludedFamilies
    };
  }

  if (
    !isKnownIdentityValue(candidateModel.providerId) ||
    !isKnownIdentityValue(candidateModel.modelId) ||
    !isKnownIdentityValue(candidateModel.family)
  ) {
    return {
      ok: false,
      allowed: false,
      reason: ERROR_CODES.HOST_IDENTITY_UNKNOWN,
      excludedFamilies: closure.excludedFamilies
    };
  }

  const candidateFamily = candidateModel.family.normalize("NFC");
  const excludedSet = new Set(closure.excludedFamilies);
  if (excludedSet.has(candidateFamily)) {
    return {
      ok: false,
      allowed: false,
      reason: ERROR_CODES.HOST_REVIEWER_UNAVAILABLE,
      excludedFamilies: closure.excludedFamilies
    };
  }

  if (snapshot.registrations !== undefined) {
    if (!Array.isArray(snapshot.registrations)) {
      return {
        ok: false,
        allowed: false,
        reason: ERROR_CODES.HOST_PERMISSION_DENIED,
        excludedFamilies: closure.excludedFamilies
      };
    }
    const reg = findMatchingRegistration(snapshot.registrations, candidateModel);
    if (
      !reg ||
      reg.registered !== true ||
      reg.sandbox !== "read-only" ||
      reg.effectivePermissions !== "read-only"
    ) {
      return {
        ok: false,
        allowed: false,
        reason: ERROR_CODES.HOST_PERMISSION_DENIED,
        excludedFamilies: closure.excludedFamilies
      };
    }
  } else if (
    candidateModel.sandbox !== undefined ||
    candidateModel.effectivePermissions !== undefined ||
    candidateModel.registered !== undefined
  ) {
    if (
      candidateModel.registered !== true ||
      candidateModel.sandbox !== "read-only" ||
      candidateModel.effectivePermissions !== "read-only"
    ) {
      return {
        ok: false,
        allowed: false,
        reason: ERROR_CODES.HOST_PERMISSION_DENIED,
        excludedFamilies: closure.excludedFamilies
      };
    }
  }

  return {
    ok: true,
    allowed: true,
    reason: null,
    excludedFamilies: closure.excludedFamilies
  };
}
