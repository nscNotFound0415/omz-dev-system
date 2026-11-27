import { ContractError, ERROR_CODES } from "./routing_contract.mjs";
import {
  DEFAULT_LIMITS,
  DiscoveryError,
  classifyDeclaredAccess,
  discoverZCode,
  parseAgentFrontmatter,
  suggestRolesByHostConvention
} from "./adapters/zcode.mjs";
import { importManifest, mergeInventoryPair } from "./adapters/manifest.mjs";

export {
  DEFAULT_LIMITS,
  DiscoveryError,
  classifyDeclaredAccess,
  discoverZCode,
  importManifest,
  parseAgentFrontmatter,
  suggestRolesByHostConvention
};

export function mergeInventories(baseInventory, ...supplements) {
  let current =
    baseInventory && typeof baseInventory === "object" && baseInventory.kind === "manifest"
      ? importManifest(baseInventory)
      : baseInventory;

  for (const supp of supplements) {
    if (supp === null || supp === undefined) continue;
    if (typeof supp === "string" || (typeof supp === "object" && supp.kind === "manifest")) {
      current = importManifest(supp, current);
    } else {
      current = mergeInventoryPair(current, supp);
    }
  }
  return current;
}

export function discover(options = {}, io = undefined) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new DiscoveryError(ERROR_CODES.INVALID_ARGUMENT, "discover options must be an object", {
      exitCode: 2
    });
  }

  const { root, allowMetadataProjection = false, manifest = null, limits } = options;
  const baseInventory = discoverZCode({ root, allowMetadataProjection, limits }, io);

  if (manifest !== null && manifest !== undefined) {
    try {
      return importManifest(manifest, baseInventory);
    } catch (err) {
      if (err instanceof DiscoveryError) throw err;
      if (err instanceof ContractError) {
        throw new DiscoveryError(err.code, err.message, {
          field: err.field,
          subjectRef: err.subjectRef,
          severity: err.severity,
          exitCode: 2,
          partialInventory: baseInventory
        });
      }
      throw err;
    }
  }

  return baseInventory;
}
