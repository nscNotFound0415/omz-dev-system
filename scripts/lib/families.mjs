/**
 * 模型家族判定与 provider→网关映射
 *
 * 这是"非同源审查"的判定核心，必须可被独立测试。
 */

/** provider id → 额度池 key。与宿主 resolve_role_model.mjs 的映射保持一致。 */
export const PROVIDER_TO_GATEWAY = {
  "codex-plus": "cpa",
  "antigravity-gemini": "antigravity",
  "command-code": "cmdc",
  "opencode-free": "cmdc",
  "opencode-go-chat": "opencode_go",
  "opencode-go-messages": "opencode_go_messages",
  deepseek: "deepseek_official",
  minimax: "minimax_official",
  workbuddy: "workbuddy_nsrs",
  "workbuddy-haze": "workbuddy_haze",
  "workbuddy-wuyue": "workbuddy_wuyue",
  "workbuddy-intl": "workbuddy_intl"
};

/**
 * 从完整身份串里取模型家族。
 *
 * 关键：**先剥掉 provider 前缀**再判断家族。
 * 否则 `antigravity-gemini/claude-sonnet-4-6` 会被 provider 名里的 "gemini"
 * 误判成 Gemini 家族，导致同源 Claude 候选没被排除 —— 这是一个真实的
 * 安全漏洞，不是风格问题。
 *
 * @param {string} modelStr 形如 "antigravity-gemini/claude-sonnet-4-6" 或 "gpt-6.2-sol"
 * @returns {string} 家族名，未知时返回 "other"
 */
export function getFamily(modelStr) {
  if (!modelStr || typeof modelStr !== "string") return "other";
  const modelPart = modelStr.includes("/") ? modelStr.split("/").slice(1).join("/") : modelStr;
  const s = modelPart.toLowerCase();
  if (s.includes("claude")) return "claude";
  if (s.includes("gemini")) return "gemini";
  if (s.includes("gpt")) return "gpt";
  if (s.includes("glm")) return "glm";
  if (s.includes("kimi")) return "kimi";
  if (s.includes("deepseek")) return "deepseek";
  if (s.includes("minimax")) return "minimax";
  if (s.includes("mimo")) return "mimo";
  if (s.includes("hy")) return "hy";
  return "other";
}

/**
 * 归一化模型名：剥掉计费倍率后缀（如 "glm-5.3 ×0.69" → "glm-5.3"）。
 * 配置里的模型名可能带倍率后缀，比较时必须归一。
 */
export function normalizeModel(s) {
  return String(s ?? "")
    .toLowerCase()
    .trim()
    .replace(/\s*×[\d.]+\s*$/, "")
    .trim();
}

/** 把模型名转成可用于派生 agent 名的 slug。 */
export function modelSlug(modelStr) {
  return String(modelStr ?? "")
    .toLowerCase()
    .replace(/\s*×[\d.]+\s*$/, "")
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** 把 provider id 转成 slug。 */
export function providerSlug(providerId) {
  return String(providerId ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
