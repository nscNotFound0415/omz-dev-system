import {
  ALGORITHM_VERSION,
  ContractError,
  ERROR_CODES,
  SCHEMA_VERSION,
  VALID_ROLES,
  canonicalBytes,
  canonicalJson,
  createDefaultPolicy,
  sha256Hex,
  validate
} from "./routing_contract.mjs";

const ROLE_KEYS = Object.freeze({
  planner: "planner",
  executor: "executor_pool",
  deep: "deep_pool",
  reviewer: "reviewer"
});

const NON_REVIEWER_ROLES = Object.freeze(["planner", "executor", "deep"]);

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

function assertNfcString(value, field) {
  if (typeof value !== "string" || value.length === 0) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Expected non-empty string`, { field });
  }
  if (!isWellFormedUnicode(value) || value !== value.normalize("NFC")) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Expected well-formed NFC string`, {
      field
    });
  }
}

function assertNoNfcKeyCollisions(obj, field) {
  const seen = new Set();
  for (const key of Object.keys(obj)) {
    if (!isWellFormedUnicode(key)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Lone surrogate in key`, { field });
    }
    const nfc = key.normalize("NFC");
    if (seen.has(nfc)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Duplicate NFC key`, { field });
    }
    seen.add(nfc);
  }
}

function compareUtf8Bytes(a, b) {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

function safeSubjectRef(id) {
  if (typeof id !== "string" || id.length === 0) return null;
  if (!isWellFormedUnicode(id) || id !== id.normalize("NFC")) return null;
  if (
    /[\s\x00-\x1f\x7f]/.test(id) ||
    id.startsWith("/") ||
    /^[A-Za-z]:[\\/]/.test(id) ||
    id.includes("\\") ||
    id.includes("://") ||
    id.includes("@") ||
    /[{}[\]<>?=;"'`]/.test(id) ||
    /^(Error|TypeError|SyntaxError|RangeError|ReferenceError):/i.test(id) ||
    /^(Bearer|Basic|api[_-]?key)/i.test(id)
  ) {
    return null;
  }
  return id;
}

function compareNullableDesc(a, b) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function compareNullableAsc(a, b) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function compareCandidatesForRole(role, a, b) {
  let cmp = 0;
  if (role === "executor") {
    cmp = compareNullableDesc(a.model.capacity, b.model.capacity);
    if (cmp !== 0) return cmp;
    cmp = compareNullableAsc(a.model.cost, b.model.cost);
    if (cmp !== 0) return cmp;
    cmp = compareNullableDesc(a.model.capability, b.model.capability);
    if (cmp !== 0) return cmp;
  } else {
    cmp = compareNullableDesc(a.model.capability, b.model.capability);
    if (cmp !== 0) return cmp;
    cmp = compareNullableAsc(a.model.cost, b.model.cost);
    if (cmp !== 0) return cmp;
    cmp = compareNullableDesc(a.model.capacity, b.model.capacity);
    if (cmp !== 0) return cmp;
  }
  cmp = compareUtf8Bytes(a.model.id, b.model.id);
  if (cmp !== 0) return cmp;
  return compareUtf8Bytes(a.agent.id, b.agent.id);
}

export function evaluatePoolGrant(pool, role, modelRef) {
  if (!pool) return "unknown";
  let hasAllow = false;
  for (const grant of pool.grants) {
    if (grant.roles.length === 0 || grant.modelRefs.length === 0) {
      continue;
    }
    if (grant.roles.includes(role) && grant.modelRefs.includes(modelRef)) {
      if (grant.effect === "deny") {
        return "deny";
      }
      if (grant.effect === "allow") {
        hasAllow = true;
      }
    }
  }
  return hasAllow ? "allow" : "unknown";
}

function hasPoolException(poolExceptions, poolRef, role, modelRef) {
  if (!poolRef) return false;
  for (const ex of poolExceptions) {
    if (
      ex.poolRef === poolRef &&
      ex.roles.length > 0 &&
      ex.modelRefs.length > 0 &&
      ex.roles.includes(role) &&
      ex.modelRefs.includes(modelRef)
    ) {
      return true;
    }
  }
  return false;
}

function resolveLegacyModelsMap(legacy) {
  if (!isPlainObject(legacy)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Legacy chain must be a plain object`, {
      field: "legacy"
    });
  }
  assertNoNfcKeyCollisions(legacy, "legacy");

  if (isPlainObject(legacy.chains)) {
    assertNoNfcKeyCollisions(legacy.chains, "legacy.chains");
    const chainNames = Object.keys(legacy.chains).sort(compareUtf8Bytes);
    if (chainNames.length === 0) {
      return {};
    }
    let chosenName = null;
    if (typeof legacy.activeChain === "string" && legacy.activeChain.length > 0) {
      assertNfcString(legacy.activeChain, "legacy.activeChain");
      if (!Object.hasOwn(legacy.chains, legacy.activeChain)) {
        return {};
      }
      chosenName = legacy.activeChain;
    }
    if (chosenName === null && Object.hasOwn(legacy.chains, "core")) {
      chosenName = "core";
    }
    if (chosenName === null) {
      chosenName = chainNames[0];
    }
    const chainObj = legacy.chains[chosenName];
    if (!isPlainObject(chainObj)) {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid legacy chain object`, {
        field: "legacy.chains"
      });
    }
    assertNoNfcKeyCollisions(chainObj, "legacy.chains");
    if (isPlainObject(chainObj.models)) {
      assertNoNfcKeyCollisions(chainObj.models, "legacy.chains.models");
      return chainObj.models;
    }
    return chainObj;
  }

  if (isPlainObject(legacy.models)) {
    assertNoNfcKeyCollisions(legacy.models, "legacy.models");
    return legacy.models;
  }

  return legacy;
}

function normalizeLegacyEntry(entry, field) {
  if (typeof entry === "string") {
    assertNfcString(entry, field);
    return { modelRef: entry, agentRef: null };
  }
  if (!isPlainObject(entry)) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid legacy tier entry`, { field });
  }
  assertNoNfcKeyCollisions(entry, field);

  let modelRef = null;
  if (entry.modelRef !== undefined && entry.modelRef !== null) {
    assertNfcString(entry.modelRef, `${field}.modelRef`);
    modelRef = entry.modelRef;
  } else if (entry.provider !== undefined && entry.model !== undefined) {
    assertNfcString(entry.provider, `${field}.provider`);
    assertNfcString(entry.model, `${field}.model`);
    modelRef = `${entry.provider}/${entry.model}`;
  } else if (entry.id !== undefined && entry.id !== null) {
    assertNfcString(entry.id, `${field}.id`);
    modelRef = entry.id;
  } else if (entry.model !== undefined && entry.model !== null) {
    assertNfcString(entry.model, `${field}.model`);
    modelRef = entry.model;
  } else {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Legacy tier entry missing modelRef`, {
      field
    });
  }

  let agentRef = null;
  if (entry.agentRef !== undefined && entry.agentRef !== null) {
    assertNfcString(entry.agentRef, `${field}.agentRef`);
    agentRef = entry.agentRef;
  }

  return { modelRef, agentRef };
}

export function extractLegacyRoleTiers(legacy) {
  if (legacy === null || legacy === undefined) {
    return null;
  }
  const modelsMap = resolveLegacyModelsMap(legacy);
  const result = {
    planner: [],
    executor: [],
    deep: [],
    reviewer: []
  };

  for (const role of VALID_ROLES) {
    const configKey = ROLE_KEYS[role];
    let raw = undefined;
    if (Object.hasOwn(modelsMap, configKey)) {
      raw = modelsMap[configKey];
    } else if (configKey !== role && Object.hasOwn(modelsMap, role)) {
      raw = modelsMap[role];
    }

    if (raw === undefined || raw === null) {
      result[role] = [];
      continue;
    }

    let entries;
    if (Array.isArray(raw)) {
      entries = raw;
    } else if (isPlainObject(raw)) {
      assertNoNfcKeyCollisions(raw, `legacy.${configKey}`);
      const list = [];
      if (raw.primary !== undefined && raw.primary !== null) {
        list.push(raw.primary);
      }
      if (raw.fallbacks !== undefined && raw.fallbacks !== null) {
        if (!Array.isArray(raw.fallbacks)) {
          throw new ContractError(
            ERROR_CODES.INVALID_SCHEMA,
            `Legacy fallbacks must be an array`,
            { field: `legacy.${configKey}.fallbacks` }
          );
        }
        list.push(...raw.fallbacks);
      }
      entries = list;
    } else {
      throw new ContractError(ERROR_CODES.INVALID_SCHEMA, `Invalid legacy role tiers`, {
        field: `legacy.${configKey}`
      });
    }

    result[role] = entries
      .filter((e) => e !== null && e !== undefined)
      .map((e, i) => normalizeLegacyEntry(e, `legacy.${configKey}[${i}]`));
  }

  return result;
}

function buildEffectiveRolesMap(agents, policy) {
  const overrideMap = new Map();
  const sortedOverrides = [...policy.roleOverrides].sort((a, b) =>
    compareUtf8Bytes(a.agentRef, b.agentRef)
  );
  for (const ov of sortedOverrides) {
    const normalized = Array.from(new Set(ov.roles)).sort(compareUtf8Bytes);
    if (overrideMap.has(ov.agentRef)) {
      throw new ContractError(ERROR_CODES.BINDING_CONFLICT, `Duplicate roleOverride for agent`, {
        field: "roleOverrides",
        subjectRef: safeSubjectRef(ov.agentRef)
      });
    }
    overrideMap.set(ov.agentRef, normalized);
  }

  const effectiveRolesByAgent = new Map();
  for (const agent of agents) {
    if (overrideMap.has(agent.id)) {
      effectiveRolesByAgent.set(agent.id, overrideMap.get(agent.id));
    } else {
      effectiveRolesByAgent.set(
        agent.id,
        Array.from(new Set(agent.roles)).sort(compareUtf8Bytes)
      );
    }
  }
  return effectiveRolesByAgent;
}

function validateAndIndexBindings(policy, modelMap, agentMap, effectiveRolesByAgent) {
  const roleOrder = new Map(VALID_ROLES.map((r, idx) => [r, idx]));
  const sortedBindings = [...policy.bindings].sort((a, b) => {
    const rCmp = roleOrder.get(a.role) - roleOrder.get(b.role);
    if (rCmp !== 0) return rCmp;
    const mCmp = compareUtf8Bytes(a.modelRef, b.modelRef);
    if (mCmp !== 0) return mCmp;
    return compareUtf8Bytes(a.agentRef, b.agentRef);
  });

  const bindingByRoleModel = new Map();
  for (const b of sortedBindings) {
    const agent = agentMap.get(b.agentRef);
    if (!agent || agent.modelRef !== b.modelRef) {
      throw new ContractError(
        ERROR_CODES.BINDING_CONFLICT,
        `Policy binding modelRef does not match agent.modelRef`,
        {
          field: "bindings.modelRef",
          subjectRef: safeSubjectRef(b.agentRef)
        }
      );
    }
    const roles = effectiveRolesByAgent.get(agent.id) || [];
    if (!roles.includes(b.role)) {
      throw new ContractError(
        ERROR_CODES.BINDING_CONFLICT,
        `Policy binding role is not in agent effective roles`,
        {
          field: "bindings.role",
          subjectRef: safeSubjectRef(b.agentRef)
        }
      );
    }

    const key = `${b.role}\0${b.modelRef}`;
    if (bindingByRoleModel.has(key)) {
      throw new ContractError(
        ERROR_CODES.BINDING_CONFLICT,
        `Duplicate or contradictory binding for role and modelRef`,
        {
          field: "bindings",
          subjectRef: safeSubjectRef(b.modelRef)
        }
      );
    }
    bindingByRoleModel.set(key, agent);
  }
  return bindingByRoleModel;
}

function buildDiagnosticRecorder() {
  const seen = new Set();
  const list = [];
  function add(code, severity, subjectRef = null, field = null) {
    const diag = {
      code,
      severity,
      subjectRef: safeSubjectRef(subjectRef),
      field
    };
    const key = canonicalJson(diag);
    if (!seen.has(key)) {
      seen.add(key);
      list.push(diag);
    }
  }
  function sorted() {
    return [...list].sort((a, b) => compareUtf8Bytes(canonicalJson(a), canonicalJson(b)));
  }
  return { add, sorted };
}

function isCandidateComplete(role, model, auth, plannerCostLimit) {
  if (model.poolRef === null) return false;
  if (auth !== "allow") return false;
  if (model.capability === null) return false;
  if (model.family === null) return false;
  if (role === "planner") {
    if (model.cost === null || model.cost > plannerCostLimit) return false;
  }
  return true;
}

function deduplicateByPool(role, candidates, recordDiag) {
  const seenPools = new Set();
  const kept = [];
  for (const c of candidates) {
    if (c.model.poolRef === null) {
      kept.push(c);
      continue;
    }
    if (seenPools.has(c.model.poolRef)) {
      recordDiag.add(
        ERROR_CODES.SAME_POOL_REDUNDANT,
        "info",
        c.model.id,
        `tiers.${role}`
      );
      continue;
    }
    seenPools.add(c.model.poolRef);
    kept.push(c);
  }
  return kept;
}

function selectPrimaryCandidates(candidatesByRole) {
  // At most 4 distinct pools can ever participate in the primary 4-role tuple,
  // plus at most 1 null-pool candidate if a role only has null-pool candidates.
  const searchLists = {};
  for (const role of VALID_ROLES) {
    const list = candidatesByRole[role];
    if (list.length === 0) {
      searchLists[role] = [null];
      continue;
    }
    const capped = [];
    let distinctPoolsSeen = 0;
    let sawNullPool = false;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const poolForDiversity = c.isComplete ? c.model.poolRef : null;
      if (poolForDiversity !== null) {
        capped.push({ candidate: c, index: i, pool: poolForDiversity });
        distinctPoolsSeen++;
        if (distinctPoolsSeen >= 4) break;
      } else if (!sawNullPool) {
        capped.push({ candidate: c, index: i, pool: null });
        sawNullPool = true;
      }
    }
    searchLists[role] = capped;
  }

  let bestTuple = null;
  let bestDistinct = -1;
  let bestIndices = null;

  for (const pChoice of searchLists.planner) {
    for (const eChoice of searchLists.executor) {
      for (const dChoice of searchLists.deep) {
        for (const rChoice of searchLists.reviewer) {
          const choices = [pChoice, eChoice, dChoice, rChoice];
          const pools = new Set();
          for (const ch of choices) {
            if (ch && ch.pool !== null) {
              pools.add(ch.pool);
            }
          }
          const distinct = pools.size;
          const indices = choices.map((ch) => (ch ? ch.index : 0));

          let better = false;
          if (distinct > bestDistinct) {
            better = true;
          } else if (distinct === bestDistinct) {
            for (let k = 0; k < 4; k++) {
              if (indices[k] < bestIndices[k]) {
                better = true;
                break;
              }
              if (indices[k] > bestIndices[k]) {
                break;
              }
            }
          }
          if (better) {
            bestDistinct = distinct;
            bestIndices = indices;
            bestTuple = {
              planner: pChoice ? pChoice.candidate : null,
              executor: eChoice ? eChoice.candidate : null,
              deep: dChoice ? dChoice.candidate : null,
              reviewer: rChoice ? rChoice.candidate : null
            };
          }
        }
      }
    }
  }

  return bestTuple;
}

export function generate(inventory, policy = createDefaultPolicy(), legacy = null) {
  validate("inventory", inventory);
  validate("policy", policy, { inventory });

  const inventoryHash = sha256Hex(canonicalBytes(inventory));
  const policyHash = sha256Hex(canonicalBytes(policy));

  const sortedModels = [...inventory.models].sort((a, b) => compareUtf8Bytes(a.id, b.id));
  const sortedAgents = [...inventory.agents].sort((a, b) => compareUtf8Bytes(a.id, b.id));
  const sortedPools = [...inventory.pools].sort((a, b) => compareUtf8Bytes(a.id, b.id));

  const modelMap = new Map(sortedModels.map((m) => [m.id, m]));
  const agentMap = new Map(sortedAgents.map((a) => [a.id, a]));
  const poolMap = new Map(sortedPools.map((p) => [p.id, p]));

  const effectiveRolesByAgent = buildEffectiveRolesMap(sortedAgents, policy);
  const bindingByRoleModel = validateAndIndexBindings(
    policy,
    modelMap,
    agentMap,
    effectiveRolesByAgent
  );

  // Check whether any pool has an explicit allow grant (distinguishes partial discovery from W1 unauthorized pools)
  const hasAnyAllowGrant = sortedPools.some((pool) =>
    pool.grants.some(
      (g) => g.effect === "allow" && g.roles.length > 0 && g.modelRefs.length > 0
    )
  );

  const diag = buildDiagnosticRecorder();

  // Record agent-level missing metadata diagnostics
  for (const agent of sortedAgents) {
    if (agent.modelRef === null) {
      diag.add(ERROR_CODES.METADATA_MISSING, "warning", agent.id, "agents.modelRef");
    }
    const roles = effectiveRolesByAgent.get(agent.id) || [];
    if (roles.length === 0) {
      diag.add(ERROR_CODES.METADATA_MISSING, "warning", agent.id, "agents.roles");
    }
  }

  // Record model-level missing metadata diagnostics
  const modelRoleAgents = new Map();
  for (const model of sortedModels) {
    if (model.poolRef === null) {
      diag.add(ERROR_CODES.POOL_UNKNOWN, "warning", model.id, "models.poolRef");
      diag.add(ERROR_CODES.AUTH_UNKNOWN, "warning", model.id, "pools.grants");
    }
    if (model.family === null) {
      diag.add(ERROR_CODES.FAMILY_UNKNOWN, "warning", model.id, "models.family");
    }
    if (model.capability === null) {
      diag.add(ERROR_CODES.CAPABILITY_UNKNOWN, "warning", model.id, "models.capability");
    }
    if (model.capacity === null) {
      diag.add(ERROR_CODES.METADATA_MISSING, "info", model.id, "models.capacity");
    }
  }

  // Resolve unique (role, model) -> agent pairs in deterministic order, rejecting AMBIGUOUS_IDENTITY
  const resolvedCandidateByRoleModel = {
    planner: new Map(),
    executor: new Map(),
    deep: new Map(),
    reviewer: new Map()
  };

  for (const role of VALID_ROLES) {
    for (const model of sortedModels) {
      const matchingAgents = sortedAgents.filter(
        (a) => a.modelRef === model.id && (effectiveRolesByAgent.get(a.id) || []).includes(role)
      );

      if (matchingAgents.length === 0) {
        continue;
      }

      let chosenAgent = null;
      const bindingKey = `${role}\0${model.id}`;
      if (bindingByRoleModel.has(bindingKey)) {
        chosenAgent = bindingByRoleModel.get(bindingKey);
      } else if (matchingAgents.length === 1) {
        chosenAgent = matchingAgents[0];
      } else {
        throw new ContractError(
          ERROR_CODES.AMBIGUOUS_IDENTITY,
          `Multiple agents match role and model without a unique policy binding`,
          {
            field: "bindings",
            subjectRef: safeSubjectRef(model.id)
          }
        );
      }

      if (!modelRoleAgents.has(model.id)) {
        modelRoleAgents.set(model.id, new Set());
      }
      modelRoleAgents.get(model.id).add(role);

      const pool = model.poolRef !== null ? poolMap.get(model.poolRef) || null : null;
      const auth =
        model.poolRef !== null ? evaluatePoolGrant(pool, role, model.id) : "unknown";

      if (auth === "deny") {
        diag.add(ERROR_CODES.AUTH_DENIED, "error", model.id, "pools.grants");
      } else if (auth === "unknown" && model.poolRef !== null) {
        diag.add(ERROR_CODES.AUTH_UNKNOWN, "warning", model.id, "pools.grants");
      }

      if (model.cost === null) {
        diag.add(
          ERROR_CODES.METADATA_MISSING,
          role === "planner" ? "warning" : "info",
          model.id,
          "models.cost"
        );
      } else if (role === "planner" && model.cost > policy.plannerCostLimit) {
        diag.add(ERROR_CODES.STATIC_REQUIREMENT_FAILED, "warning", model.id, "models.cost");
      }

      const complete = isCandidateComplete(role, model, auth, policy.plannerCostLimit);

      resolvedCandidateByRoleModel[role].set(model.id, {
        role,
        model,
        agent: chosenAgent,
        auth,
        isComplete: complete
      });
    }
  }

  for (const model of sortedModels) {
    if (!modelRoleAgents.has(model.id)) {
      if (model.cost === null) {
        diag.add(ERROR_CODES.METADATA_MISSING, "info", model.id, "models.cost");
      }
      diag.add(ERROR_CODES.METADATA_MISSING, "warning", model.id, "agents.modelRef");
    }
  }

  const legacyTiers = extractLegacyRoleTiers(legacy);

  let finalTiersByRole = {
    planner: [],
    executor: [],
    deep: [],
    reviewer: []
  };

  function isGappedAdmissible(role, cand) {
    if (cand.auth === "deny") return false;
    if (role === "planner" && (cand.model.cost === null || cand.model.cost > policy.plannerCostLimit)) {
      return false;
    }
    // In inventories with configured allow grants (e.g. W1), an unmatched non-null pool
    // must not leak unauthorized pool models into role tiers.
    if (cand.model.poolRef !== null && cand.auth === "unknown" && hasAnyAllowGrant) {
      return false;
    }
    return true;
  }

  if (legacyTiers !== null) {
    // Legacy explicit chain intersection mode: preserve original tier order, never expand inventory or grants
    function intersectRole(role, excludedFamilies = null) {
      const entries = legacyTiers[role];
      const candidates = [];
      const seenModelRefs = new Set();
      for (const entry of entries) {
        const cand = resolvedCandidateByRoleModel[role].get(entry.modelRef);
        if (!cand) {
          diag.add(ERROR_CODES.METADATA_MISSING, "warning", entry.modelRef, `tiers.${role}`);
          continue;
        }
        if (entry.agentRef !== null && cand.agent.id !== entry.agentRef) {
          diag.add(ERROR_CODES.METADATA_MISSING, "warning", entry.agentRef, `tiers.${role}`);
          continue;
        }
        if (cand.auth === "deny") {
          continue;
        }
        if (role === "planner" && (cand.model.cost === null || cand.model.cost > policy.plannerCostLimit)) {
          continue;
        }
        if (cand.model.poolRef !== null && cand.auth === "unknown" && hasAnyAllowGrant) {
          continue;
        }
        if (excludedFamilies !== null && cand.model.family !== null && excludedFamilies.has(cand.model.family)) {
          continue;
        }
        if (seenModelRefs.has(cand.model.id)) {
          continue;
        }
        seenModelRefs.add(cand.model.id);
        candidates.push(cand);
      }
      // If mixed complete and gapped in legacy, complete still valid; gapped marks staticEligible=false later
      return deduplicateByPool(role, candidates, diag);
    }

    for (const role of NON_REVIEWER_ROLES) {
      finalTiersByRole[role] = intersectRole(role);
    }

    const reachablePedFamilies = new Set();
    for (const role of NON_REVIEWER_ROLES) {
      for (const c of finalTiersByRole[role]) {
        if (c.model.family !== null) {
          reachablePedFamilies.add(c.model.family);
        }
      }
    }
    finalTiersByRole.reviewer = intersectRole("reviewer", reachablePedFamilies);
  } else {
    // Generated static ranking mode
    function gatherRolePoolCandidates(role, excludedFamilies = null) {
      const all = Array.from(resolvedCandidateByRoleModel[role].values()).filter((c) => {
        if (excludedFamilies !== null && c.model.family !== null && excludedFamilies.has(c.model.family)) {
          return false;
        }
        return true;
      });
      const complete = all.filter((c) => c.isComplete);
      if (complete.length > 0) {
        complete.sort((a, b) => compareCandidatesForRole(role, a, b));
        return deduplicateByPool(role, complete, diag);
      }
      const gapped = all.filter((c) => isGappedAdmissible(role, c));
      gapped.sort((a, b) => compareCandidatesForRole(role, a, b));
      return deduplicateByPool(role, gapped, diag);
    }

    const pedDeduplicated = {};
    for (const role of NON_REVIEWER_ROLES) {
      pedDeduplicated[role] = gatherRolePoolCandidates(role);
    }

    const reachablePedFamilies = new Set();
    for (const role of NON_REVIEWER_ROLES) {
      for (const c of pedDeduplicated[role]) {
        if (c.model.family !== null) {
          reachablePedFamilies.add(c.model.family);
        }
      }
    }

    const reviewerDeduplicated = gatherRolePoolCandidates("reviewer", reachablePedFamilies);

    const allDeduplicated = {
      planner: pedDeduplicated.planner,
      executor: pedDeduplicated.executor,
      deep: pedDeduplicated.deep,
      reviewer: reviewerDeduplicated
    };

    const chosenPrimary = selectPrimaryCandidates(allDeduplicated);

    for (const role of VALID_ROLES) {
      const list = allDeduplicated[role];
      const primary = chosenPrimary[role];
      if (!primary) {
        finalTiersByRole[role] = [];
      } else {
        finalTiersByRole[role] = [primary, ...list.filter((c) => c !== primary)];
      }
    }
  }

  // Check static eligibility & pool compliance
  let staticEligible = true;

  if (finalTiersByRole.reviewer.length === 0) {
    diag.add(ERROR_CODES.NO_INDEPENDENT_REVIEWER, "error", null, "tiers.reviewer");
    staticEligible = false;
  }

  for (const role of VALID_ROLES) {
    const list = finalTiersByRole[role];
    if (list.length < policy.minimum[role]) {
      diag.add(ERROR_CODES.STATIC_REQUIREMENT_FAILED, "error", null, `tiers.${role}`);
      staticEligible = false;
    }
    for (const c of list) {
      if (!c.isComplete) {
        staticEligible = false;
      }
    }
  }

  // Primary pool diversity & shared-pool exceptions
  const primaryPoolSet = new Set();
  const primaryRolesByPool = new Map();
  for (const role of VALID_ROLES) {
    const primary = finalTiersByRole[role][0] || null;
    if (primary && primary.isComplete && primary.model.poolRef !== null) {
      const poolRef = primary.model.poolRef;
      primaryPoolSet.add(poolRef);
      if (!primaryRolesByPool.has(poolRef)) {
        primaryRolesByPool.set(poolRef, []);
      }
      primaryRolesByPool.get(poolRef).push({ role, modelRef: primary.model.id });
    }
  }

  const distinctPrimaryPools = primaryPoolSet.size;
  const missingPools = 4 - distinctPrimaryPools;
  const degraded = distinctPrimaryPools < 4;
  const poolCompliant = distinctPrimaryPools === 4;

  for (const [poolRef, roleEntries] of primaryRolesByPool.entries()) {
    if (roleEntries.length > 1) {
      for (const { role, modelRef } of roleEntries) {
        if (!hasPoolException(policy.poolExceptions, poolRef, role, modelRef)) {
          diag.add(ERROR_CODES.POOL_EXCEPTION_REQUIRED, "error", modelRef, `tiers.${role}`);
          staticEligible = false;
        }
      }
    }
  }

  const tiers = {
    planner: finalTiersByRole.planner.map((c) => ({
      modelRef: c.model.id,
      agentRef: c.agent.id,
      poolRef: c.model.poolRef
    })),
    executor: finalTiersByRole.executor.map((c) => ({
      modelRef: c.model.id,
      agentRef: c.agent.id,
      poolRef: c.model.poolRef
    })),
    deep: finalTiersByRole.deep.map((c) => ({
      modelRef: c.model.id,
      agentRef: c.agent.id,
      poolRef: c.model.poolRef
    })),
    reviewer: finalTiersByRole.reviewer.map((c) => ({
      modelRef: c.model.id,
      agentRef: c.agent.id,
      poolRef: c.model.poolRef
    }))
  };

  const chainSeed = {
    algorithmVersion: ALGORITHM_VERSION,
    inventoryHash,
    policyHash,
    tiers
  };
  const chainId = `chain-${sha256Hex(canonicalBytes(chainSeed)).slice(0, 16)}`;

  const plan = {
    kind: "plan",
    schemaVersion: SCHEMA_VERSION,
    algorithmVersion: ALGORITHM_VERSION,
    inventoryHash,
    policyHash,
    chainId,
    tiers,
    staticEligible,
    degraded,
    poolCompliant,
    distinctPrimaryPools,
    missingPools,
    excluded: diag.sorted()
  };

  validate("plan", plan, { inventory, policy, verifyHashes: true });
  return plan;
}
