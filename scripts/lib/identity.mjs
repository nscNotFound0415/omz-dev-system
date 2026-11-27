/**
 * Identity backfill and local agent selection.
 *
 * - Never fabricates non-existent derived agent names (`deriveAgentName` removed).
 * - Never permits unknown tool permissions (`unknown` / `null` rejected).
 */

import { PROVIDER_TO_GATEWAY } from "./families.mjs";
import { roleTiers } from "./host.mjs";

/**
 * Reconstruct identity fields from the original static chain definition for `result.tier`.
 *
 * @param {object} result
 * @param {object} models
 * @param {string} role
 */
export function backfillIdentity(result, models, role) {
  if (result.tier === undefined || result.tier === null) return result;
  const tiers = roleTiers(models, role);
  const tierDef = tiers[result.tier];
  if (!tierDef) return result;
  result.provider = tierDef.provider;
  result.model = tierDef.model;
  result.desc = tierDef.desc || "";
  result.pool = tierDef.pool || null;
  result.gateway = PROVIDER_TO_GATEWAY[tierDef.provider] || tierDef.provider;
  result.thoughtLevel = tierDef.thoughtLevel ?? null;
  return result;
}

const ROLE_AGENT_HINTS = {
  reviewer: ["omz-reviewer", "openspec-reviewer"],
  planner: ["omz-planner", "openspec-planner"],
  executor: ["openspec-executor", "omz-executor", "omz-junior"],
  deep: ["omz-deep", "omz-junior", "openspec-executor"]
};

function isAgentEligibleForRole(agent, role) {
  if (!agent) return false;
  if (typeof agent.declaredAccess === "string") {
    if (role === "reviewer") {
      return agent.declaredAccess === "read-declared";
    }
    return agent.declaredAccess === "write-capable";
  }
  if (agent.writable === null || agent.writable === undefined) {
    return false;
  }
  if (role === "reviewer") {
    return agent.writable === false;
  }
  return agent.writable === true;
}

/**
 * Select an existing local registered agent matching `(role, provider, model)`.
 * Returns `null` if no matching real agent exists or tool permissions are unknown/incompatible.
 */
export function pickAgent(agents, role, provider, model) {
  if (!Array.isArray(agents)) return null;
  const target = `${provider}/${model}`.toLowerCase();
  const sameModel = agents.filter(
    (a) => a && typeof a.model === "string" && a.model.toLowerCase() === target
  );
  if (sameModel.length === 0) return null;

  const eligible = sameModel.filter((a) => isAgentEligibleForRole(a, role));
  if (eligible.length === 0) return null;

  const hints = ROLE_AGENT_HINTS[role] || [];
  for (const hint of hints) {
    const hit = eligible.find((a) => a.name === hint || a.name.startsWith(`${hint}-`));
    if (hit) return hit.name;
  }
  const prefixed = eligible.find((a) => a.name.startsWith(`${role}-`));
  if (prefixed) return prefixed.name;
  return null;
}
