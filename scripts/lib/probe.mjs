/**
 * Controlled OpenAI chat/completions probe implementation (Module E).
 *
 * Security & boundary guarantees:
 * - Only runs when explicitly invoked with validated `ProbeConfig` (HTTPS or loopback HTTP only;
 *   rejects URL userinfo, query string, fragment, and HTTP redirects).
 * - Reads `credentialEnv` strictly in-process into the `Authorization` header; never logs,
 *   persists, or echoes secrets or raw upstream response bodies.
 * - Sends `{ model: modelId, messages: [{ role: "user", content: "ok" }], stream: false, max_tokens }`.
 * - Enforces <= 64 KiB response limit, per-tier single attempt, timeout `1..20000` ms,
 *   2xx + non-empty `choices[].message` text check, sequential fallback on `429`/timeout/`5xx`/
 *   non-auth `4xx`/invalid `2xx`, and pool skipping on `401`/`403`.
 */

import {
  ContractError,
  ERROR_CODES,
  VALID_ROLES,
  validate
} from "./routing_contract.mjs";

export const MAX_PROBE_RESPONSE_BYTES = 64 * 1024;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const VALID_ROLE_SET = new Set(VALID_ROLES);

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

export function assertSafeProbeUrl(baseUrl, field = "baseUrl") {
  if (typeof baseUrl !== "string" || baseUrl.length === 0) {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, "Probe baseUrl must be a non-empty string", {
      field
    });
  }
  if (baseUrl.includes("?") || baseUrl.includes("#")) {
    throw new ContractError(
      ERROR_CODES.INVALID_SCHEMA,
      "Probe baseUrl must not include query string or fragment",
      { field }
    );
  }
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, "Invalid probe baseUrl", { field });
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new ContractError(ERROR_CODES.INVALID_SCHEMA, "Probe baseUrl must not contain userinfo", {
      field
    });
  }
  if (parsed.protocol === "https:") {
    return parsed;
  }
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)) {
    return parsed;
  }
  throw new ContractError(
    ERROR_CODES.INVALID_SCHEMA,
    "Probe baseUrl must use HTTPS or loopback HTTP",
    { field }
  );
}

function buildChatCompletionsUrl(baseUrl) {
  assertSafeProbeUrl(baseUrl);
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/chat/completions") ? trimmed : `${trimmed}/chat/completions`;
}

async function readBoundedResponseText(res, maxBytes = MAX_PROBE_RESPONSE_BYTES) {
  const contentLengthHeader = res.headers?.get?.("content-length");
  if (contentLengthHeader !== null && contentLengthHeader !== undefined && contentLengthHeader !== "") {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      if (res.body && typeof res.body.cancel === "function") {
        await res.body.cancel().catch(() => {});
      }
      return { ok: false, reasonCode: ERROR_CODES.PROBE_MODEL_FAILED };
    }
  }

  if (!res.body || typeof res.body.getReader !== "function") {
    const text = typeof res.text === "function" ? await res.text() : "";
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      return { ok: false, reasonCode: ERROR_CODES.PROBE_MODEL_FAILED };
    }
    return { ok: true, text };
  }

  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : Buffer.from(value);
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, reasonCode: ERROR_CODES.PROBE_MODEL_FAILED };
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  return { ok: true, text: Buffer.concat(chunks, total).toString("utf8") };
}

function hasValidAssistantMessage(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }
  if (!Array.isArray(payload.choices) || payload.choices.length === 0) {
    return false;
  }
  for (const choice of payload.choices) {
    const content = choice?.message?.content;
    if (typeof content === "string" && content.trim().length > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Send a single bounded OpenAI chat/completions probe request.
 *
 * Never logs or returns secrets or raw upstream response bodies.
 */
export async function probeEndpoint({
  baseUrl,
  modelId,
  credentialEnv = null,
  apiKey = null,
  timeoutMs = 5000,
  maxOutputTokens = 16,
  fetchImpl = globalThis.fetch
}) {
  const endpointUrl = buildChatCompletionsUrl(baseUrl);
  const started = Date.now();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const headers = {
      "content-type": "application/json"
    };

    let token = null;
    if (typeof credentialEnv === "string" && credentialEnv.length > 0) {
      const envVal = process.env[credentialEnv];
      if (typeof envVal === "string" && envVal.length > 0) {
        token = envVal;
      }
    } else if (typeof apiKey === "string" && apiKey.length > 0) {
      token = apiKey;
    }
    if (token !== null) {
      headers.authorization = `Bearer ${token}`;
    }
    token = null;

    const res = await fetchImpl(endpointUrl, {
      method: "POST",
      headers,
      redirect: "manual",
      signal: controller.signal,
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: "user", content: "ok" }],
        stream: false,
        max_tokens: maxOutputTokens
      })
    });

    if (
      res.type === "opaqueredirect" ||
      (typeof res.status === "number" && res.status >= 300 && res.status < 400)
    ) {
      if (res.body && typeof res.body.cancel === "function") {
        await res.body.cancel().catch(() => {});
      }
      return {
        ok: false,
        probed: true,
        ms: Date.now() - started,
        status: res.status || 302,
        outcome: "model-failed",
        reasonCode: ERROR_CODES.PROBE_MODEL_FAILED
      };
    }

    if (res.status === 401 || res.status === 403) {
      if (res.body && typeof res.body.cancel === "function") {
        await res.body.cancel().catch(() => {});
      }
      return {
        ok: false,
        probed: true,
        ms: Date.now() - started,
        status: res.status,
        outcome: "auth-failed",
        reasonCode: ERROR_CODES.PROBE_POOL_FAILED
      };
    }

    if (res.status < 200 || res.status >= 300) {
      if (res.body && typeof res.body.cancel === "function") {
        await res.body.cancel().catch(() => {});
      }
      return {
        ok: false,
        probed: true,
        ms: Date.now() - started,
        status: res.status,
        outcome: "model-failed",
        reasonCode: ERROR_CODES.PROBE_MODEL_FAILED
      };
    }

    const bodyRead = await readBoundedResponseText(res, MAX_PROBE_RESPONSE_BYTES);
    if (!bodyRead.ok) {
      return {
        ok: false,
        probed: true,
        ms: Date.now() - started,
        status: res.status,
        outcome: "model-failed",
        reasonCode: ERROR_CODES.PROBE_MODEL_FAILED
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(bodyRead.text);
    } catch {
      return {
        ok: false,
        probed: true,
        ms: Date.now() - started,
        status: res.status,
        outcome: "model-failed",
        reasonCode: ERROR_CODES.PROBE_MODEL_FAILED
      };
    }

    if (!hasValidAssistantMessage(parsed)) {
      return {
        ok: false,
        probed: true,
        ms: Date.now() - started,
        status: res.status,
        outcome: "model-failed",
        reasonCode: ERROR_CODES.PROBE_MODEL_FAILED
      };
    }

    return {
      ok: true,
      probed: true,
      ms: Date.now() - started,
      status: res.status,
      outcome: "success",
      reasonCode: null
    };
  } catch (err) {
    const isTimeout = timedOut || err?.name === "AbortError";
    return {
      ok: false,
      probed: true,
      ms: Date.now() - started,
      outcome: isTimeout ? "timeout" : "model-failed",
      reasonCode: ERROR_CODES.PROBE_MODEL_FAILED
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe candidates in a frozen Plan for a given role using validated ProbeConfig.
 *
 * - Strictly 1 attempt per tier, sequential order within `plan.tiers[role]`.
 * - `429` / timeout / `5xx` / non-auth `4xx` / redirect / >64KiB / invalid `2xx` -> model-failed fallback.
 * - `401` / `403` -> auth-failed & skip entire `poolRef` for subsequent tiers.
 * - Stops at `probeConfig.maxAttempts` with `PROBE_BUDGET_EXHAUSTED`.
 */
export async function probePlanRole({
  role,
  inventory,
  plan,
  probeConfig,
  fetchImpl = globalThis.fetch
}) {
  if (typeof role !== "string" || !VALID_ROLE_SET.has(role)) {
    throw new ContractError(ERROR_CODES.INVALID_ARGUMENT, "Invalid role for probePlanRole", {
      field: "role"
    });
  }
  validate("inventory", inventory);
  validate("plan", plan, { inventory });
  validate("probe-config", probeConfig);

  const modelsById = new Map(inventory.models.map((m) => [m.id, m]));
  const targetsByProvider = new Map(probeConfig.targets.map((t) => [t.providerId, t]));
  const tiers = plan.tiers[role] || [];

  const attempts = [];
  const diagnostics = [];
  const skippedPools = new Set();
  let budgetExhausted = false;

  for (let i = 0; i < tiers.length; i++) {
    const entry = tiers[i];
    if (entry.poolRef !== null && skippedPools.has(entry.poolRef)) {
      continue;
    }
    if (attempts.length >= probeConfig.maxAttempts) {
      budgetExhausted = true;
      break;
    }

    const model = modelsById.get(entry.modelRef);
    const target = model ? targetsByProvider.get(model.providerId) : null;
    if (!model || !target) {
      attempts.push({ role, tier: i, outcome: "model-failed" });
      diagnostics.push({
        code: ERROR_CODES.PROBE_MODEL_FAILED,
        severity: "warning",
        subjectRef: safeSubjectRef(entry.modelRef),
        field: `tiers.${role}[${i}]`
      });
      continue;
    }

    const res = await probeEndpoint({
      baseUrl: target.baseUrl,
      modelId: model.modelId,
      credentialEnv: target.credentialEnv,
      timeoutMs: probeConfig.timeoutMs,
      maxOutputTokens: probeConfig.maxOutputTokens,
      fetchImpl
    });

    if (res.ok) {
      attempts.push({ role, tier: i, outcome: "success" });
      return {
        ok: true,
        health: "passed",
        candidate: {
          tier: i,
          agentRef: entry.agentRef,
          modelRef: entry.modelRef,
          poolRef: entry.poolRef
        },
        attempts,
        diagnostics,
        errorCode: null
      };
    }

    if (res.outcome === "auth-failed") {
      attempts.push({ role, tier: i, outcome: "auth-failed" });
      diagnostics.push({
        code: ERROR_CODES.PROBE_POOL_FAILED,
        severity: "error",
        subjectRef: safeSubjectRef(entry.poolRef || entry.modelRef),
        field: `tiers.${role}[${i}]`
      });
      if (entry.poolRef !== null) {
        skippedPools.add(entry.poolRef);
      }
      continue;
    }

    if (res.outcome === "timeout") {
      attempts.push({ role, tier: i, outcome: "timeout" });
      diagnostics.push({
        code: ERROR_CODES.PROBE_MODEL_FAILED,
        severity: "warning",
        subjectRef: safeSubjectRef(entry.modelRef),
        field: `tiers.${role}[${i}]`
      });
      continue;
    }

    attempts.push({ role, tier: i, outcome: "model-failed" });
    diagnostics.push({
      code: ERROR_CODES.PROBE_MODEL_FAILED,
      severity: "warning",
      subjectRef: safeSubjectRef(entry.modelRef),
      field: `tiers.${role}[${i}]`
    });
  }

  const exhaustCode = budgetExhausted
    ? ERROR_CODES.PROBE_BUDGET_EXHAUSTED
    : ERROR_CODES.CHAIN_EXHAUSTED;

  diagnostics.push({
    code: exhaustCode,
    severity: "error",
    subjectRef: null,
    field: `tiers.${role}`
  });

  return {
    ok: false,
    health: "failed",
    candidate: null,
    attempts,
    diagnostics,
    errorCode: exhaustCode
  };
}

/**
 * Legacy-compatible single-tier probe helper (used by legacy `resolve_role.mjs` wrapper).
 * Does not retry and never includes secrets or upstream HTTP bodies in `reason`.
 */
export async function probeTier(tier, providers, opts = {}) {
  const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs ?? 20000), 1), 20000);
  const maxOutputTokens = Math.min(Math.max(Number(opts.maxOutputTokens ?? 128), 1), 128);
  const provider = providers?.[tier.provider];
  if (!provider || !provider.baseUrl) {
    return {
      ok: false,
      probed: false,
      outcome: "model-failed",
      reason: ERROR_CODES.PROBE_MODEL_FAILED
    };
  }

  try {
    assertSafeProbeUrl(provider.baseUrl);
  } catch {
    return {
      ok: false,
      probed: false,
      outcome: "model-failed",
      reason: ERROR_CODES.INVALID_SCHEMA
    };
  }

  const res = await probeEndpoint({
    baseUrl: provider.baseUrl,
    modelId: tier.model,
    apiKey: provider.apiKey || null,
    timeoutMs,
    maxOutputTokens
  });

  if (res.ok) {
    return {
      ok: true,
      probed: true,
      ms: res.ms,
      status: res.status,
      outcome: "success",
      detail: "passed"
    };
  }

  return {
    ok: false,
    probed: true,
    ms: res.ms,
    status: res.status,
    outcome: res.outcome,
    reason: res.reasonCode || ERROR_CODES.PROBE_MODEL_FAILED
  };
}

/**
 * Legacy-compatible sequential candidate probe helper.
 */
export async function probeCandidates(candidates, providers, opts = {}) {
  const probes = [];
  const skippedPools = new Set();
  for (const tier of candidates) {
    if (tier.pool && skippedPools.has(tier.pool)) {
      continue;
    }
    const live = await probeTier(tier, providers, opts);
    probes.push({ tier: tier.__tier, provider: tier.provider, model: tier.model, ...live });
    if (live.ok) {
      return { tier, probe: live, probes };
    }
    if (live.outcome === "auth-failed" && tier.pool) {
      skippedPools.add(tier.pool);
    }
  }
  return { tier: null, probe: null, probes };
}
