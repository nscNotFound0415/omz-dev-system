#!/usr/bin/env node
/**
 * 独立模式（standalone）的离线确定性测试
 * ---------------------------------------------------------------
 * 本测试**不联网、不需要任何密钥**：它启动一个本地假上游（mock provider），
 * 用一份最小静态链配置驱动解析器，验证：
 *
 *   1. 逐档实探：假上游对第 0 档返回 429，第 1 档返回 200 → 解析器应顺延到第 1 档；
 *   2. 非同源过滤：排除名单在**实探之前**生效，被排除的档位根本不会收到请求；
 *   3. 身份回填：最终 JSON 的 provider/model/gateway/desc 与选中档位一致；
 *   4. 失败语义：全部档位都失败时，退出码为 1 而不是 0。
 *
 * 跑法：node scripts/test_standalone.mjs
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import http from "node:http";
import process from "node:process";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const RESOLVE = path.join(SCRIPT_DIR, "resolve_role.mjs");

let pass = 0;
let fail = 0;
const ok = (m) => { console.log(`PASS  ${m}`); pass++; };
const bad = (m) => { console.log(`FAIL  ${m}`); fail++; };

/** 收到请求就记下来，用于断言"被排除的档位根本没被请求"。 */
const requested = [];

/**
 * 启动假上游：
 *   - 模型 `gpt-6.2-sol`   → 429（模拟额度耗尽）
 *   - 模型 `claude-haiku-5-5` → 200（健康）
 */
function startMockProvider() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        let model = "";
        try { model = JSON.parse(body || "{}").model || ""; } catch { /* ignore */ }
        requested.push({ path: req.url, model });
        if (model.includes("gpt")) {
          res.writeHead(429, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "mock quota exhausted" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          id: "mock",
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
        }));
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port, baseUrl: `http://127.0.0.1:${port}/v1` });
    });
  });
}

/** 写一份最小静态链配置。 */
function writeFixtureConfig(dir, baseUrl) {
  const cfg = {
    schemaVersion: 2,
    activeChain: "test",
    chains: {
      test: {
        label: "测试链",
        models: {
          reviewer: {
            primary: {
              provider: "mock-a",
              model: "gpt-6.2-sol",
              pool: "pool_a",
              thoughtLevel: "high",
              desc: "首选：模拟额度耗尽的档位"
            },
            fallbacks: [
              {
                provider: "mock-b",
                model: "claude-haiku-5-5",
                pool: "pool_b",
                thoughtLevel: "high",
                desc: "备选 1：模拟健康的 Claude 档位"
              }
            ]
          },
          planner: {
            primary: {
              provider: "mock-b",
              model: "claude-haiku-5-5",
              pool: "pool_b",
              thoughtLevel: "high",
              desc: "规划首选"
            },
            fallbacks: []
          },
          executor_pool: [
            {
              provider: "mock-b",
              model: "claude-haiku-5-5",
              pool: "pool_b",
              thoughtLevel: "high",
              desc: "工蜂首选"
            }
          ],
          deep_pool: [
            {
              provider: "mock-b",
              model: "claude-haiku-5-5",
              pool: "pool_b",
              thoughtLevel: "high",
              desc: "深度首选"
            }
          ]
        }
      }
    }
  };
  const omzDir = path.join(dir, ".omz");
  fs.mkdirSync(omzDir, { recursive: true });
  fs.writeFileSync(path.join(omzDir, "config.json"), JSON.stringify(cfg, null, 2), "utf-8");

  const providers = {
    schemaVersion: 1,
    config: {
      providerConfigRules: {
        providerRules: [
          {
            providerId: "mock-a",
            providerName: "Mock A",
            config: { access: { type: "api-key", apiKey: "mock-key-a" }, api: { baseUrl } }
          },
          {
            providerId: "mock-b",
            providerName: "Mock B",
            config: { access: { type: "api-key", apiKey: "mock-key-b" }, api: { baseUrl } }
          }
        ]
      }
    }
  };
  const providerPath = path.join(dir, "provider_config.json");
  fs.writeFileSync(providerPath, JSON.stringify(providers, null, 2), "utf-8");
  return { configPath: path.join(omzDir, "config.json"), providerPath };
}

/**
 * 以异步方式调用解析器。
 * 必须异步：假上游 HTTP server 跑在当前进程里，若用同步 spawn 会阻塞事件循环，
 * 连接根本进不来，表现为探活超时 —— 那不是被测代码的缺陷，是测试写法的问题。
 */
async function runResolve(env, args) {
  try {
    const { stdout } = await execFileAsync("node", [RESOLVE, ...args], {
      encoding: "utf-8",
      env: { ...process.env, ...env }
    });
    return { code: 0, out: stdout };
  } catch (err) {
    return { code: err.code ?? err.status ?? 1, out: err.stdout || "", err: err.stderr || "" };
  }
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omz-standalone-test-"));
  const mock = await startMockProvider();
  const { configPath, providerPath } = writeFixtureConfig(tmp, mock.baseUrl);
  const env = {
    OMZ_CONFIG: configPath,
    OMZ_PROVIDER_CONFIG: providerPath,
    // 避免解析器找到宿主的 resolve_role_model.mjs，强制走 standalone 分支
    OMZ_HOST_ROOT: tmp
  };

  try {
    /* --- 1. 逐档实探 + 顺延 --- */
    requested.length = 0;
    const r1 = await runResolve(env, ["reviewer", "--json"]);
    if (r1.code !== 0) {
      bad(`reviewer 解析失败，退出码 ${r1.code}: ${r1.err}`);
    } else {
      const j = JSON.parse(r1.out);
      if (j.mode === "standalone") ok("无宿主运行时时自动进入 standalone 模式");
      else bad(`模式错误: ${j.mode}`);
      if (j.tier === 1) ok("第 0 档 429 后自动顺延到第 1 档");
      else bad(`未顺延，tier=${j.tier}`);
      if (j.model === "claude-haiku-5-5") ok("选中模型为健康的 claude-haiku-5-5");
      else bad(`选中模型错误: ${j.model}`);
      if (j.gateway === "mock-b") ok("gateway 由 provider 推导（mock-b）");
      else bad(`gateway 错配: ${j.gateway}`);
      if (j.desc === "备选 1：模拟健康的 Claude 档位") ok("desc 回填自配置原始定义");
      else bad(`desc 错配: ${j.desc}`);
      if (j.probe?.ok === true) ok("最终档位带实探通过证据");
      else bad("最终档位缺少实探证据");
      const models = requested.map((r) => r.model);
      if (models[0] === "gpt-6.2-sol" && models[1] === "claude-haiku-5-5") {
        ok("实探顺序为链上顺序（第 0 档先试，再试第 1 档）");
      } else {
        bad(`实探顺序异常: ${JSON.stringify(models)}`);
      }
    }

    /* --- 2. 非同源过滤在实探之前生效 --- */
    requested.length = 0;
    const r2 = await runResolve(env, ["reviewer", "--against", "gpt-6.2-sol", "--json"]);
    if (r2.code !== 0) {
      bad(`非同源解析失败，退出码 ${r2.code}: ${r2.err}`);
    } else {
      const j = JSON.parse(r2.out);
      if (j.model === "claude-haiku-5-5") ok("非同源过滤后选中非同族模型");
      else bad(`非同源过滤失效，选中 ${j.model}`);
      const models = requested.map((r) => r.model);
      if (!models.some((m) => m.includes("gpt"))) ok("被排除的同族档位根本没收到探活请求");
      else bad(`同族档位仍被探活: ${JSON.stringify(models)}`);
      if (Array.isArray(j.excluded_model_prefixes) && j.excluded_model_prefixes.length === 1) {
        ok("排除名单只含同族具体模型（未屏蔽整个 provider）");
      } else {
        bad(`排除名单异常: ${JSON.stringify(j.excluded_model_prefixes)}`);
      }
    }

    /* --- 3. 打印过滤口径（离线，不发请求） --- */
    requested.length = 0;
    const r3 = await runResolve(env, ["reviewer", "--against", "gpt-6.2-sol", "--print-exclusions"]);
    if (r3.code === 0 && requested.length === 0) {
      const j = JSON.parse(r3.out);
      if (j.executorFamily === "gpt" && j.reviewerCandidates.length === 2) {
        ok("--print-exclusions 离线输出过滤口径");
      } else {
        bad(`过滤口径输出异常: ${JSON.stringify(j).slice(0, 200)}`);
      }
    } else {
      bad(`--print-exclusions 失败，退出码 ${r3.code}`);
    }

    /* --- 4. 全档位失败 → 退出码 1 --- */
    const failEnv = { ...env };
    const brokenProviders = {
      schemaVersion: 1,
      config: {
        providerConfigRules: {
          providerRules: [
            {
              providerId: "mock-a",
              providerName: "Mock A",
              config: { access: { type: "api-key", apiKey: "k" }, api: { baseUrl: "http://127.0.0.1:1/v1" } }
            },
            {
              providerId: "mock-b",
              providerName: "Mock B",
              config: { access: { type: "api-key", apiKey: "k" }, api: { baseUrl: "http://127.0.0.1:1/v1" } }
            }
          ]
        }
      }
    };
    const brokenPath = path.join(tmp, "provider_broken.json");
    fs.writeFileSync(brokenPath, JSON.stringify(brokenProviders, null, 2), "utf-8");
    failEnv.OMZ_PROVIDER_CONFIG = brokenPath;
    const r4 = await runResolve(failEnv, ["reviewer", "--json"]);
    if (r4.code === 1) ok("全部档位实探失败时退出码为 1");
    else bad(`失败语义错误，退出码 ${r4.code}（应为 1）`);

    /* --- 5. 参数拒绝 --- */
    const bad1 = await runResolve(env, ["reviewer", "--against"]);
    const bad2 = await runResolve(env, ["reviewer", "--against", ""]);
    const bad3 = await runResolve(env, ["reviewer", "--against", "no-such-agent-xyz"]);
    const bad4 = await runResolve(env, ["auditor"]);
    if (bad1.code === 1 && bad2.code === 1 && bad3.code === 1 && bad4.code === 1) {
      ok("非法参数与未知执行侧身份一律非零退出");
    } else {
      bad(`参数拒绝失效: ${bad1.code}/${bad2.code}/${bad3.code}/${bad4.code}`);
    }
  } finally {
    mock.server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log("================================================");
  console.log(`SUMMARY: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
