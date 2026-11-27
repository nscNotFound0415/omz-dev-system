/**
 * Model family classification and generic normalization helpers.
 *
 * Family detection MUST strip the provider prefix before matching model names
 * (e.g. `antigravity-gemini/claude-sonnet-4-6` -> `claude`, never `gemini`).
 * Private author gateway/pool mappings are intentionally excluded: `provider !== pool`.
 */

export const PROVIDER_TO_GATEWAY = Object.freeze({});

/**
 * Determine model family from a full `provider/model` string or bare model id.
 *
 * @param {string} modelStr
 * @returns {string} family name or `"other"`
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
 * Normalize model name by stripping billing multiplier suffixes (e.g. "glm-5.3 ×0.69").
 */
export function normalizeModel(s) {
  return String(s ?? "")
    .toLowerCase()
    .trim()
    .replace(/\s*×[\d.]+\s*$/, "")
    .trim();
}

/**
 * Convert a model string to a filesystem-safe slug.
 */
export function modelSlug(modelStr) {
  return String(modelStr ?? "")
    .toLowerCase()
    .replace(/\s*×[\d.]+\s*$/, "")
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Convert a provider id to a filesystem-safe slug.
 */
export function providerSlug(providerId) {
  return String(providerId ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
