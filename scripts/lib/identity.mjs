/**
 * 身份重建与 agent 解析
 * ---------------------------------------------------------------
 * 底层解析器在实探顺延时只更新 agent / model / tier / probe / probes，
 * **不更新** gateway 与 desc。因此必须按最终 tier 回配置原始定义重建，
 * 否则最终 JSON 会把两个档位的信息混在一起，调用方无法据此派发或审计。
 */

import { PROVIDER_TO_GATEWAY, modelSlug, providerSlug } from "./families.mjs";
import { roleTiers } from "./host.mjs";

/**
 * 按最终选中的 tier 索引回 config 原始定义，重建 carrier 身份。
 * @param {object} result  解析结果
 * @param {object} models  生效链的四角色模型表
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

/** 角色 → agent 家族偏好词（用于在同名模型上挑最贴合角色的 agent）。 */
const ROLE_AGENT_HINTS = {
  reviewer: ["omz-reviewer", "openspec-reviewer"],
  planner: ["omz-planner", "openspec-planner"],
  executor: ["openspec-executor", "omz-executor", "omz-junior"],
  deep: ["omz-deep", "omz-junior", "openspec-executor"]
};

/** 审查官必须只读，工蜂必须可写。派错角色比派错模型更糟。 */
const ROLE_REQUIRES_WRITABLE = {
  reviewer: false,
  planner: true,
  executor: true,
  deep: true
};

/**
 * 在同名模型的所有 agent 里挑最贴合当前角色的那个。
 * 先按角色偏好词匹配，再按角色前缀匹配（executor- / planner- / reviewer- / deep-），
 * 最后才退回同族任意一个；都不满足就返回 null（该档位不可派发）。
 */
export function pickAgent(agents, role, provider, model) {
  const sameModel = agents.filter(
    (a) => a.model && a.model.toLowerCase() === `${provider}/${model}`.toLowerCase()
  );
  if (sameModel.length === 0) return null;

  const needsWritable = ROLE_REQUIRES_WRITABLE[role] === true;
  const eligible = sameModel.filter((a) => {
    if (a.writable === null) return true; // 未标注工具权限，不据此否决
    return needsWritable ? a.writable : !a.writable;
  });
  const pool = eligible.length > 0 ? eligible : [];

  const hints = ROLE_AGENT_HINTS[role] || [];
  for (const hint of hints) {
    const hit = pool.find((a) => a.name.startsWith(hint));
    if (hit) return hit.name;
  }
  const prefixed = pool.find((a) => a.name.startsWith(`${role}-`));
  if (prefixed) return prefixed.name;
  return null;
}

/**
 * 派生一个规范化的 agent 名（当宿主的 agent 目录里还没有对应派生件时）。
 * 形如 `reviewer-codex-plus-gpt-6-2-sol`。
 */
export function deriveAgentName(role, provider, model) {
  return `${role}-${providerSlug(provider)}-${modelSlug(model)}`;
}
