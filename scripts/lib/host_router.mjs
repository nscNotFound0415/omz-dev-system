import {
  ContractError,
  ERROR_CODES,
  VALID_ROLES,
  sha256Hex,
  validate
} from "./routing_contract.mjs";
import {
  collectExcludedFamilies,
  evaluateReviewerGuard,
  isKnownIdentityValue,
  verifyExecutions
} from "./reviewer_guard.mjs";

export const HOST_REASON_CODES = Object.freeze([
  ERROR_CODES.HOST_CONTROL_UNAVAILABLE,
  ERROR_CODES.HOST_EVIDENCE_INCOMPLETE,
  ERROR_CODES.HOST_IDENTITY_UNKNOWN,
  ERROR_CODES.HOST_PERMISSION_DENIED,
  ERROR_CODES.HOST_SCOPE_UNAPPROVED,
  ERROR_CODES.HOST_PLAN_MISMATCH,
  ERROR_CODES.HOST_REVIEWER_UNAVAILABLE,
  ERROR_CODES.HOST_PROBE_FAILED,
  ERROR_CODES.HOST_REVISION_CHANGED,
  ERROR_CODES.CHAIN_EXHAUSTED,
  ERROR_CODES.PROBE_BUDGET_EXHAUSTED
]);

const HOST_REASON_SET = new Set(HOST_REASON_CODES);
const VALID_ROLE_SET = new Set(VALID_ROLES);
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidNonEmptyNfcString(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  if (typeof value.isWellFormed === "function" && !value.isWellFormed()) return false;
  return value === value.normalize("NFC");
}

function makeOutcome(status, role, { invocationId = null, tier = null, reason = null } = {}) {
  return {
    schemaVersion: 1,
    status,
    invocationId,
    role,
    tier,
    reason
  };
}

function blocked(role, reason, tier = null) {
  const safeReason = HOST_REASON_SET.has(reason)
    ? reason
    : ERROR_CODES.HOST_CONTROL_UNAVAILABLE;
  return makeOutcome("blocked", role, { invocationId: null, tier, reason: safeReason });
}

function exhausted(role, reason = ERROR_CODES.CHAIN_EXHAUSTED) {
  return makeOutcome("exhausted", role, { invocationId: null, tier: null, reason });
}

function normalizeScopePath(rawPath) {
  if (typeof rawPath !== "string" || rawPath.length === 0 || rawPath.includes("\0")) {
    return null;
  }
  const slashNorm = rawPath.replace(/\\/g, "/");
  const isAbs = slashNorm.startsWith("/");
  const driveMatch = /^[A-Za-z]:\//.exec(slashNorm);
  const rawParts = slashNorm.split("/");
  const cleanParts = [];
  for (let i = 0; i < rawParts.length; i++) {
    const part = rawParts[i];
    if (part === "" || part === ".") continue;
    if (part === "..") return null;
    cleanParts.push(part);
  }
  if (driveMatch) {
    const drive = cleanParts[0].toLowerCase();
    const rest = cleanParts.slice(1).join("/");
    return rest ? `${drive}/${rest}` : `${drive}/`;
  }
  if (isAbs) {
    return `/${cleanParts.join("/")}`;
  }
  return cleanParts.length === 0 ? "." : cleanParts.join("/");
}

function isPathCovered(requestedNorm, permittedRaw) {
  const permittedNorm = normalizeScopePath(permittedRaw);
  if (permittedNorm === null || requestedNorm === null) return false;
  if (permittedNorm === ".") {
    return !requestedNorm.startsWith("/") && !/^[a-z]:\//.test(requestedNorm);
  }
  if (requestedNorm === permittedNorm) return true;
  const prefix = permittedNorm.endsWith("/") ? permittedNorm : `${permittedNorm}/`;
  return requestedNorm.startsWith(prefix);
}

function checkAllowedPaths(requestedPaths, allowLists, denyList = null) {
  if (!Array.isArray(requestedPaths)) return false;
  const normalizedRequested = [];
  for (const p of requestedPaths) {
    const norm = normalizeScopePath(p);
    if (norm === null) return false;
    normalizedRequested.push(norm);
  }

  if (Array.isArray(denyList)) {
    for (const reqNorm of normalizedRequested) {
      for (const denied of denyList) {
        if (isPathCovered(reqNorm, denied)) return false;
      }
    }
  }

  for (const allowList of allowLists) {
    if (!Array.isArray(allowList)) continue;
    for (const reqNorm of normalizedRequested) {
      const covered = allowList.some((perm) => isPathCovered(reqNorm, perm));
      if (!covered) return false;
    }
  }
  return true;
}

function checkSpecApprovalTaskBinding(authority, specApproval, taskId) {
  if (!isPlainObject(authority) || authority.specApprovals === undefined) {
    return true;
  }
  const approvals = authority.specApprovals;
  if (Array.isArray(approvals)) {
    return approvals.some(
      (entry) =>
        isPlainObject(entry) &&
        entry.id === specApproval &&
        entry.taskId === taskId
    );
  }
  if (isPlainObject(approvals)) {
    return approvals[specApproval] === taskId;
  }
  return false;
}

function findNextEligibleTier(tiers, startFrom, skippedPools, excludedFamilies = null, modelsById = null) {
  for (let j = startFrom; j < tiers.length; j++) {
    const p = tiers[j].poolRef;
    if (p !== null && skippedPools.has(p)) {
      continue;
    }
    if (excludedFamilies && modelsById) {
      const m = modelsById.get(tiers[j].modelRef);
      if (m && isKnownIdentityValue(m.family) && excludedFamilies.has(m.family.normalize("NFC"))) {
        continue;
      }
    }
    return j;
  }
  return -1;
}

function replayFrozenAttempts(plan, attempts, actualFamilies = null, modelsById = null) {
  if (!Array.isArray(attempts)) {
    return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH, roleStates: null };
  }
  for (const att of attempts) {
    try {
      validate("attempt", att);
    } catch {
      return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH, roleStates: null };
    }
  }

  const roleStates = {};
  for (const r of VALID_ROLES) {
    const tiers = plan.tiers[r];
    const skippedPools = new Set();
    const roleExcludedFamilies = r === "reviewer" ? actualFamilies : null;
    const roleModelsById = r === "reviewer" ? modelsById : null;
    let expectedTier = findNextEligibleTier(
      tiers,
      0,
      skippedPools,
      roleExcludedFamilies,
      roleModelsById
    );
    let isExhausted = expectedTier === -1;
    const roleAttempts = attempts.filter((a) => a.role === r);

    for (const att of roleAttempts) {
      if (isExhausted) {
        return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH, roleStates: null };
      }
      if (att.tier !== expectedTier || att.tier < 0 || att.tier >= tiers.length) {
        return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH, roleStates: null };
      }

      const tierEntry = tiers[att.tier];
      if (att.outcome === "success") {
        expectedTier = att.tier;
      } else {
        if (att.outcome === "pool-failed" || att.outcome === "auth-failed") {
          if (tierEntry.poolRef !== null) {
            skippedPools.add(tierEntry.poolRef);
          }
        }
        const nextTier = findNextEligibleTier(
          tiers,
          att.tier + 1,
          skippedPools,
          roleExcludedFamilies,
          roleModelsById
        );
        if (nextTier === -1) {
          isExhausted = true;
          expectedTier = tiers.length;
        } else {
          expectedTier = nextTier;
        }
      }
    }

    roleStates[r] = {
      expectedTier,
      skippedPools,
      exhausted: isExhausted,
      attemptCount: roleAttempts.length
    };
  }

  return { ok: true, reason: null, roleStates };
}

function validateSnapshotAndHashes(snapshot) {
  if (!isPlainObject(snapshot) || snapshot.schemaVersion !== 1) {
    return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH };
  }
  if (!isValidNonEmptyNfcString(snapshot.runId)) {
    return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH };
  }
  if (typeof snapshot.revision !== "number" || !Number.isInteger(snapshot.revision) || snapshot.revision < 0) {
    return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH };
  }
  if (!isPlainObject(snapshot.frozenHashes)) {
    return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH };
  }
  if (
    typeof snapshot.frozenHashes.inventory !== "string" ||
    !SHA256_HEX_RE.test(snapshot.frozenHashes.inventory) ||
    typeof snapshot.frozenHashes.policy !== "string" ||
    !SHA256_HEX_RE.test(snapshot.frozenHashes.policy) ||
    typeof snapshot.frozenHashes.plan !== "string" ||
    !SHA256_HEX_RE.test(snapshot.frozenHashes.plan)
  ) {
    return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH };
  }

  try {
    validate("inventory", snapshot.approvedInventory);
    validate("policy", snapshot.approvedPolicy, { inventory: snapshot.approvedInventory });
    validate("plan", snapshot.approvedPlan, {
      inventory: snapshot.approvedInventory,
      policy: snapshot.approvedPolicy,
      verifyHashes: true
    });
  } catch {
    return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH };
  }

  if (
    sha256Hex(snapshot.approvedInventory) !== snapshot.frozenHashes.inventory ||
    sha256Hex(snapshot.approvedPolicy) !== snapshot.frozenHashes.policy ||
    sha256Hex(snapshot.approvedPlan) !== snapshot.frozenHashes.plan
  ) {
    return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH };
  }

  if (
    !isValidNonEmptyNfcString(snapshot.chainId) ||
    snapshot.chainId !== snapshot.approvedPlan.chainId ||
    snapshot.approvedPlan.staticEligible !== true
  ) {
    return { ok: false, reason: ERROR_CODES.HOST_PLAN_MISMATCH };
  }

  return { ok: true, reason: null };
}

function buildInventoryIndexes(inventory) {
  const modelsById = new Map();
  const modelsByPair = new Map();
  const agentsById = new Map();
  for (const m of inventory.models) {
    modelsById.set(m.id, m);
    modelsByPair.set(`${m.providerId}\u0000${m.modelId}`, m);
  }
  for (const a of inventory.agents) {
    agentsById.set(a.id, a);
  }
  return { modelsById, modelsByPair, agentsById };
}

function isPoolSharedWithOtherRole(poolRef, role, approvedPlan, executions, modelsById) {
  if (poolRef === null) return false;
  for (const otherRole of VALID_ROLES) {
    if (otherRole === role) continue;
    const tiers = approvedPlan.tiers[otherRole];
    if (Array.isArray(tiers) && tiers.length > 0 && tiers[0].poolRef === poolRef) {
      return true;
    }
  }
  if (Array.isArray(executions)) {
    for (const ex of executions) {
      if (!isPlainObject(ex)) continue;
      let exPool = ex.poolId ?? null;
      if (exPool === null && ex.providerId && ex.modelId) {
        for (const m of modelsById.values()) {
          if (m.providerId === ex.providerId && m.modelId === ex.modelId) {
            exPool = m.poolRef;
            break;
          }
        }
      }
      if (exPool === poolRef && ex.roleLabel !== role) {
        return true;
      }
    }
  }
  return false;
}

function evaluateAuthorityGrants(authority, candidate, role, taskId, approvedPlan, executions, modelsById) {
  if (authority.networkAllowed !== true) {
    return { ok: false, reason: ERROR_CODES.HOST_PERMISSION_DENIED, matchingAllowGrants: [] };
  }
  if (!Array.isArray(authority.grants) || candidate.poolRef === null) {
    return { ok: false, reason: ERROR_CODES.HOST_PERMISSION_DENIED, matchingAllowGrants: [] };
  }

  const matchingAllows = [];
  for (const grant of authority.grants) {
    if (!isPlainObject(grant)) continue;
    if (grant.poolRef !== candidate.poolRef) continue;
    const modelMatch =
      grant.modelRef === candidate.modelRef ||
      (Array.isArray(grant.modelRefs) && grant.modelRefs.includes(candidate.modelRef));
    if (!modelMatch) continue;
    if (!Array.isArray(grant.roles) || !grant.roles.includes(role)) continue;
    if (grant.scopeTaskId !== taskId) continue;

    if (grant.effect === "deny") {
      return { ok: false, reason: ERROR_CODES.HOST_PERMISSION_DENIED, matchingAllowGrants: [] };
    }
    if (grant.effect === "allow") {
      matchingAllows.push(grant);
    }
  }

  if (matchingAllows.length === 0) {
    return { ok: false, reason: ERROR_CODES.HOST_PERMISSION_DENIED, matchingAllowGrants: [] };
  }

  if (isPoolSharedWithOtherRole(candidate.poolRef, role, approvedPlan, executions, modelsById)) {
    const exceptions = Array.isArray(authority.poolExceptions) ? authority.poolExceptions : [];
    const hasException = exceptions.some(
      (ex) =>
        isPlainObject(ex) &&
        ex.poolRef === candidate.poolRef &&
        Array.isArray(ex.roles) &&
        ex.roles.includes(role) &&
        Array.isArray(ex.modelRefs) &&
        ex.modelRefs.includes(candidate.modelRef)
    );
    if (!hasException) {
      return { ok: false, reason: ERROR_CODES.HOST_PERMISSION_DENIED, matchingAllowGrants: [] };
    }
  }

  return { ok: true, reason: null, matchingAllowGrants: matchingAllows };
}

function findRegistration(registrations, candidate) {
  if (!Array.isArray(registrations)) return null;
  for (const reg of registrations) {
    if (!isPlainObject(reg)) continue;
    if (
      reg.agentRef === candidate.agentRef &&
      reg.providerId === candidate.providerId &&
      reg.modelId === candidate.modelId
    ) {
      return reg;
    }
  }
  return null;
}

function checkRoleSandbox(role, registration) {
  if (!registration || registration.registered !== true) {
    return false;
  }
  switch (role) {
    case "planner":
      return (
        registration.sandbox === "planner-scoped" &&
        (registration.effectivePermissions === "artifact-write" ||
          registration.effectivePermissions === "workspace-write")
      );
    case "executor":
    case "deep":
      return (
        registration.sandbox === "workspace-scoped" &&
        registration.effectivePermissions === "workspace-write"
      );
    case "reviewer":
      return (
        registration.sandbox === "read-only" &&
        registration.effectivePermissions === "read-only"
      );
    default:
      return false;
  }
}

function hasSurvivingIndependentReviewer(
  approvedPlan,
  reviewerState,
  modelsById,
  actualFamilies,
  candidateFamily
) {
  if (!reviewerState || reviewerState.exhausted) return false;
  const combinedFamilies = new Set(actualFamilies);
  combinedFamilies.add(candidateFamily.normalize("NFC"));

  const revTiers = approvedPlan.tiers.reviewer;
  for (let i = reviewerState.expectedTier; i < revTiers.length; i++) {
    const entry = revTiers[i];
    if (entry.poolRef !== null && reviewerState.skippedPools.has(entry.poolRef)) {
      continue;
    }
    const model = modelsById.get(entry.modelRef);
    if (!model || !isKnownIdentityValue(model.family)) {
      continue;
    }
    if (!combinedFamilies.has(model.family.normalize("NFC"))) {
      return true;
    }
  }
  return false;
}

function mapPortErrorReason(err, fallbackReason) {
  if (err && typeof err.code === "string" && HOST_REASON_SET.has(err.code)) {
    return err.code;
  }
  return fallbackReason;
}

export function createHostRouter(hostPort) {
  if (
    !hostPort ||
    (typeof hostPort !== "object" && typeof hostPort !== "function") ||
    typeof hostPort.readSnapshot !== "function" ||
    typeof hostPort.probe !== "function" ||
    typeof hostPort.spawn !== "function"
  ) {
    throw new ContractError(
      ERROR_CODES.HOST_CONTROL_UNAVAILABLE,
      "hostPort must expose readSnapshot, probe, and spawn functions"
    );
  }

  return {
    async dispatchNext(role) {
      if (typeof role !== "string" || !VALID_ROLE_SET.has(role)) {
        return blocked(null, ERROR_CODES.HOST_SCOPE_UNAPPROVED);
      }

      let snapshot;
      try {
        snapshot = await hostPort.readSnapshot(role);
      } catch (err) {
        return blocked(role, mapPortErrorReason(err, ERROR_CODES.HOST_CONTROL_UNAVAILABLE));
      }

      if (!isPlainObject(snapshot)) {
        return blocked(role, ERROR_CODES.HOST_CONTROL_UNAVAILABLE);
      }

      if (!isPlainObject(snapshot.authority) || snapshot.authority.controlPlaneIsolated !== true) {
        return blocked(role, ERROR_CODES.HOST_CONTROL_UNAVAILABLE);
      }

      const planCheck = validateSnapshotAndHashes(snapshot);
      if (!planCheck.ok) {
        return blocked(role, planCheck.reason);
      }

      const { modelsById, modelsByPair, agentsById } = buildInventoryIndexes(
        snapshot.approvedInventory
      );

      const execCheck = verifyExecutions(
        snapshot.executions,
        snapshot.coverage,
        snapshot.quiescent,
        {
          requireQuiescent: role === "reviewer",
          requireTerminated: role === "reviewer",
          requireParentClosure: role === "reviewer",
          inventoryModelsByPair: modelsByPair
        }
      );
      if (!execCheck.ok) {
        return blocked(role, execCheck.reason);
      }

      const actualFamilies = collectExcludedFamilies(snapshot.executions);

      const replay = replayFrozenAttempts(
        snapshot.approvedPlan,
        snapshot.attempts,
        actualFamilies,
        modelsById
      );
      if (!replay.ok) {
        return blocked(role, replay.reason);
      }

      const roleState = replay.roleStates[role];
      if (roleState.exhausted) {
        if (role === "reviewer" && roleState.attemptCount === 0 && snapshot.approvedPlan.tiers.reviewer.length > 0) {
          return blocked(role, ERROR_CODES.HOST_REVIEWER_UNAVAILABLE);
        }
        return exhausted(role, ERROR_CODES.CHAIN_EXHAUSTED);
      }

      const scope = snapshot.requestedScope;
      if (!isPlainObject(scope) || !isValidNonEmptyNfcString(scope.taskId)) {
        return blocked(role, ERROR_CODES.HOST_SCOPE_UNAPPROVED);
      }

      let selectedTierIndex = null;
      let selectedEntry = null;
      let selectedModel = null;

      if (role === "reviewer") {
        if (
          !SHA256_HEX_RE.test(scope.artifactHash ?? "") ||
          !isValidNonEmptyNfcString(scope.specApproval)
        ) {
          return blocked(role, ERROR_CODES.HOST_SCOPE_UNAPPROVED);
        }

        const revTiers = snapshot.approvedPlan.tiers.reviewer;
        for (let i = roleState.expectedTier; i < revTiers.length; i++) {
          const entry = revTiers[i];
          if (entry.poolRef !== null && roleState.skippedPools.has(entry.poolRef)) {
            continue;
          }
          const model = modelsById.get(entry.modelRef);
          const agent = agentsById.get(entry.agentRef);
          if (!model || !agent || !isKnownIdentityValue(model.family)) {
            return blocked(role, ERROR_CODES.HOST_IDENTITY_UNKNOWN, i);
          }
          if (actualFamilies.has(model.family.normalize("NFC"))) {
            continue;
          }
          selectedTierIndex = i;
          selectedEntry = entry;
          selectedModel = model;
          break;
        }

        if (selectedEntry === null) {
          return blocked(role, ERROR_CODES.HOST_REVIEWER_UNAVAILABLE);
        }
      } else {
        selectedTierIndex = roleState.expectedTier;
        selectedEntry = snapshot.approvedPlan.tiers[role][selectedTierIndex];
        selectedModel = modelsById.get(selectedEntry.modelRef);
        const selectedAgent = agentsById.get(selectedEntry.agentRef);
        if (!selectedModel || !selectedAgent || !isKnownIdentityValue(selectedModel.family)) {
          return blocked(role, ERROR_CODES.HOST_IDENTITY_UNKNOWN, selectedTierIndex);
        }
      }

      const candidate = {
        role,
        tier: selectedTierIndex,
        agentRef: selectedEntry.agentRef,
        modelRef: selectedEntry.modelRef,
        providerId: selectedModel.providerId,
        modelId: selectedModel.modelId,
        poolRef: selectedEntry.poolRef,
        family: selectedModel.family.normalize("NFC")
      };

      if (role === "reviewer") {
        const guard = evaluateReviewerGuard(snapshot, candidate);
        if (!guard.allowed) {
          return blocked(role, guard.reason, candidate.tier);
        }
      } else {
        if (
          !hasSurvivingIndependentReviewer(
            snapshot.approvedPlan,
            replay.roleStates.reviewer,
            modelsById,
            actualFamilies,
            candidate.family
          )
        ) {
          return blocked(role, ERROR_CODES.HOST_REVIEWER_UNAVAILABLE, candidate.tier);
        }
      }

      if (role === "planner") {
        if (scope.artifactHash !== null && !SHA256_HEX_RE.test(scope.artifactHash)) {
          return blocked(role, ERROR_CODES.HOST_SCOPE_UNAPPROVED, candidate.tier);
        }
        if (scope.specApproval !== null && !isValidNonEmptyNfcString(scope.specApproval)) {
          return blocked(role, ERROR_CODES.HOST_SCOPE_UNAPPROVED, candidate.tier);
        }
      } else if (role === "executor" || role === "deep") {
        if (!isValidNonEmptyNfcString(scope.specApproval)) {
          return blocked(role, ERROR_CODES.HOST_SCOPE_UNAPPROVED, candidate.tier);
        }
        if (!checkSpecApprovalTaskBinding(snapshot.authority, scope.specApproval, scope.taskId)) {
          return blocked(role, ERROR_CODES.HOST_SCOPE_UNAPPROVED, candidate.tier);
        }
        if (!Array.isArray(scope.allowedPaths) || scope.allowedPaths.length === 0) {
          return blocked(role, ERROR_CODES.HOST_SCOPE_UNAPPROVED, candidate.tier);
        }
      }

      if (role === "reviewer" && snapshot.authority.specApprovals !== undefined) {
        if (!checkSpecApprovalTaskBinding(snapshot.authority, scope.specApproval, scope.taskId)) {
          return blocked(role, ERROR_CODES.HOST_SCOPE_UNAPPROVED, candidate.tier);
        }
      }

      const reg = findRegistration(snapshot.registrations, candidate);
      if (!checkRoleSandbox(role, reg)) {
        return blocked(role, ERROR_CODES.HOST_PERMISSION_DENIED, candidate.tier);
      }

      const authCheck = evaluateAuthorityGrants(
        snapshot.authority,
        candidate,
        role,
        scope.taskId,
        snapshot.approvedPlan,
        snapshot.executions,
        modelsById
      );
      if (!authCheck.ok) {
        return blocked(role, authCheck.reason, candidate.tier);
      }

      const allowLists = [];
      if (Array.isArray(snapshot.authority.allowedPaths)) {
        allowLists.push(snapshot.authority.allowedPaths);
      }
      if (Array.isArray(reg.allowedPaths)) {
        allowLists.push(reg.allowedPaths);
      }
      const grantAllowedLists = authCheck.matchingAllowGrants
        .map((g) => g.allowedPaths)
        .filter((a) => Array.isArray(a));
      if (grantAllowedLists.length > 0) {
        const unionGrantPaths = grantAllowedLists.flat();
        allowLists.push(unionGrantPaths);
      }
      if (
        !checkAllowedPaths(
          scope.allowedPaths,
          allowLists,
          Array.isArray(snapshot.authority.deniedPaths) ? snapshot.authority.deniedPaths : null
        )
      ) {
        return blocked(role, ERROR_CODES.HOST_SCOPE_UNAPPROVED, candidate.tier);
      }

      if (
        !isPlainObject(snapshot.probeLimits) ||
        !Number.isInteger(snapshot.probeLimits.timeoutMs) ||
        snapshot.probeLimits.timeoutMs < 1 ||
        !Number.isInteger(snapshot.probeLimits.maxOutputTokens) ||
        snapshot.probeLimits.maxOutputTokens < 1 ||
        !Number.isInteger(snapshot.probeLimits.maxAttempts)
      ) {
        return blocked(role, ERROR_CODES.HOST_PROBE_FAILED, candidate.tier);
      }
      if (snapshot.probeLimits.maxAttempts < 1) {
        return blocked(role, ERROR_CODES.PROBE_BUDGET_EXHAUSTED, candidate.tier);
      }

      let probeResult;
      try {
        probeResult = await hostPort.probe(candidate, snapshot.probeLimits);
      } catch (err) {
        return blocked(
          role,
          mapPortErrorReason(err, ERROR_CODES.HOST_PROBE_FAILED),
          candidate.tier
        );
      }

      if (!isPlainObject(probeResult) || probeResult.health !== "passed") {
        const reason =
          probeResult && typeof probeResult.reason === "string" && HOST_REASON_SET.has(probeResult.reason)
            ? probeResult.reason
            : ERROR_CODES.HOST_PROBE_FAILED;
        return blocked(role, reason, candidate.tier);
      }

      let spawnResult;
      try {
        spawnResult = await hostPort.spawn(candidate, scope, snapshot.revision);
      } catch (err) {
        return blocked(
          role,
          mapPortErrorReason(err, ERROR_CODES.HOST_CONTROL_UNAVAILABLE),
          candidate.tier
        );
      }

      if (
        !isPlainObject(spawnResult) ||
        typeof spawnResult.invocationId !== "string" ||
        spawnResult.invocationId.length === 0
      ) {
        const reason =
          spawnResult && typeof spawnResult.reason === "string" && HOST_REASON_SET.has(spawnResult.reason)
            ? spawnResult.reason
            : ERROR_CODES.HOST_CONTROL_UNAVAILABLE;
        return blocked(role, reason, candidate.tier);
      }

      return makeOutcome("dispatched", role, {
        invocationId: spawnResult.invocationId,
        tier: candidate.tier,
        reason: null
      });
    }
  };
}
