import {
  ContractError,
  ERROR_CODES,
  canonicalBytes,
  parseDocument,
  validate
} from "../routing_contract.mjs";

function compareUtf8Bytes(a, b) {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

function dedupeStrings(arr) {
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out.sort(compareUtf8Bytes);
}

function remapDiagnosticField(diag, oldAgents, newAgentIndexById, oldModels, newModelIndexById, mergedAgents, mergedModels) {
  if (!diag.field) return { keep: true, diag: { ...diag } };

  const agentMatch = /^agents\[(\d+)\]\.([a-zA-Z0-9_]+)$/.exec(diag.field);
  if (agentMatch) {
    const oldIdx = Number(agentMatch[1]);
    const prop = agentMatch[2];
    const oldAgent = oldAgents[oldIdx];
    if (oldAgent && newAgentIndexById.has(oldAgent.id)) {
      const newIdx = newAgentIndexById.get(oldAgent.id);
      const mergedAgent = mergedAgents[newIdx];
      if (diag.code === ERROR_CODES.METADATA_MISSING) {
        if (prop === "modelRef" && mergedAgent.modelRef !== null) return { keep: false };
        if (prop === "roles" && mergedAgent.roles.length > 0 && mergedAgent.roleSource !== "host-convention") {
          return { keep: false };
        }
        if (prop === "declaredAccess" && mergedAgent.declaredAccess !== "unknown") {
          return { keep: false };
        }
      }
      return {
        keep: true,
        diag: {
          ...diag,
          field: `agents[${newIdx}].${prop}`
        }
      };
    }
  }

  const modelMatch = /^models\[(\d+)\]\.([a-zA-Z0-9_]+)$/.exec(diag.field);
  if (modelMatch) {
    const oldIdx = Number(modelMatch[1]);
    const prop = modelMatch[2];
    const oldModel = oldModels[oldIdx];
    if (oldModel && newModelIndexById.has(oldModel.id)) {
      const newIdx = newModelIndexById.get(oldModel.id);
      const mergedModel = mergedModels[newIdx];
      if (diag.code === ERROR_CODES.METADATA_MISSING && mergedModel[prop] !== null) {
        return { keep: false };
      }
      return {
        keep: true,
        diag: {
          ...diag,
          field: `models[${newIdx}].${prop}`
        }
      };
    }
  }

  return { keep: true, diag: { ...diag } };
}

export function mergeInventoryPair(baseInventory, supplementInventory) {
  validate("inventory", baseInventory);
  validate("inventory", supplementInventory);

  const sourcesMap = new Map();
  for (const s of baseInventory.sources) {
    sourcesMap.set(s.id, structuredClone(s));
  }
  for (const s of supplementInventory.sources) {
    if (sourcesMap.has(s.id)) {
      if (Buffer.compare(canonicalBytes(sourcesMap.get(s.id)), canonicalBytes(s)) !== 0) {
        throw new ContractError(
          ERROR_CODES.BINDING_CONFLICT,
          "Conflicting source definition during inventory merge",
          { field: "sources", subjectRef: s.id }
        );
      }
    } else {
      sourcesMap.set(s.id, structuredClone(s));
    }
  }

  const evidenceMap = new Map();
  for (const e of baseInventory.evidence) {
    evidenceMap.set(e.id, structuredClone(e));
  }
  for (const e of supplementInventory.evidence) {
    if (evidenceMap.has(e.id)) {
      if (Buffer.compare(canonicalBytes(evidenceMap.get(e.id)), canonicalBytes(e)) !== 0) {
        throw new ContractError(
          ERROR_CODES.BINDING_CONFLICT,
          "Conflicting evidence definition during inventory merge",
          { field: "evidence", subjectRef: e.id }
        );
      }
    } else {
      evidenceMap.set(e.id, structuredClone(e));
    }
  }

  const poolsMap = new Map();
  for (const p of baseInventory.pools) {
    poolsMap.set(p.id, structuredClone(p));
  }
  for (const p of supplementInventory.pools) {
    if (!poolsMap.has(p.id)) {
      poolsMap.set(p.id, structuredClone(p));
    } else {
      const existing = poolsMap.get(p.id);
      const seenGrants = new Set(existing.grants.map((g) => canonicalBytes(g).toString("utf8")));
      for (const g of p.grants) {
        const key = canonicalBytes(g).toString("utf8");
        if (!seenGrants.has(key)) {
          seenGrants.add(key);
          existing.grants.push(structuredClone(g));
        }
      }
    }
  }

  const modelsMap = new Map();
  for (const m of baseInventory.models) {
    modelsMap.set(m.id, structuredClone(m));
  }
  for (const m of supplementInventory.models) {
    if (!modelsMap.has(m.id)) {
      modelsMap.set(m.id, structuredClone(m));
    } else {
      const existing = modelsMap.get(m.id);
      if (existing.providerId !== m.providerId || existing.modelId !== m.modelId) {
        throw new ContractError(
          ERROR_CODES.BINDING_CONFLICT,
          "Model providerId/modelId conflict during inventory merge",
          { field: "models", subjectRef: m.id }
        );
      }
      for (const prop of ["poolRef", "family", "capability", "cost", "capacity"]) {
        if (existing[prop] === null && m[prop] !== null) {
          existing[prop] = m[prop];
        } else if (existing[prop] !== null && m[prop] !== null && existing[prop] !== m[prop]) {
          throw new ContractError(
            ERROR_CODES.BINDING_CONFLICT,
            `Conflicting model.${prop} during inventory merge`,
            { field: "models", subjectRef: m.id }
          );
        }
      }
      existing.evidenceRefs = dedupeStrings([...existing.evidenceRefs, ...m.evidenceRefs]);
    }
  }

  const agentsMap = new Map();
  for (const a of baseInventory.agents) {
    agentsMap.set(a.id, structuredClone(a));
  }
  for (const a of supplementInventory.agents) {
    if (!agentsMap.has(a.id)) {
      agentsMap.set(a.id, structuredClone(a));
    } else {
      const existing = agentsMap.get(a.id);
      if (existing.name !== a.name) {
        throw new ContractError(
          ERROR_CODES.BINDING_CONFLICT,
          "Conflicting agent name during inventory merge",
          { field: "agents", subjectRef: a.id }
        );
      }
      if (existing.modelRef === null && a.modelRef !== null) {
        existing.modelRef = a.modelRef;
      } else if (existing.modelRef !== null && a.modelRef !== null && existing.modelRef !== a.modelRef) {
        throw new ContractError(
          ERROR_CODES.BINDING_CONFLICT,
          "Conflicting agent.modelRef during inventory merge",
          { field: "agents", subjectRef: a.id }
        );
      }

      if (a.roles.length > 0 && a.roleSource !== "unknown") {
        if (existing.roleSource === "unknown" || existing.roleSource === "host-convention") {
          existing.roles = [...a.roles];
          existing.roleSource = a.roleSource;
        } else if (Buffer.compare(canonicalBytes(existing.roles), canonicalBytes(a.roles)) !== 0) {
          throw new ContractError(
            ERROR_CODES.BINDING_CONFLICT,
            "Conflicting agent.roles during inventory merge",
            { field: "agents", subjectRef: a.id }
          );
        }
      }

      if (existing.tools.length === 0 && existing.declaredAccess === "unknown" && a.tools.length > 0) {
        existing.tools = [...a.tools];
        existing.declaredAccess = a.declaredAccess;
      } else if (
        a.tools.length > 0 &&
        (Buffer.compare(canonicalBytes(existing.tools), canonicalBytes(a.tools)) !== 0 ||
          existing.declaredAccess !== a.declaredAccess)
      ) {
        throw new ContractError(
          ERROR_CODES.BINDING_CONFLICT,
          "Conflicting agent.tools during inventory merge",
          { field: "agents", subjectRef: a.id }
        );
      }

      existing.evidenceRefs = dedupeStrings([...existing.evidenceRefs, ...a.evidenceRefs]);
    }
  }

  const mergedSources = Array.from(sourcesMap.values()).sort((a, b) => compareUtf8Bytes(a.id, b.id));
  const mergedModels = Array.from(modelsMap.values()).sort((a, b) => compareUtf8Bytes(a.id, b.id));
  const mergedAgents = Array.from(agentsMap.values()).sort((a, b) => compareUtf8Bytes(a.id, b.id));
  const mergedPools = Array.from(poolsMap.values()).sort((a, b) => compareUtf8Bytes(a.id, b.id));
  const mergedEvidence = Array.from(evidenceMap.values()).sort((a, b) => compareUtf8Bytes(a.id, b.id));

  const newModelIndexById = new Map(mergedModels.map((m, i) => [m.id, i]));
  const newAgentIndexById = new Map(mergedAgents.map((a, i) => [a.id, i]));

  const diagList = [];
  const seenDiag = new Set();
  for (const d of baseInventory.diagnostics) {
    const res = remapDiagnosticField(
      d,
      baseInventory.agents,
      newAgentIndexById,
      baseInventory.models,
      newModelIndexById,
      mergedAgents,
      mergedModels
    );
    if (res.keep) {
      const key = canonicalBytes(res.diag).toString("utf8");
      if (!seenDiag.has(key)) {
        seenDiag.add(key);
        diagList.push(res.diag);
      }
    }
  }
  for (const d of supplementInventory.diagnostics) {
    const res = remapDiagnosticField(
      d,
      supplementInventory.agents,
      newAgentIndexById,
      supplementInventory.models,
      newModelIndexById,
      mergedAgents,
      mergedModels
    );
    if (res.keep) {
      const key = canonicalBytes(res.diag).toString("utf8");
      if (!seenDiag.has(key)) {
        seenDiag.add(key);
        diagList.push(res.diag);
      }
    }
  }

  const merged = {
    kind: "inventory",
    schemaVersion: 1,
    sources: mergedSources,
    models: mergedModels,
    agents: mergedAgents,
    pools: mergedPools,
    evidence: mergedEvidence,
    diagnostics: diagList
  };

  return validate("inventory", merged);
}

export function importManifest(value, baseInventory = null) {
  const manifest =
    typeof value === "string"
      ? parseDocument(value, "manifest")
      : validate("manifest", structuredClone(value));

  const converted = {
    kind: "inventory",
    schemaVersion: manifest.schemaVersion,
    sources: manifest.sources.map((s) => ({
      id: s.id,
      adapter: "generic-manifest",
      version: s.version,
      label: s.label
    })),
    models: structuredClone(manifest.models),
    agents: structuredClone(manifest.agents),
    pools: structuredClone(manifest.pools),
    evidence: manifest.evidence.map((e) => ({
      id: e.id,
      sourceRef: e.sourceRef,
      subjectRef: e.subjectRef,
      assertion: e.assertion,
      valueHash: e.valueHash,
      assurance: "declared"
    })),
    diagnostics: structuredClone(manifest.diagnostics)
  };

  validate("inventory", converted);

  if (baseInventory !== null && baseInventory !== undefined) {
    return mergeInventoryPair(baseInventory, converted);
  }
  return converted;
}
