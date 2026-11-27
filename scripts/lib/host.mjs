/**
 * 宿主环境发现与静态链读取
 * ---------------------------------------------------------------
 * 本技能可以**独立运行**：只要有一份 `.omz/config.json` 形式的静态角色链配置，
 * 就能自行解析与实探，不依赖任何特定私有仓库。
 *
 * 发现顺序（先命中先用）：
 *   1. `$OMZ_CONFIG`            —— 直接指向 config.json
 *   2. `$OMZ_HOST_ROOT`         —— 指向宿主仓库根（其下有 `.omz/config.json`）
 *   3. `$PWD/.omz/config.json`  —— 当前目录
 *   4. `~/.omz/config.json`     —— 用户级
 *   5. `~/agent-new/.omz/config.json`
 *
 * 若需要复用宿主已有的 `resolve_role_model.mjs`（带额度探针与熔断感知），
 * 再探测 `$OMZ_HOST_ROOT/scripts/resolve_role_model.mjs`。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 角色名 → 配置里的链键。注意 executor/deep 的键与角色名不一致。 */
/** 用户主目录（跨平台）。 */
function homeDir() {
  return process.env.HOME || os.homedir() || process.env.USERPROFILE || ".";
}

export const ROLE_KEYS = {
  planner: "planner",
  executor: "executor_pool",
  deep: "deep_pool",
  reviewer: "reviewer"
};

export const ROLES = ["planner", "executor", "deep", "reviewer"];

/** 技能自身的仓库根（<skill>/scripts/lib → <skill>）。 */
export const SKILL_ROOT = path.resolve(__dirname, "../..");

function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

/** 候选的宿主仓库根。 */
function candidateHostRoots() {
  const home = homeDir();
  const roots = [];
  if (process.env.OMZ_HOST_ROOT) roots.push(process.env.OMZ_HOST_ROOT);
  roots.push(process.cwd());
  roots.push(home);
  roots.push(path.join(home, "agent-new"));
  return roots.map((r) => path.resolve(r));
}

/**
 * 定位静态链配置文件。
 * @returns {{configPath: string, hostRoot: string|null, source: string}}
 */
export function locateConfig() {
  const explicit = process.env.OMZ_CONFIG;
  if (explicit && exists(explicit)) {
    return {
      configPath: path.resolve(explicit),
      hostRoot: path.resolve(path.dirname(path.dirname(explicit))),
      source: "OMZ_CONFIG"
    };
  }

  for (const root of candidateHostRoots()) {
    const cfg = path.join(root, ".omz", "config.json");
    if (exists(cfg)) {
      return { configPath: cfg, hostRoot: root, source: root.startsWith(homeDir()) ? "home" : "cwd" };
    }
  }

  // 兜底：把 ~/.omz 当作 hostRoot（配置可能直接在 ~/.omz/config.json）
  const homeOmz = path.join(homeDir(), ".omz", "config.json");
  return {
    configPath: exists(homeOmz) ? homeOmz : path.join(homeDir(), ".omz", "config.json"),
    hostRoot: null,
    source: "missing"
  };
}

/** 读配置。文件缺失或 JSON 坏了直接抛 —— 静默回落成空链比报错更糟。 */
export function loadConfig(configPath) {
  const raw = fs.readFileSync(configPath, "utf-8");
  return JSON.parse(raw);
}

/** 配置里有哪些套链。旧格式（无 chains 键）回落成唯一一套 core。 */
export function listChains(config) {
  const chains = config?.chains;
  if (!chains || typeof chains !== "object" || Object.keys(chains).length === 0) {
    return [{ name: "core", label: "旧格式单链", note: "", legacy: true }];
  }
  return Object.entries(chains).map(([name, chain]) => ({
    name,
    label: chain?.label || name,
    note: chain?.note || "",
    legacy: false
  }));
}

/**
 * 当前生效链名。
 * 优先级：$OMZ_CHAIN > config.activeChain > 首套链 > core
 */
export function activeChainName(config, env = process.env) {
  const override = String(env?.OMZ_CHAIN || "").trim();
  if (override) return override;
  const declared = String(config?.activeChain || "").trim();
  if (declared) return declared;
  const names = listChains(config).map((c) => c.name);
  return names.includes("core") ? "core" : names[0] || "core";
}

/** 生效链来源，用于在输出里如实标注。 */
export function activeChainSource(config, env = process.env) {
  if (String(env?.OMZ_CHAIN || "").trim()) return "env";
  if (String(config?.activeChain || "").trim()) return "config";
  return "fallback";
}

/** 取一套链的四角色模型表。 */
export function chainModels(config, name) {
  const chains = config?.chains;
  const key = name || activeChainName(config);
  if (chains && typeof chains === "object" && chains[key]?.models) {
    return chains[key].models;
  }
  if (!chains || Object.keys(chains).length === 0) {
    return config?.models || {};
  }
  return {};
}

/**
 * 某角色在某套链里的完整档位定义（按 tier 序号排列）。
 *
 * 关键：配置键与角色名**不完全一致** —— `executor` → `executor_pool`、
 * `deep` → `deep_pool`。必须走 ROLE_KEYS 映射，否则取到空数组，
 * 身份回填会静默失效。
 */
export function roleTiers(models, role) {
  const configKey = ROLE_KEYS[role] || role;
  const rm = models?.[configKey];
  if (!rm) return [];
  if (Array.isArray(rm)) return rm;
  return [rm.primary, ...(rm.fallbacks || [])].filter(Boolean);
}

/** 宿主是否提供了带额度/熔断感知的解析器。 */
export function hostResolverPath(hostRoot) {
  if (!hostRoot) return null;
  const p = path.join(hostRoot, "scripts", "resolve_role_model.mjs");
  return exists(p) ? p : null;
}

/** 宿主是否提供了额度探针。 */
export function hostQuotaProbePath(hostRoot) {
  if (!hostRoot) return null;
  const p = path.join(hostRoot, "scripts", "quota_probe.mjs");
  return exists(p) ? p : null;
}

/**
 * 定位 provider 端点与密钥配置（用于独立探活）。
 * 默认读 `~/.zcode/v2/provider_config.json`；可用 `$OMZ_PROVIDER_CONFIG` 覆盖。
 *
 * 注意：该文件含 API 密钥，**绝不会**被提交进本仓库，只在运行时读取。
 */
export function locateProviderConfig() {
  const explicit = process.env.OMZ_PROVIDER_CONFIG;
  if (explicit && exists(explicit)) return explicit;
  const home = path.join(homeDir(), ".zcode", "v2", "provider_config.json");
  return exists(home) ? home : null;
}

/**
 * 解析 provider 配置，返回 providerId → {baseUrl, apiKey} 映射。
 *
 * provider_config.json 的结构在不同版本里有三种形态，这里全部兼容：
 *   config.providerConfigRules                              → 数组
 *   config.providerConfigRules.providerRules                → 数组
 *   config.providerConfigRules.providerRules                → 对象（按 id 索引）
 *
 * 注意：该文件含 API 密钥，**不会**被提交进本仓库，只在运行时读取。
 */
export function loadProviders(providerConfigPath) {
  if (!providerConfigPath) return {};
  let json;
  try {
    json = JSON.parse(fs.readFileSync(providerConfigPath, "utf-8"));
  } catch {
    return {};
  }

  let rules = json?.config?.providerConfigRules;
  if (rules && !Array.isArray(rules)) {
    rules = rules.providerRules ?? rules;
  }
  if (rules && !Array.isArray(rules)) {
    rules = Object.values(rules);
  }
  if (!Array.isArray(rules)) return {};

  const out = {};
  for (const rule of rules) {
    if (!rule) continue;
    const id = rule.providerId || rule.id;
    if (!id) continue;
    const api = rule.config?.api || {};
    const access = rule.config?.access || {};
    out[id] = {
      baseUrl: String(api.baseUrl || "").replace(/\/+$/, ""),
      apiKey: access.apiKey || "",
      providerName: rule.providerName || id
    };
  }
  return out;
}

/** agent 定义目录（用户级 + 项目级）。 */
export function agentDirs(hostRoot) {
  const dirs = [path.join(homeDir(), ".zcode", "agents")];
  if (hostRoot) dirs.push(path.join(hostRoot, ".zcode", "agents"));
  return dirs.filter(exists);
}

/** 读某个 agent 文件的 frontmatter model 字段。 */
export function findAgentModel(agentName, dirs) {
  for (const dir of dirs) {
    const file = path.join(dir, `${agentName}.md`);
    if (!exists(file)) continue;
    const content = fs.readFileSync(file, "utf-8");
    const match = content.match(/^model:\s*([^\r\n]+)/m);
    if (match) return match[1].trim();
  }
  return null;
}

/**
 * 解析 agent frontmatter 里的 tools 字段，判断它是否可写。
 * 两种写法都要认：
 *   tools: [Read, Bash, Write]        （行内数组）
 *   tools:\n  - Read\n  - Bash\n  - Write   （YAML 列表）
 *
 * @returns {boolean|null} true=可写，false=只读，null=未声明
 */
export function parseWritable(content) {
  const inline = content.match(/^tools:\s*\[([^\]]*)\]/m);
  if (inline) {
    const tools = inline[1].split(",").map((t) => t.trim()).filter(Boolean);
    if (tools.length > 0) return tools.includes("Write") || tools.includes("Edit");
  }
  const listMatch = content.match(/^tools:\s*\n((?:\s*-\s*[^\n]+\n?)+)/m);
  if (listMatch) {
    const tools = listMatch[1]
      .split("\n")
      .map((l) => l.replace(/^\s*-\s*/, "").trim())
      .filter(Boolean);
    if (tools.length > 0) return tools.includes("Write") || tools.includes("Edit");
  }
  return null;
}

/** 列出某个 agent 目录下的全部 agent 名及其模型与可写性。 */
export function listAgents(dirs) {
  const out = [];
  const seen = new Set();
  for (const dir of dirs) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!name.endsWith(".md")) continue;
      const agentName = name.replace(/\.md$/, "");
      if (seen.has(agentName)) continue;
      const file = path.join(dir, name);
      let content = "";
      try {
        content = fs.readFileSync(file, "utf-8");
      } catch {
        continue;
      }
      const modelMatch = content.match(/^model:\s*([^\r\n]+)/m);
      seen.add(agentName);
      out.push({
        name: agentName,
        model: modelMatch ? modelMatch[1].trim() : null,
        writable: parseWritable(content)
      });
    }
  }
  return out;
}

/** 动态 import 一个绝对路径的 ESM 模块。 */
export async function importModule(absPath) {
  return import(pathToFileURL(absPath).href);
}
