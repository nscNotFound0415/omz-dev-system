import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  ContractError,
  ERROR_CODES,
  VALID_ROLES,
  sha256Hex,
  parseDocument,
  validate
} from "../routing_contract.mjs";

export const DEFAULT_LIMITS = Object.freeze({
  maxFileBytes: 1024 * 1024, // 1 MiB
  maxFrontmatterBytes: 64 * 1024, // 64 KiB
  maxFiles: 10000
});

const VALID_ROLE_SET = new Set(VALID_ROLES);
const READ_ONLY_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "View", "Find"]);
const HOST_CONVENTION_PREFIXES = Object.freeze([
  ["omz-planner", ["planner"]],
  ["openspec-planner", ["planner"]],
  ["omz-reviewer", ["reviewer"]],
  ["openspec-reviewer", ["reviewer"]],
  ["omz-executor", ["executor"]],
  ["openspec-executor", ["executor", "deep"]],
  ["omz-deep", ["deep"]],
  ["omz-junior", ["executor", "deep"]]
]);

export class DiscoveryError extends ContractError {
  constructor(
    code,
    message,
    {
      field = null,
      subjectRef = null,
      severity = "error",
      exitCode = 5,
      diagnostics = [],
      partialInventory = null
    } = {}
  ) {
    super(code, message, { field, subjectRef, severity });
    this.name = "DiscoveryError";
    this.exitCode = exitCode;
    this.diagnostics = diagnostics;
    this.partialInventory = partialInventory;
  }
}

function createDefaultIo() {
  return {
    lstatSync: fs.lstatSync,
    statSync: fs.statSync,
    realpathSync: fs.realpathSync,
    readlinkSync: fs.readlinkSync,
    readdirSync: fs.readdirSync,
    readFileSync: fs.readFileSync,
    openSync: fs.openSync,
    fstatSync: fs.fstatSync,
    readSync: fs.readSync,
    closeSync: fs.closeSync,
    homedir: os.homedir
  };
}

function resolveIo(io) {
  const def = createDefaultIo();
  if (!io) return def;
  const hasCustomFs =
    typeof io.statSync === "function" ||
    typeof io.readdirSync === "function" ||
    typeof io.readFileSync === "function";
  const customReadOnly =
    typeof io.readFileSync === "function" &&
    io.readFileSync !== fs.readFileSync &&
    (!io.openSync || io.openSync === fs.openSync);
  return {
    lstatSync: io.lstatSync || io.statSync || def.lstatSync,
    statSync: io.statSync || def.statSync,
    realpathSync: io.realpathSync || (hasCustomFs ? (p) => p : def.realpathSync),
    readlinkSync: io.readlinkSync || (hasCustomFs ? null : def.readlinkSync),
    readdirSync: io.readdirSync || def.readdirSync,
    readFileSync: io.readFileSync || def.readFileSync,
    openSync: customReadOnly ? null : io.openSync || (hasCustomFs ? null : def.openSync),
    fstatSync: customReadOnly ? null : io.fstatSync || (hasCustomFs ? null : def.fstatSync),
    readSync: customReadOnly ? null : io.readSync || (hasCustomFs ? null : def.readSync),
    closeSync: customReadOnly ? null : io.closeSync || (hasCustomFs ? null : def.closeSync),
    homedir: io.homedir || def.homedir,
    caseInsensitive: Boolean(io.caseInsensitive),
    // 显式路径语义（"win32" | "posix"）；虚拟文件系统测试用它让行为跨宿主平台确定。
    pathStyle: io.pathStyle === "win32" || io.pathStyle === "posix" ? io.pathStyle : null
  };
}

function isWindowsStylePath(p) {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\");
}

function joinOsPath(base, segment, isWin) {
  return isWin ? path.win32.join(base, segment) : path.posix.join(base, segment);
}

function resolveOsPath(base, target, isWin) {
  return isWin ? path.win32.resolve(base, target) : path.posix.resolve(base, target);
}

function normalizePathForCheck(p, isWin) {
  if (isWin) {
    return path.win32.normalize(p).toLowerCase().normalize("NFC");
  }
  return path.posix.normalize(p).normalize("NFC");
}

function isPathInsideRoot(targetReal, rootReal, isWin) {
  const normRoot = normalizePathForCheck(rootReal, isWin);
  const normTarget = normalizePathForCheck(targetReal, isWin);
  const mod = isWin ? path.win32 : path.posix;
  const rel = mod.relative(normRoot, normTarget);
  return rel === "" || (!rel.startsWith("..") && !mod.isAbsolute(rel));
}

function compareUtf8Bytes(a, b) {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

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

function toSafeNfc(value) {
  if (typeof value !== "string" || !isWellFormedUnicode(value)) {
    return null;
  }
  return value.normalize("NFC");
}

function isSafeDiagnosticSubjectRef(str) {
  if (typeof str !== "string" || str.length === 0) return false;
  if (!isWellFormedUnicode(str) || str !== str.normalize("NFC")) return false;
  if (
    /[\s\x00-\x1f\x7f]/.test(str) ||
    str.startsWith("/") ||
    /^[A-Za-z]:[\\/]/.test(str) ||
    str.includes("\\") ||
    str.includes("://") ||
    str.includes("@") ||
    /[{}[\]<>?=;"'`]/.test(str) ||
    /^(Error|TypeError|SyntaxError|RangeError|ReferenceError):/i.test(str) ||
    /^(Bearer|Basic|api[_-]?key)/i.test(str)
  ) {
    return false;
  }
  return true;
}

function safeSubjectRef(raw) {
  const nfc = toSafeNfc(raw);
  if (nfc && isSafeDiagnosticSubjectRef(nfc)) {
    return nfc;
  }
  if (typeof raw === "string" && raw.length > 0) {
    const h = sha256Hex(Buffer.from(raw, "utf8")).slice(0, 12);
    return `ref-${h}`;
  }
  return null;
}

export function classifyDeclaredAccess(tools) {
  if (!Array.isArray(tools) || tools.length === 0) {
    return "unknown";
  }
  if (tools.includes("Write") || tools.includes("Edit")) {
    return "write-capable";
  }
  if (tools.includes("Bash")) {
    return "shell-capable";
  }
  for (const t of tools) {
    if (!READ_ONLY_TOOLS.has(t)) {
      return "unknown";
    }
  }
  return "read-declared";
}

export function suggestRolesByHostConvention(name) {
  const nfc = toSafeNfc(name);
  if (!nfc) {
    return { roles: [], roleSource: "unknown" };
  }
  for (const [prefix, roles] of HOST_CONVENTION_PREFIXES) {
    if (nfc === prefix || nfc.startsWith(`${prefix}-`)) {
      return { roles: [...roles], roleSource: "host-convention" };
    }
  }
  return { roles: [], roleSource: "unknown" };
}

function unquoteScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "";
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if (first === '"' || first === "'") {
    if (trimmed.length < 2 || last !== first) {
      throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Unterminated quoted scalar");
    }
    const inner = trimmed.slice(1, -1);
    if (first === '"') {
      return inner.replace(/\\(["\\ntr])/g, (_, ch) => {
        if (ch === "n") return "\n";
        if (ch === "t") return "\t";
        if (ch === "r") return "\r";
        return ch;
      });
    }
    return inner.replace(/''/g, "'");
  }
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Invalid scalar value");
  }
  return trimmed;
}

function parseInlineArray(raw) {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
    throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Malformed inline array");
  }
  const inner = trimmed.slice(1, -1).trim();
  if (inner.length === 0) return [];
  const items = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (ch === quote && inner[i - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "[" || ch === "]" || ch === "{" || ch === "}") {
      throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Nested brackets not allowed");
    }
    if (ch === ",") {
      const val = unquoteScalar(cur);
      if (val.length === 0) {
        throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Empty element in inline array");
      }
      items.push(val);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (quote) {
    throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Unterminated quote in inline array");
  }
  const lastVal = unquoteScalar(cur);
  if (lastVal.length === 0) {
    throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Trailing comma in inline array");
  }
  items.push(lastVal);
  return items;
}

export function parseAgentFrontmatter(text, maxFrontmatterBytes = DEFAULT_LIMITS.maxFrontmatterBytes) {
  if (typeof text !== "string") {
    throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Expected string content");
  }
  let source = text;
  if (source.startsWith("\uFEFF")) {
    source = source.slice(1);
  }
  const openMatch = /^---[ \t]*\r?\n/.exec(source);
  if (!openMatch) {
    throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Missing opening frontmatter");
  }
  const afterOpen = openMatch[0].length;
  const rest = source.slice(afterOpen);
  const closeMatch = /(?:^|\r?\n)---[ \t]*(?:\r?\n|$)/.exec(rest);
  if (!closeMatch) {
    if (Buffer.byteLength(rest, "utf8") > maxFrontmatterBytes) {
      throw new ContractError(ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED, "Frontmatter exceeds byte limit");
    }
    throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Missing closing frontmatter");
  }
  const fmBody = rest.slice(0, closeMatch.index);
  if (Buffer.byteLength(fmBody, "utf8") > maxFrontmatterBytes) {
    throw new ContractError(ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED, "Frontmatter exceeds byte limit");
  }

  const lines = fmBody.length === 0 ? [] : fmBody.split(/\r?\n/);
  const fields = new Map();
  let currentListKey = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }
    if (/^[ \t]+-\s*/.test(rawLine) || (/^-\s+/.test(rawLine) && currentListKey !== null)) {
      if (currentListKey === null) {
        throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Unexpected YAML list item");
      }
      const itemRaw = rawLine.replace(/^\s*-\s*/, "");
      if (itemRaw.trim().length === 0) {
        throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Empty YAML list item");
      }
      const val = unquoteScalar(itemRaw);
      const list = fields.get(currentListKey);
      list.push(val);
      continue;
    }

    if (/^[ \t]/.test(rawLine)) {
      throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Unexpected indented line");
    }

    currentListKey = null;
    const colonIdx = rawLine.indexOf(":");
    if (colonIdx <= 0) {
      throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Malformed frontmatter line");
    }
    const rawKey = rawLine.slice(0, colonIdx).trim();
    if (!/^[A-Za-z0-9_.-]+$/.test(rawKey)) {
      throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Invalid frontmatter key");
    }
    const nfcKey = toSafeNfc(rawKey);
    if (!nfcKey) {
      throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Invalid unicode in frontmatter key");
    }
    if (fields.has(nfcKey)) {
      throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Duplicate frontmatter key");
    }

    const rawVal = rawLine.slice(colonIdx + 1).trim();
    if (rawVal === "") {
      const list = [];
      fields.set(nfcKey, list);
      currentListKey = nfcKey;
    } else if (rawVal.startsWith("[")) {
      fields.set(nfcKey, parseInlineArray(rawVal));
    } else {
      fields.set(nfcKey, unquoteScalar(rawVal));
    }
  }

  let hasExplicitName = false;
  let name = null;
  if (fields.has("name")) {
    hasExplicitName = true;
    const rawName = fields.get("name");
    if (typeof rawName !== "string" || rawName.trim().length === 0) {
      throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Invalid agent name");
    }
    name = toSafeNfc(rawName.trim());
    if (!name) {
      throw new ContractError(ERROR_CODES.AGENT_METADATA_INVALID, "Invalid unicode in agent name");
    }
  }

  let hasModel = false;
  let model = null;
  if (fields.has("model")) {
    hasModel = true;
    const rawModel = fields.get("model");
    if (typeof rawModel === "string") {
      model = rawModel.trim();
    } else {
      model = "";
    }
  }

  let hasTools = false;
  let tools = [];
  if (fields.has("tools")) {
    hasTools = true;
    const rawTools = fields.get("tools");
    if (Array.isArray(rawTools)) {
      tools = rawTools.map((t) => toSafeNfc(String(t).trim())).filter(Boolean);
    } else if (typeof rawTools === "string" && rawTools.trim().length > 0) {
      const nfcTool = toSafeNfc(rawTools.trim());
      if (nfcTool) tools = [nfcTool];
    }
  }

  let hasExplicitRoles = false;
  let roles = [];
  let rolesInvalid = false;
  if (fields.has("roles")) {
    hasExplicitRoles = true;
    const rawRoles = fields.get("roles");
    if (Array.isArray(rawRoles)) {
      for (const r of rawRoles) {
        const nfcR = toSafeNfc(String(r).trim());
        if (!nfcR || !VALID_ROLE_SET.has(nfcR)) {
          rolesInvalid = true;
        } else if (!roles.includes(nfcR)) {
          roles.push(nfcR);
        }
      }
    } else {
      rolesInvalid = true;
    }
  }

  return {
    hasExplicitName,
    name,
    hasModel,
    model,
    hasTools,
    tools,
    hasExplicitRoles,
    roles,
    rolesInvalid
  };
}

function readBoundedUtf8(filePath, maxBytes, io) {
  if (typeof io.openSync === "function" && typeof io.readSync === "function" && typeof io.closeSync === "function") {
    const fd = io.openSync(filePath, "r");
    try {
      if (typeof io.fstatSync === "function") {
        const fst = io.fstatSync(fd);
        if (fst.size > maxBytes) {
          throw new ContractError(ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED, "File exceeds max size");
        }
      }
      const chunks = [];
      let total = 0;
      const chunkSize = 64 * 1024;
      while (true) {
        const buf = Buffer.allocUnsafe(Math.min(chunkSize, maxBytes - total + 1));
        const bytesRead = io.readSync(fd, buf, 0, buf.length, null);
        if (bytesRead === 0) break;
        total += bytesRead;
        if (total > maxBytes) {
          throw new ContractError(ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED, "File exceeds max size");
        }
        chunks.push(buf.subarray(0, bytesRead));
      }
      return Buffer.concat(chunks, total).toString("utf8");
    } finally {
      io.closeSync(fd);
    }
  }

  const st = io.statSync(filePath);
  if (st.size > maxBytes) {
    throw new ContractError(ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED, "File exceeds max size");
  }
  const content = io.readFileSync(filePath, "utf8");
  if (Buffer.byteLength(content, "utf8") > maxBytes) {
    throw new ContractError(ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED, "File exceeds max size");
  }
  return content;
}

function checkContainment(targetPath, rootReal, isWin, io) {
  let lstat = null;
  try {
    lstat = io.lstatSync(targetPath);
  } catch (err) {
    return { exists: false, lstat: null, realPath: null, error: err };
  }

  let realPath;
  try {
    realPath = io.realpathSync(targetPath);
  } catch (err) {
    if (lstat && typeof lstat.isSymbolicLink === "function" && lstat.isSymbolicLink() && typeof io.readlinkSync === "function") {
      try {
        const linkTarget = io.readlinkSync(targetPath);
        const mod = isWin ? path.win32 : path.posix;
        const resolved = resolveOsPath(mod.dirname(targetPath), linkTarget, isWin);
        if (!isPathInsideRoot(resolved, rootReal, isWin)) {
          throw new DiscoveryError(ERROR_CODES.PATH_OUTSIDE_ROOT, "Symlink target escapes root", {
            exitCode: 5
          });
        }
      } catch (inner) {
        if (inner instanceof DiscoveryError) throw inner;
      }
    }
    return { exists: true, lstat, realPath: null, error: err };
  }

  if (!isPathInsideRoot(realPath, rootReal, isWin)) {
    throw new DiscoveryError(ERROR_CODES.PATH_OUTSIDE_ROOT, "Path escapes root", {
      exitCode: 5
    });
  }
  return { exists: true, lstat, realPath, error: null };
}

function parseProviderModelRef(rawModel) {
  if (typeof rawModel !== "string") return null;
  const trimmed = rawModel.trim();
  if (trimmed.length === 0 || /[\s\x00-\x1f\x7f]/.test(trimmed)) return null;
  const slashIdx = trimmed.indexOf("/");
  if (slashIdx <= 0 || slashIdx === trimmed.length - 1) return null;
  const providerId = toSafeNfc(trimmed.slice(0, slashIdx));
  const modelId = toSafeNfc(trimmed.slice(slashIdx + 1));
  if (!providerId || !modelId) return null;
  return {
    id: `${providerId}/${modelId}`,
    providerId,
    modelId
  };
}

function extractProviderRules(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return null;
  }
  const cfg = doc.config;
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
    return null;
  }
  if (!Object.hasOwn(cfg, "providerConfigRules")) {
    return null;
  }
  const pcr = cfg.providerConfigRules;
  if (Array.isArray(pcr)) {
    return pcr;
  }
  if (!pcr || typeof pcr !== "object") {
    return null;
  }
  if (Object.hasOwn(pcr, "providerRules")) {
    const pr = pcr.providerRules;
    if (Array.isArray(pr)) {
      return pr;
    }
    if (pr && typeof pr === "object") {
      return Object.values(pr);
    }
    return null;
  }
  if (Object.hasOwn(pcr, "entry") && pcr.entry && typeof pcr.entry === "object" && !Array.isArray(pcr.entry)) {
    return Object.values(pcr);
  }
  return null;
}

function buildInventoryFromParts({ sources, modelsMap, agents, evidence, rawDiagnostics }) {
  const sortedAgents = [...agents].sort((a, b) => compareUtf8Bytes(a.id, b.id));
  const agentIndexById = new Map();
  for (let i = 0; i < sortedAgents.length; i++) {
    agentIndexById.set(sortedAgents[i].id, i);
  }

  const sortedModels = Array.from(modelsMap.values()).sort((a, b) => compareUtf8Bytes(a.id, b.id));
  const modelIndexById = new Map();
  for (let i = 0; i < sortedModels.length; i++) {
    modelIndexById.set(sortedModels[i].id, i);
  }

  const diagnostics = rawDiagnostics.map((d) => {
    let field = d.field;
    if (d.agentId && agentIndexById.has(d.agentId) && d.agentField) {
      field = `agents[${agentIndexById.get(d.agentId)}].${d.agentField}`;
    } else if (d.modelId && modelIndexById.has(d.modelId) && d.modelField) {
      field = `models[${modelIndexById.get(d.modelId)}].${d.modelField}`;
    }
    return {
      code: d.code,
      severity: d.severity,
      subjectRef: d.subjectRef ?? null,
      field: field ?? null
    };
  });

  const sortedSources = [...sources].sort((a, b) => compareUtf8Bytes(a.id, b.id));
  const sortedEvidence = [...evidence].sort((a, b) => compareUtf8Bytes(a.id, b.id));

  const inventory = {
    kind: "inventory",
    schemaVersion: 1,
    sources: sortedSources,
    models: sortedModels,
    agents: sortedAgents,
    pools: [],
    evidence: sortedEvidence,
    diagnostics
  };
  return validate("inventory", inventory);
}

export function discoverZCode(options = {}, ioInput = undefined) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new DiscoveryError(ERROR_CODES.INVALID_ARGUMENT, "Options must be an object", {
      exitCode: 2
    });
  }
  const { root, allowMetadataProjection = false, limits: customLimits } = options;
  if (typeof allowMetadataProjection !== "boolean") {
    throw new DiscoveryError(ERROR_CODES.INVALID_ARGUMENT, "allowMetadataProjection must be boolean", {
      exitCode: 2
    });
  }

  const limits = {
    maxFileBytes: customLimits?.maxFileBytes ?? DEFAULT_LIMITS.maxFileBytes,
    maxFrontmatterBytes: customLimits?.maxFrontmatterBytes ?? DEFAULT_LIMITS.maxFrontmatterBytes,
    maxFiles: customLimits?.maxFiles ?? DEFAULT_LIMITS.maxFiles
  };

  const io = resolveIo(ioInput);

  let rootDir;
  if (root === undefined || root === null) {
    rootDir = path.join(io.homedir(), ".zcode");
  } else if (typeof root !== "string" || root.trim().length === 0) {
    throw new DiscoveryError(ERROR_CODES.INVALID_ARGUMENT, "Explicit root must be a non-empty string", {
      exitCode: 2
    });
  } else {
    rootDir = root;
  }

  // 路径语义优先级：
  //   1) 调用方通过 io.pathStyle 显式声明（虚拟文件系统测试用，使其跨宿主平台确定）
  //   2) 根路径字符串本身是 Windows 风格
  //   3) 运行平台是 win32
  // 若没有 (1)，虚拟根 "/nfc-test-root" 在 Windows 上会被误判为 win32 语义，
  // 进而用 path.win32.join 生成 "\nfc-test-root\agents" 与测试 stub 的 "/" 键不匹配。
  const declaredStyle = io.pathStyle === "win32" || io.pathStyle === "posix" ? io.pathStyle : null;
  const isWin = declaredStyle ? declaredStyle === "win32" : isWindowsStylePath(rootDir) || process.platform === "win32";

  try {
    io.lstatSync(rootDir);
  } catch {
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "Root directory is missing or unreadable", {
      exitCode: 5,
      field: "sources"
    });
  }

  let rootReal;
  try {
    rootReal = io.realpathSync(rootDir);
    const rootStat = io.statSync(rootReal);
    if (!rootStat.isDirectory()) {
      throw new Error("Root is not a directory");
    }
  } catch {
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "Root directory is not accessible", {
      exitCode: 5,
      field: "sources"
    });
  }

  const agentsDir = joinOsPath(rootDir, "agents", isWin);
  const agentsCheck = checkContainment(agentsDir, rootReal, isWin, io);
  if (!agentsCheck.exists || agentsCheck.error) {
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "Agents directory is missing or unreadable", {
      exitCode: 5,
      field: "agents"
    });
  }
  try {
    const agentsStat = io.statSync(agentsCheck.realPath);
    if (!agentsStat.isDirectory()) {
      throw new Error("Agents path is not a directory");
    }
  } catch {
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "Agents path is not a directory", {
      exitCode: 5,
      field: "agents"
    });
  }

  let rawEntries;
  try {
    rawEntries = io.readdirSync(agentsDir);
  } catch {
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "Failed to read agents directory", {
      exitCode: 5,
      field: "agents"
    });
  }

  if (rawEntries.length > limits.maxFiles) {
    throw new DiscoveryError(ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED, "Agents directory file count exceeded", {
      exitCode: 5,
      field: "agents"
    });
  }

  const entries = [...rawEntries].sort(compareUtf8Bytes);
  const sources = [
    {
      id: "zcode-agents",
      adapter: "zcode",
      version: "1",
      label: "ZCode local agents"
    }
  ];
  const modelsMap = new Map();
  const agents = [];
  const evidence = [];
  const rawDiagnostics = [];

  const seenRealPaths = new Set();
  const seenFileIds = new Set();
  const seenAgentIds = new Set();

  for (const entryName of entries) {
    if (!entryName.toLowerCase().endsWith(".md")) {
      continue;
    }

    const fullPath = joinOsPath(agentsDir, entryName, isWin);
    const check = checkContainment(fullPath, rootReal, isWin, io);
    const fallbackBase = entryName.replace(/\.md$/i, "");

    if (!check.exists || check.error) {
      rawDiagnostics.push({
        code: ERROR_CODES.IO_FAILED,
        severity: "warning",
        subjectRef: safeSubjectRef(fallbackBase),
        field: "agents"
      });
      continue;
    }

    let st;
    try {
      st = io.statSync(check.realPath);
    } catch {
      rawDiagnostics.push({
        code: ERROR_CODES.IO_FAILED,
        severity: "warning",
        subjectRef: safeSubjectRef(fallbackBase),
        field: "agents"
      });
      continue;
    }

    if (!st.isFile()) {
      rawDiagnostics.push({
        code: ERROR_CODES.AGENT_METADATA_INVALID,
        severity: "warning",
        subjectRef: safeSubjectRef(fallbackBase),
        field: "agents"
      });
      continue;
    }

    const canonReal =
      isWin || io.caseInsensitive || process.platform === "win32"
        ? check.realPath.toLowerCase().normalize("NFC")
        : check.realPath.normalize("NFC");
    const fileIdKey =
      Number.isInteger(st.ino) && st.ino > 0 && Number.isInteger(st.dev) && st.dev >= 0
        ? `${st.dev}:${st.ino}`
        : null;

    if (seenRealPaths.has(canonReal) || (fileIdKey && seenFileIds.has(fileIdKey))) {
      continue;
    }
    seenRealPaths.add(canonReal);
    if (fileIdKey) {
      seenFileIds.add(fileIdKey);
    }

    if (st.size > limits.maxFileBytes) {
      rawDiagnostics.push({
        code: ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED,
        severity: "warning",
        subjectRef: safeSubjectRef(fallbackBase),
        field: "agents"
      });
      continue;
    }

    let content;
    try {
      content = readBoundedUtf8(check.realPath, limits.maxFileBytes, io);
    } catch (err) {
      rawDiagnostics.push({
        code: err instanceof ContractError ? err.code : ERROR_CODES.IO_FAILED,
        severity: "warning",
        subjectRef: safeSubjectRef(fallbackBase),
        field: "agents"
      });
      continue;
    }

    if (!isWellFormedUnicode(content)) {
      rawDiagnostics.push({
        code: ERROR_CODES.AGENT_METADATA_INVALID,
        severity: "warning",
        subjectRef: safeSubjectRef(fallbackBase),
        field: "agents"
      });
      continue;
    }

    let parsed;
    try {
      parsed = parseAgentFrontmatter(content, limits.maxFrontmatterBytes);
    } catch (err) {
      rawDiagnostics.push({
        code: err instanceof ContractError ? err.code : ERROR_CODES.AGENT_METADATA_INVALID,
        severity: "warning",
        subjectRef: safeSubjectRef(fallbackBase),
        field: "agents"
      });
      continue;
    }

    const rawAgentName = parsed.hasExplicitName ? parsed.name : fallbackBase;
    const agentId = toSafeNfc(rawAgentName);
    if (!agentId) {
      rawDiagnostics.push({
        code: ERROR_CODES.AGENT_METADATA_INVALID,
        severity: "warning",
        subjectRef: safeSubjectRef(fallbackBase),
        field: "agents"
      });
      continue;
    }

    if (seenAgentIds.has(agentId)) {
      throw new DiscoveryError(
        ERROR_CODES.AMBIGUOUS_IDENTITY,
        "Duplicate agent name or NFC collision detected",
        {
          exitCode: 2,
          subjectRef: safeSubjectRef(agentId),
          field: "agents"
        }
      );
    }
    seenAgentIds.add(agentId);

    const agentSubject = safeSubjectRef(agentId);

    let modelRef = null;
    if (!parsed.hasModel || parsed.model === "") {
      rawDiagnostics.push({
        code: ERROR_CODES.METADATA_MISSING,
        severity: "warning",
        subjectRef: agentSubject,
        agentId,
        agentField: "modelRef"
      });
    } else {
      const modelInfo = parseProviderModelRef(parsed.model);
      if (!modelInfo) {
        rawDiagnostics.push({
          code: ERROR_CODES.AGENT_METADATA_INVALID,
          severity: "warning",
          subjectRef: agentSubject,
          agentId,
          agentField: "modelRef"
        });
      } else {
        modelRef = modelInfo.id;
        if (!modelsMap.has(modelRef)) {
          const evModelId = `ev-zcode-model-${sha256Hex(modelRef).slice(0, 16)}`;
          evidence.push({
            id: evModelId,
            sourceRef: "zcode-agents",
            subjectRef: modelRef,
            assertion: "identity",
            valueHash: sha256Hex({ providerId: modelInfo.providerId, modelId: modelInfo.modelId }),
            assurance: "local-metadata"
          });
          modelsMap.set(modelRef, {
            id: modelRef,
            providerId: modelInfo.providerId,
            modelId: modelInfo.modelId,
            poolRef: null,
            family: null,
            capability: null,
            cost: null,
            capacity: null,
            evidenceRefs: [evModelId]
          });
        }
      }
    }

    let roles = [];
    let roleSource = "unknown";
    if (parsed.hasExplicitRoles) {
      if (parsed.rolesInvalid) {
        rawDiagnostics.push({
          code: ERROR_CODES.AGENT_METADATA_INVALID,
          severity: "warning",
          subjectRef: agentSubject,
          agentId,
          agentField: "roles"
        });
      } else {
        roles = parsed.roles;
        roleSource = roles.length > 0 ? "explicit" : "unknown";
      }
    } else {
      const suggested = suggestRolesByHostConvention(agentId);
      roles = suggested.roles;
      roleSource = suggested.roleSource;
      rawDiagnostics.push({
        code: ERROR_CODES.METADATA_MISSING,
        severity: roleSource === "host-convention" ? "info" : "warning",
        subjectRef: agentSubject,
        agentId,
        agentField: "roles"
      });
    }

    const tools = [];
    const seenTools = new Set();
    for (const t of parsed.tools) {
      if (!seenTools.has(t)) {
        seenTools.add(t);
        tools.push(t);
      }
    }
    const declaredAccess = classifyDeclaredAccess(tools);
    if (declaredAccess === "unknown") {
      rawDiagnostics.push({
        code: ERROR_CODES.METADATA_MISSING,
        severity: "info",
        subjectRef: agentSubject,
        agentId,
        agentField: "declaredAccess"
      });
    }

    const agentHashSuffix = sha256Hex(agentId).slice(0, 16);
    const evAgentIdentity = `ev-zcode-agent-id-${agentHashSuffix}`;
    const evAgentTools = `ev-zcode-agent-tools-${agentHashSuffix}`;
    const agentEvidenceRefs = [evAgentIdentity, evAgentTools];

    evidence.push({
      id: evAgentIdentity,
      sourceRef: "zcode-agents",
      subjectRef: agentId,
      assertion: "identity",
      valueHash: sha256Hex({ id: agentId, name: agentId, modelRef }),
      assurance: "local-metadata"
    });
    evidence.push({
      id: evAgentTools,
      sourceRef: "zcode-agents",
      subjectRef: agentId,
      assertion: "tools",
      valueHash: sha256Hex({ tools, declaredAccess }),
      assurance: "local-metadata"
    });

    if (roles.length > 0) {
      const evAgentRole = `ev-zcode-agent-role-${agentHashSuffix}`;
      agentEvidenceRefs.push(evAgentRole);
      evidence.push({
        id: evAgentRole,
        sourceRef: "zcode-agents",
        subjectRef: agentId,
        assertion: "role",
        valueHash: sha256Hex({ roles, roleSource }),
        assurance: "local-metadata"
      });
    }

    agents.push({
      id: agentId,
      name: agentId,
      modelRef,
      roles,
      roleSource,
      tools,
      declaredAccess,
      evidenceRefs: agentEvidenceRefs
    });
  }

  if (!allowMetadataProjection) {
    rawDiagnostics.push({
      code: ERROR_CODES.METADATA_PROJECTION_REQUIRED,
      severity: "warning",
      subjectRef: null,
      field: "sources"
    });
    return buildInventoryFromParts({ sources, modelsMap, agents, evidence, rawDiagnostics });
  }

  const safePartialInventory = buildInventoryFromParts({
    sources,
    modelsMap,
    agents,
    evidence,
    rawDiagnostics
  });

  const v2Dir = joinOsPath(rootDir, "v2", isWin);
  const v2Check = checkContainment(v2Dir, rootReal, isWin, io);
  if (!v2Check.exists) {
    rawDiagnostics.push({
      code: ERROR_CODES.METADATA_PROJECTION_REQUIRED,
      severity: "warning",
      subjectRef: null,
      field: "sources"
    });
    return buildInventoryFromParts({ sources, modelsMap, agents, evidence, rawDiagnostics });
  }
  if (v2Check.error) {
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "v2 metadata directory unreadable", {
      exitCode: 5,
      field: "sources",
      partialInventory: safePartialInventory
    });
  }

  const cfgPath = joinOsPath(v2Dir, "provider_config.json", isWin);
  const cfgCheck = checkContainment(cfgPath, rootReal, isWin, io);
  if (!cfgCheck.exists) {
    rawDiagnostics.push({
      code: ERROR_CODES.METADATA_PROJECTION_REQUIRED,
      severity: "warning",
      subjectRef: null,
      field: "sources"
    });
    return buildInventoryFromParts({ sources, modelsMap, agents, evidence, rawDiagnostics });
  }
  if (cfgCheck.error) {
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "provider_config.json is unreadable", {
      exitCode: 5,
      field: "sources",
      partialInventory: safePartialInventory
    });
  }

  let cfgStat;
  try {
    cfgStat = io.statSync(cfgCheck.realPath);
  } catch {
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "provider_config.json stat failed", {
      exitCode: 5,
      field: "sources",
      partialInventory: safePartialInventory
    });
  }

  if (!cfgStat.isFile()) {
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "provider_config.json is not a regular file", {
      exitCode: 5,
      field: "sources",
      partialInventory: safePartialInventory
    });
  }
  if (cfgStat.size > limits.maxFileBytes) {
    throw new DiscoveryError(
      ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED,
      "provider_config.json exceeds size limit",
      {
        exitCode: 5,
        field: "sources",
        partialInventory: safePartialInventory
      }
    );
  }

  let rawConfigText;
  try {
    rawConfigText = readBoundedUtf8(cfgCheck.realPath, limits.maxFileBytes, io);
  } catch (err) {
    const code =
      err instanceof ContractError && err.code === ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED
        ? ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED
        : ERROR_CODES.IO_FAILED;
    throw new DiscoveryError(code, "Failed to read provider_config.json", {
      exitCode: 5,
      field: "sources",
      partialInventory: safePartialInventory
    });
  }

  // Note: In-memory parsing is required to decode JSON; V8 heap GC cannot guarantee
  // deterministic zeroing, so only allowlisted providerId strings are projected and retained.
  let parsedConfig;
  try {
    parsedConfig = parseDocument(rawConfigText);
  } catch {
    rawConfigText = null;
    throw new DiscoveryError(ERROR_CODES.IO_FAILED, "Corrupt provider_config.json", {
      exitCode: 5,
      field: "sources",
      partialInventory: safePartialInventory
    });
  }
  rawConfigText = null;

  const rules = extractProviderRules(parsedConfig);
  if (rules === null) {
    parsedConfig = null;
    throw new DiscoveryError(
      ERROR_CODES.UNSUPPORTED_SOURCE_VERSION,
      "Unsupported provider_config.json structure",
      {
        exitCode: 5,
        field: "sources",
        partialInventory: safePartialInventory
      }
    );
  }

  const projectedProviders = [];
  const seenProviders = new Set();
  for (const rule of rules) {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
      parsedConfig = null;
      throw new DiscoveryError(
        ERROR_CODES.UNSUPPORTED_SOURCE_VERSION,
        "Invalid rule object in provider_config.json",
        {
          exitCode: 5,
          field: "sources",
          partialInventory: safePartialInventory
        }
      );
    }

    const hasProviderId = Object.hasOwn(rule, "providerId") && rule.providerId !== null && rule.providerId !== undefined;
    const hasId = Object.hasOwn(rule, "id") && rule.id !== null && rule.id !== undefined;

    if (hasProviderId && hasId && rule.providerId !== rule.id) {
      parsedConfig = null;
      throw new DiscoveryError(
        ERROR_CODES.INVALID_SCHEMA,
        "Contradictory providerId and id fields in provider rule",
        {
          exitCode: 2,
          field: "sources",
          partialInventory: safePartialInventory
        }
      );
    }

    const rawProviderId = hasProviderId ? rule.providerId : hasId ? rule.id : null;
    const nfcProviderId = typeof rawProviderId === "string" ? toSafeNfc(rawProviderId.trim()) : null;
    if (!nfcProviderId) {
      parsedConfig = null;
      throw new DiscoveryError(
        ERROR_CODES.INVALID_SCHEMA,
        "Missing or invalid providerId in provider rule",
        {
          exitCode: 2,
          field: "sources",
          partialInventory: safePartialInventory
        }
      );
    }

    if (!seenProviders.has(nfcProviderId)) {
      seenProviders.add(nfcProviderId);
      projectedProviders.push(nfcProviderId);
    }
  }
  parsedConfig = null;

  const cfgSourceId = "zcode-provider-config";
  sources.push({
    id: cfgSourceId,
    adapter: "zcode",
    version: "v2",
    label: "ZCode provider metadata projection"
  });

  const usedProviderIds = new Set();
  for (const model of modelsMap.values()) {
    if (seenProviders.has(model.providerId)) {
      usedProviderIds.add(model.providerId);
      const evProvId = `ev-zcode-provider-model-${sha256Hex(model.id).slice(0, 16)}`;
      evidence.push({
        id: evProvId,
        sourceRef: cfgSourceId,
        subjectRef: model.id,
        assertion: "identity",
        valueHash: sha256Hex(model.providerId),
        assurance: "local-metadata"
      });
      model.evidenceRefs.push(evProvId);
    }
  }

  for (const providerId of projectedProviders) {
    if (!usedProviderIds.has(providerId)) {
      const orphanSourceId = `zcode-provider:${providerId}`;
      sources.push({
        id: orphanSourceId,
        adapter: "zcode",
        version: "v2",
        label: `ZCode projected provider ${providerId}`
      });
      const evOrphanId = `ev-zcode-orphan-provider-${sha256Hex(providerId).slice(0, 16)}`;
      evidence.push({
        id: evOrphanId,
        sourceRef: cfgSourceId,
        subjectRef: orphanSourceId,
        assertion: "identity",
        valueHash: sha256Hex(providerId),
        assurance: "local-metadata"
      });
      rawDiagnostics.push({
        code: ERROR_CODES.METADATA_MISSING,
        severity: "info",
        subjectRef: safeSubjectRef(orphanSourceId),
        field: "models"
      });
    }
  }

  return buildInventoryFromParts({ sources, modelsMap, agents, evidence, rawDiagnostics });
}
