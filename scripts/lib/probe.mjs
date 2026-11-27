/**
 * 独立探活实现（不依赖宿主的 resolve_role_model.mjs）
 * ---------------------------------------------------------------
 * 对某个候选档位发一条最小请求，验证「这条通道现在真的能回话」。
 *
 * 探活必须**快**：不压思考档位时，旗舰模型探一条要几十秒，
 * 探活比真干活还慢就失去意义了。所以统一压到最低思考档位。
 *
 * 探活失败会顺带落进宿主的熔断表（若走宿主代理），下一次解析就能看见冷却状态。
 */

import { getFamily } from "./families.mjs";

/** 探活请求体：最小 prompt + 最低思考档位 + 128 token 上限。 */
function buildBody(tier) {
  const body = {
    model: tier.model,
    messages: [{ role: "user", content: "ok" }],
    max_tokens: 128,
    stream: false
  };
  // 压思考档位；网关不认这个参数时会自动退回不带参数再试一次。
  const family = getFamily(tier.model);
  if (family === "gpt" || family === "glm" || family === "kimi" || family === "deepseek") {
    body.reasoning_effort = "low";
  }
  return body;
}

function isOpenCodeGoBaseUrl(baseUrl) {
  return /opencode\.ai|opencode-go/i.test(baseUrl);
}

/**
 * 对单个档位探活。
 * @param {object} tier        { provider, model }
 * @param {object} providers   providerId → { baseUrl, apiKey }
 * @param {object} [opts]
 * @returns {Promise<{ok:boolean, probed:boolean, ms:number, status?:number, detail?:string, reason?:string}>}
 */
export async function probeTier(tier, providers, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 20000;
  const provider = providers?.[tier.provider];
  if (!provider) {
    return { ok: false, probed: false, reason: `未登记的 provider: ${tier.provider}` };
  }
  if (!provider.baseUrl) {
    return { ok: false, probed: false, reason: `${tier.provider} 没有 baseUrl` };
  }

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const send = async (body, ms) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${provider.apiKey}`,
        // 探活流量打标，便于与真实派发区分
        "x-zcode-probe": "1",
        "x-zcode-agent": "omz-dev-system-probe"
      };
      // OpenCode Go 端点强制要求会话头与自定义 UA
      if (isOpenCodeGoBaseUrl(provider.baseUrl)) {
        headers["x-opencode-session"] = `probe-${tier.provider}-${tier.model}`;
        headers["User-Agent"] = "ZCode/omz-dev-system";
      }
      const res = await fetch(`${provider.baseUrl}/chat/completions`, {
        method: "POST",
        signal: ctl.signal,
        headers,
        body: JSON.stringify(body)
      });
      const text = await res.text();
      return { status: res.status, text };
    } finally {
      clearTimeout(t);
    }
  };

  try {
    let res = await send(buildBody(tier), timeoutMs);
    // 网关不认 reasoning_effort 时退回不带参数再试一次
    if (res.status === 400 && /reasoning_effort|unsupported/i.test(res.text)) {
      const body = buildBody(tier);
      delete body.reasoning_effort;
      res = await send(body, timeoutMs);
    }
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, probed: true, ms: Date.now() - started, status: res.status, detail: "探活通过" };
    }
    return {
      ok: false,
      probed: true,
      ms: Date.now() - started,
      status: res.status,
      reason: `探活失败：HTTP ${res.status} ${String(res.text).slice(0, 160)}`
    };
  } catch (err) {
    const msg = err?.name === "AbortError" ? `探活超时（${timeoutMs}ms）` : String(err?.message || err);
    return { ok: false, probed: true, ms: Date.now() - started, reason: msg };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * 沿候选列表逐档探活，返回第一个真实健康的。
 *
 * @param {Array}  candidates  候选档位数组
 * @param {object} providers
 * @returns {Promise<{tier:object|null, probe:object|null, probes:Array}>}
 */
export async function probeCandidates(candidates, providers, opts = {}) {
  const probes = [];
  for (const tier of candidates) {
    const live = await probeTier(tier, providers, opts);
    probes.push({ tier: tier.__tier, provider: tier.provider, model: tier.model, ...live });
    if (live.ok) {
      return { tier, probe: live, probes };
    }
  }
  return { tier: null, probe: null, probes };
}
