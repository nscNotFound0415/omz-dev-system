/**
 * Host config & local agent lookup helpers for legacy wrappers.
 *
 * Uses unified `ROLE_KEYS` / `roleTiers`.
 * Author-specific fallback paths (e.g. `~/agent-new`) are intentionally removed.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function homeDir() {
  return process.env.HOME || os.homedir() || process.env.USERPROFILE || ".";
}

export const ROLE_KEYS = Object.freeze({
  planner: "planner",
  executor: "executor_pool",
  deep: "deep_pool",
  reviewer: "reviewer"
});

export const ROLES = Object.freeze(["planner", "executor", "deep", "reviewer"]);

export const SKILL_ROOT = path.resolve(__dirname, "../..");

const READ_ONLY_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "View", "Find"]);

function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

function candidateHostRoots() {
  const roots = [];
  if (process.env.OMZ_HOST_ROOT) roots.push(process.env.OMZ_HOST_ROOT);
  roots.push(process.cwd());
  roots.push(homeDir());
  const seen = new Set();
  const out = [];
  for (const r of roots) {
    const resolved = path.resolve(r);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      out.push(resolved);
    }
  }
  return out;
}

export function locateConfig() {
  const explicit = process.env.OMZ_CONFIG;
  if (explicit && exists(explicit)) {
    return {
      configPath: path.resolve(explicit),
      hostRoot: path.resolve(path.dirname(path.dirname(explicit))),
      source: "OMZ_CONFIG"
    };
  }

  const home = path.resolve(homeDir());
  for (const root of candidateHostRoots()) {
    const cfg = path.join(root, ".omz", "config.json");
    if (exists(cfg)) {
      return {
        configPath: cfg,
        hostRoot: root,
        source: root === home || root.startsWith(home + path.sep) ? "home" : "cwd"
      };
    }
  }

  const homeOmz = path.join(home, ".omz", "config.json");
  return {
    configPath: homeOmz,
    hostRoot: null,
    source: "missing"
  };
}

export function loadConfig(configPath) {
  let raw = fs.readFileSync(configPath, "utf-8");
  if (raw.startsWith("\uFEFF")) raw = raw.slice(1);
  return JSON.parse(raw);
}

export function listChains(config) {
  const chains = config?.chains;
  if (!chains || typeof chains !== "object" || Object.keys(chains).length === 0) {
    return [{ name: "core", label: "Legacy Single Chain", note: "", legacy: true }];
  }
  return Object.entries(chains).map(([name, chain]) => ({
    name,
    label: chain?.label || name,
    note: chain?.note || "",
    legacy: false
  }));
}

export function activeChainName(config, env = process.env) {
  const override = String(env?.OMZ_CHAIN || "").trim();
  if (override) return override;
  const declared = String(config?.activeChain || "").trim();
  if (declared) return declared;
  const names = listChains(config).map((c) => c.name);
  return names.includes("core") ? "core" : names[0] || "core";
}

export function activeChainSource(config, env = process.env) {
  if (String(env?.OMZ_CHAIN || "").trim()) return "env";
  if (String(config?.activeChain || "").trim()) return "config";
  return "fallback";
}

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

export function roleTiers(models, role) {
  const configKey = ROLE_KEYS[role] || role;
  const rm = models?.[configKey];
  if (!rm) return [];
  if (Array.isArray(rm)) return rm;
  return [rm.primary, ...(rm.fallbacks || [])].filter(Boolean);
}

export function hostResolverPath(hostRoot) {
  if (!hostRoot) return null;
  const p = path.join(hostRoot, "scripts", "resolve_role_model.mjs");
  return exists(p) ? p : null;
}

export function hostQuotaProbePath(hostRoot) {
  if (!hostRoot) return null;
  const p = path.join(hostRoot, "scripts", "quota_probe.mjs");
  return exists(p) ? p : null;
}

export function locateProviderConfig() {
  const explicit = process.env.OMZ_PROVIDER_CONFIG;
  if (explicit && exists(explicit)) return explicit;
  const home = path.join(homeDir(), ".zcode", "v2", "provider_config.json");
  return exists(home) ? home : null;
}

export function loadProviders(providerConfigPath) {
  if (!providerConfigPath) return {};
  let json;
  try {
    let raw = fs.readFileSync(providerConfigPath, "utf-8");
    if (raw.startsWith("\uFEFF")) raw = raw.slice(1);
    json = JSON.parse(raw);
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

export function agentDirs(hostRoot) {
  const dirs = [];
  const seen = new Set();
  const add = (d) => {
    const resolved = path.resolve(d);
    if (!seen.has(resolved) && exists(resolved)) {
      seen.add(resolved);
      dirs.push(resolved);
    }
  };
  if (hostRoot) add(path.join(hostRoot, ".zcode", "agents"));
  add(path.join(homeDir(), ".zcode", "agents"));
  return dirs;
}

function extractFrontmatter(content) {
  if (typeof content !== "string") return null;
  let source = content;
  if (source.startsWith("\uFEFF")) source = source.slice(1);
  const open = /^---[ \t]*\r?\n/.exec(source);
  if (!open) return null;
  const rest = source.slice(open[0].length);
  const close = /(?:^|\r?\n)---[ \t]*(?:\r?\n|$)/.exec(rest);
  if (!close) return null;
  return rest.slice(0, close.index);
}

export function findAgentModel(agentName, dirs) {
  for (const dir of dirs) {
    const file = path.join(dir, `${agentName}.md`);
    if (!exists(file)) continue;
    try {
      const fm = extractFrontmatter(fs.readFileSync(file, "utf-8"));
      if (!fm) continue;
      const match = fm.match(/^model:\s*([^\r\n]+)/m);
      if (match) return match[1].trim();
    } catch {
      continue;
    }
  }
  return null;
}

function parseToolsFromContent(content) {
  const fm = extractFrontmatter(content) ?? content;
  const inline = fm.match(/^tools:\s*\[([^\]]*)\]/m);
  if (inline) {
    return inline[1].split(",").map((t) => t.trim()).filter(Boolean);
  }
  const listMatch = fm.match(/^tools:\s*\r?\n((?:[ \t]*-[ \t]*[^\r\n]+\r?\n?)+)/m);
  if (listMatch) {
    return listMatch[1]
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*-\s*/, "").trim())
      .filter(Boolean);
  }
  return [];
}

export function classifyToolsAccess(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return "unknown";
  if (tools.includes("Write") || tools.includes("Edit")) return "write-capable";
  if (tools.includes("Bash")) return "shell-capable";
  for (const t of tools) {
    if (!READ_ONLY_TOOLS.has(t)) return "unknown";
  }
  return "read-declared";
}

/**
 * Parse agent frontmatter tools to determine writability.
 * `Write`/`Edit`/`Bash` -> `true` (Bash can execute shell writes and MUST NOT be treated as read-only);
 * strictly read-only tools -> `false`;
 * missing/empty/unknown -> `null`.
 *
 * @returns {boolean|null}
 */
export function parseWritable(content) {
  const tools = parseToolsFromContent(content);
  const access = classifyToolsAccess(tools);
  if (access === "write-capable" || access === "shell-capable") return true;
  if (access === "read-declared") return false;
  return null;
}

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
      const fm = extractFrontmatter(content);
      if (!fm) continue;
      const modelMatch = fm.match(/^model:\s*([^\r\n]+)/m);
      const tools = parseToolsFromContent(content);
      const declaredAccess = classifyToolsAccess(tools);
      seen.add(agentName);
      out.push({
        name: agentName,
        model: modelMatch ? modelMatch[1].trim() : null,
        tools,
        declaredAccess,
        writable: parseWritable(content)
      });
    }
  }
  return out;
}

export async function importModule(absPath) {
  return import(pathToFileURL(absPath).href);
}
