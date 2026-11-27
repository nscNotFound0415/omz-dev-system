#!/usr/bin/env node
/**
 * Path P Public Advisory CLI (`scripts/local_routing.mjs`).
 *
 * Subcommands:
 *   discover --adapter zcode [--root <dir>] [--allow-metadata-projection] [--out <file>]
 *   discover --adapter manifest --input <json> [--out <file>]
 *   generate --inventory <json> [--policy <json>] [--existing-chain <json>] [--out <file>]
 *   validate --inventory <json> --policy <json> --plan <json> [--require-static-eligible] [--out <file>]
 *   resolve  --role <role> --inventory <json> --policy <json> --plan <json>
 *            [--probe --allow-network --probe-config <json>] [--require-reviewer-check] [--out <file>]
 *
 * Path P Guarantees:
 * - Strictly advisory (`dispatchable: false`, `reviewerAcceptance: "unavailable"`).
 * - Zero default network I/O, zero writes to user config, zero Path H approval tokens.
 * - Rejects forged privilege flags (`--context`, `--confirm-host-context`, etc.) with exit 2.
 * - `--require-reviewer-check` always exits 3 (`INDEPENDENT_REVIEW_UNAVAILABLE`).
 * - `--out` creates a brand-new regular file only without following symlinks.
 */

import * as fs from "node:fs";
import process from "node:process";

import {
  ContractError,
  ERROR_CODES,
  VALID_ROLES,
  canonicalBytes,
  createDefaultPolicy,
  parseDocument,
  validate
} from "./lib/routing_contract.mjs";
import { DiscoveryError, discoverZCode, importManifest } from "./lib/discovery.mjs";
import { generate } from "./lib/static_ranking.mjs";
import { probePlanRole } from "./lib/probe.mjs";

const VALID_ROLE_SET = new Set(VALID_ROLES);

const FORBIDDEN_PRIVILEGE_FLAGS = new Set([
  "--context",
  "--confirm-host-context",
  "--dispatch",
  "--approve-reviewer",
  "--approve",
  "--authority",
  "--grant-authority",
  "--host-port",
  "--host-snapshot",
  "--ticket",
  "--bypass-review",
  "--force-dispatch",
  "--control-plane-isolated"
]);

const EXIT_CODE_BY_ERROR = Object.freeze({
  [ERROR_CODES.INVALID_ARGUMENT]: 2,
  [ERROR_CODES.INVALID_SCHEMA]: 2,
  [ERROR_CODES.UNSUPPORTED_VERSION]: 2,
  [ERROR_CODES.AMBIGUOUS_IDENTITY]: 2,
  [ERROR_CODES.BINDING_CONFLICT]: 2,
  [ERROR_CODES.STATIC_REQUIREMENT_FAILED]: 3,
  [ERROR_CODES.INDEPENDENT_REVIEW_UNAVAILABLE]: 3,
  [ERROR_CODES.CHAIN_EXHAUSTED]: 4,
  [ERROR_CODES.PROBE_BUDGET_EXHAUSTED]: 4,
  [ERROR_CODES.IO_FAILED]: 5,
  [ERROR_CODES.UNSUPPORTED_SOURCE_VERSION]: 5,
  [ERROR_CODES.PATH_OUTSIDE_ROOT]: 5,
  [ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED]: 5
});

class CliError extends Error {
  constructor(code, exitCode, { field = null, subjectRef = null, partialData = null, diagnostics = null } = {}) {
    super(code);
    this.name = "CliError";
    this.code = code;
    this.exitCode = exitCode;
    this.field = field;
    this.subjectRef = subjectRef;
    this.partialData = partialData;
    this.diagnostics = diagnostics;
  }
}

function exitCodeForError(code, fallback = 2) {
  return EXIT_CODE_BY_ERROR[code] ?? fallback;
}

function makeDiagnostic(code, severity = "error", subjectRef = null, field = null) {
  const diag = { code, severity, subjectRef, field };
  try {
    validate("diagnostic", diag);
    return diag;
  } catch {
    return { code, severity, subjectRef: null, field: null };
  }
}

function parseArgTokens(argv, spec) {
  const values = {};
  const flags = {};
  const seen = new Set();

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (!raw.startsWith("-")) {
      throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
    }

    const eqIdx = raw.indexOf("=");
    const optName = eqIdx === -1 ? raw : raw.slice(0, eqIdx);
    const inlineVal = eqIdx === -1 ? null : raw.slice(eqIdx + 1);

    if (FORBIDDEN_PRIVILEGE_FLAGS.has(optName)) {
      throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
    }

    if (spec.booleans.has(optName)) {
      if (inlineVal !== null || seen.has(optName)) {
        throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
      }
      seen.add(optName);
      flags[optName] = true;
      continue;
    }

    if (spec.values.has(optName)) {
      if (seen.has(optName)) {
        throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
      }
      seen.add(optName);
      let val;
      if (inlineVal !== null) {
        val = inlineVal;
      } else {
        if (i + 1 >= argv.length) {
          throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
        }
        val = argv[++i];
        if (val.startsWith("--")) {
          throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
        }
      }
      if (typeof val !== "string" || val.trim().length === 0) {
        throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
      }
      values[optName] = val;
      continue;
    }

    throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
  }

  return { values, flags };
}

function readUtf8JsonText(filePath, field = null) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) {
      throw new CliError(ERROR_CODES.IO_FAILED, 5, { field });
    }
    let text = fs.readFileSync(filePath, "utf8");
    if (text.startsWith("\uFEFF")) {
      text = text.slice(1);
    }
    return text;
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError(ERROR_CODES.IO_FAILED, 5, { field });
  }
}

/**
 * Distinguish "unreadable / malformed source file" (exit 5) from
 * "readable but structurally invalid document" (exit 2).
 *
 * `parseDocument` reports JSON syntax errors and schema violations with the same
 * `INVALID_SCHEMA` code, so a plain `JSON.parse` pre-check is used to split them:
 * a syntax error means the source file itself could not be read as JSON.
 */
function assertJsonSyntax(text, field = null) {
  try {
    JSON.parse(text);
  } catch {
    throw new CliError(ERROR_CODES.IO_FAILED, 5, { field });
  }
}

function parseJsonFile(filePath, expectedKind = undefined, field = null) {
  const text = readUtf8JsonText(filePath, field);
  assertJsonSyntax(text, field);
  try {
    return parseDocument(text, expectedKind);
  } catch (err) {
    if (err instanceof ContractError) {
      throw new CliError(err.code, exitCodeForError(err.code, 2), {
        field: err.field ?? field,
        subjectRef: err.subjectRef ?? null
      });
    }
    throw new CliError(ERROR_CODES.INVALID_SCHEMA, 2, { field });
  }
}

function mergePolicyWithDefaults(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return raw;
  }
  const def = createDefaultPolicy();
  const merged = { ...raw };
  if (!Object.hasOwn(merged, "plannerCostLimit")) {
    merged.plannerCostLimit = def.plannerCostLimit;
  }
  if (!Object.hasOwn(merged, "bindings")) {
    merged.bindings = def.bindings;
  }
  if (!Object.hasOwn(merged, "roleOverrides")) {
    merged.roleOverrides = def.roleOverrides;
  }
  if (!Object.hasOwn(merged, "poolExceptions")) {
    merged.poolExceptions = def.poolExceptions;
  }
  if (!Object.hasOwn(merged, "minimum")) {
    merged.minimum = { ...def.minimum };
  } else if (merged.minimum && typeof merged.minimum === "object" && !Array.isArray(merged.minimum)) {
    merged.minimum = { ...def.minimum, ...merged.minimum };
  }
  return merged;
}

function parsePolicyFile(filePath, inventory = undefined) {
  const raw = parseJsonFile(filePath, undefined, "policy");
  const merged = mergePolicyWithDefaults(raw);
  try {
    validate("policy", merged, inventory ? { inventory } : undefined);
    return merged;
  } catch (err) {
    if (err instanceof ContractError) {
      throw new CliError(err.code, exitCodeForError(err.code, 2), {
        field: err.field ?? null,
        subjectRef: err.subjectRef ?? null
      });
    }
    throw new CliError(ERROR_CODES.INVALID_SCHEMA, 2);
  }
}

function writeNewRegularFileExclusive(outPath, bytes) {
  // Reject existing files or symlinks (including dangling symlinks) before opening.
  try {
    fs.lstatSync(outPath);
    throw new CliError(ERROR_CODES.IO_FAILED, 5);
  } catch (err) {
    if (err instanceof CliError) throw err;
    if (err?.code !== "ENOENT") {
      throw new CliError(ERROR_CODES.IO_FAILED, 5);
    }
  }

  const noFollow = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow;

  let fd;
  try {
    fd = fs.openSync(outPath, flags, 0o600);
  } catch {
    throw new CliError(ERROR_CODES.IO_FAILED, 5);
  }

  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile()) {
      throw new CliError(ERROR_CODES.IO_FAILED, 5);
    }
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (written <= 0) {
        throw new CliError(ERROR_CODES.IO_FAILED, 5);
      }
      offset += written;
    }
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError(ERROR_CODES.IO_FAILED, 5);
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore close errors
    }
  }
}

function makeAdvisory({ role, candidate = null, health = "unverified", diagnostics = [] }) {
  return validate("advisory", {
    kind: "advisory",
    schemaVersion: 1,
    role,
    candidate,
    dispatchable: false,
    reviewerAcceptance: "unavailable",
    health,
    diagnostics
  });
}

function buildResult({ ok, data = null, attempts = [], diagnostics = [] }) {
  const result = {
    kind: "result",
    schemaVersion: 1,
    ok: Boolean(ok),
    data,
    attempts,
    diagnostics
  };
  return validate("result", result);
}

async function handleDiscover(args) {
  const { values, flags } = parseArgTokens(args, {
    values: new Set(["--adapter", "--root", "--input", "--out"]),
    booleans: new Set(["--allow-metadata-projection"])
  });

  const adapter = values["--adapter"];
  const outPath = values["--out"] ?? null;
  if (!adapter || (adapter !== "zcode" && adapter !== "manifest")) {
    throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
  }

  if (adapter === "zcode") {
    if (values["--input"] !== undefined) {
      throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
    }
    try {
      const inventory = discoverZCode({
        root: values["--root"] ?? undefined,
        allowMetadataProjection: Boolean(flags["--allow-metadata-projection"])
      });
      return {
        exitCode: 0,
        outPath,
        result: buildResult({
          ok: true,
          data: inventory,
          attempts: [],
          diagnostics: inventory.diagnostics
        })
      };
    } catch (err) {
      if (err instanceof DiscoveryError) {
        const diag = makeDiagnostic(err.code, "error", err.subjectRef ?? null, err.field ?? null);
        const partial = err.partialInventory ?? null;
        return {
          exitCode: err.exitCode || exitCodeForError(err.code, 5),
          outPath: null,
          result: buildResult({
            ok: false,
            data: partial,
            attempts: [],
            diagnostics: partial ? [...partial.diagnostics, diag] : [diag]
          })
        };
      }
      if (err instanceof ContractError) {
        throw new CliError(err.code, exitCodeForError(err.code, 2), {
          field: err.field ?? null,
          subjectRef: err.subjectRef ?? null
        });
      }
      throw new CliError(ERROR_CODES.IO_FAILED, 5);
    }
  }

  // adapter === "manifest"
  if (values["--root"] !== undefined || flags["--allow-metadata-projection"]) {
    throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
  }
  const inputPath = values["--input"];
  if (!inputPath) {
    throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
  }
  const rawText = readUtf8JsonText(inputPath, "sources");
  assertJsonSyntax(rawText, "sources");
  try {
    const inventory = importManifest(rawText);
    return {
      exitCode: 0,
      outPath,
      result: buildResult({
        ok: true,
        data: inventory,
        attempts: [],
        diagnostics: inventory.diagnostics
      })
    };
  } catch (err) {
    if (err instanceof ContractError) {
      throw new CliError(err.code, exitCodeForError(err.code, 2), {
        field: err.field ?? null,
        subjectRef: err.subjectRef ?? null
      });
    }
    throw new CliError(ERROR_CODES.INVALID_SCHEMA, 2);
  }
}

async function handleGenerate(args) {
  const { values } = parseArgTokens(args, {
    values: new Set(["--inventory", "--policy", "--existing-chain", "--out"]),
    booleans: new Set()
  });

  const invPath = values["--inventory"];
  if (!invPath) {
    throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
  }
  const outPath = values["--out"] ?? null;
  const inventory = parseJsonFile(invPath, "inventory");
  const policy = values["--policy"]
    ? parsePolicyFile(values["--policy"], inventory)
    : createDefaultPolicy();
  const legacy = values["--existing-chain"]
    ? parseJsonFile(values["--existing-chain"], undefined, "tiers")
    : null;

  try {
    const plan = generate(inventory, policy, legacy);
    return {
      exitCode: 0,
      outPath,
      result: buildResult({
        ok: true,
        data: plan,
        attempts: [],
        diagnostics: plan.excluded
      })
    };
  } catch (err) {
    if (err instanceof ContractError) {
      throw new CliError(err.code, exitCodeForError(err.code, 2), {
        field: err.field ?? null,
        subjectRef: err.subjectRef ?? null
      });
    }
    throw new CliError(ERROR_CODES.INVALID_SCHEMA, 2);
  }
}

async function handleValidate(args) {
  const { values, flags } = parseArgTokens(args, {
    values: new Set(["--inventory", "--policy", "--plan", "--out"]),
    booleans: new Set(["--require-static-eligible"])
  });

  const invPath = values["--inventory"];
  const polPath = values["--policy"];
  const planPath = values["--plan"];
  const outPath = values["--out"] ?? null;
  if (!invPath || !polPath || !planPath) {
    throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
  }

  const inventory = parseJsonFile(invPath, "inventory");
  const policy = parsePolicyFile(polPath, inventory);
  const plan = parseJsonFile(planPath, undefined);

  try {
    validate("plan", plan, { inventory, policy, verifyHashes: true });
  } catch (err) {
    if (err instanceof ContractError) {
      throw new CliError(err.code, exitCodeForError(err.code, 2), {
        field: err.field ?? null,
        subjectRef: err.subjectRef ?? null
      });
    }
    throw new CliError(ERROR_CODES.INVALID_SCHEMA, 2);
  }

  if (flags["--require-static-eligible"]) {
    const missingMinimum = VALID_ROLES.some(
      (role) => plan.tiers[role].length < policy.minimum[role]
    );
    if (plan.staticEligible !== true || plan.tiers.reviewer.length === 0 || missingMinimum) {
      const diag = makeDiagnostic(
        ERROR_CODES.STATIC_REQUIREMENT_FAILED,
        "error",
        null,
        "staticEligible"
      );
      return {
        exitCode: 3,
        outPath,
        result: buildResult({
          ok: false,
          data: plan,
          attempts: [],
          diagnostics: [...plan.excluded, diag]
        }),
        stderrCode: ERROR_CODES.STATIC_REQUIREMENT_FAILED
      };
    }
  }

  return {
    exitCode: 0,
    outPath,
    result: buildResult({
      ok: true,
      data: plan,
      attempts: [],
      diagnostics: plan.excluded
    })
  };
}

async function handleResolve(args) {
  const { values, flags } = parseArgTokens(args, {
    values: new Set(["--role", "--inventory", "--policy", "--plan", "--probe-config", "--out"]),
    booleans: new Set(["--probe", "--allow-network", "--require-reviewer-check"])
  });

  const role = values["--role"];
  const invPath = values["--inventory"];
  const polPath = values["--policy"];
  const planPath = values["--plan"];
  const outPath = values["--out"] ?? null;

  if (!role || !VALID_ROLE_SET.has(role)) {
    throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
  }

  const hasProbe = Boolean(flags["--probe"]);
  const hasAllowNetwork = Boolean(flags["--allow-network"]);
  const hasProbeConfig = values["--probe-config"] !== undefined;
  const probeFlagCount = [hasProbe, hasAllowNetwork, hasProbeConfig].filter(Boolean).length;
  if (probeFlagCount > 0 && probeFlagCount < 3) {
    throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
  }

  // `--require-reviewer-check` ALWAYS exits 3: independent review acceptance is never
  // available on the public advisory (Path P) surface. The short-circuit happens BEFORE
  // any filesystem read, plan validation or network probe, so a caller can never use a
  // mismatched/forged plan to downgrade this refusal.
  if (flags["--require-reviewer-check"]) {
    const diag = makeDiagnostic(ERROR_CODES.INDEPENDENT_REVIEW_UNAVAILABLE, "error", null, null);
    const advisory = makeAdvisory({
      role,
      candidate: null,
      health: "unverified",
      diagnostics: [diag]
    });
    return {
      exitCode: 3,
      outPath,
      result: buildResult({
        ok: false,
        data: advisory,
        attempts: [],
        diagnostics: [diag]
      }),
      stderrCode: ERROR_CODES.INDEPENDENT_REVIEW_UNAVAILABLE
    };
  }

  if (!invPath || !polPath || !planPath) {
    throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
  }

  const inventory = parseJsonFile(invPath, "inventory");
  const policy = parsePolicyFile(polPath, inventory);
  const plan = parseJsonFile(planPath, undefined);
  try {
    validate("plan", plan, { inventory, policy, verifyHashes: true });
  } catch (err) {
    if (err instanceof ContractError) {
      throw new CliError(err.code, exitCodeForError(err.code, 2), {
        field: err.field ?? null,
        subjectRef: err.subjectRef ?? null
      });
    }
    throw new CliError(ERROR_CODES.INVALID_SCHEMA, 2);
  }

  let probeConfig = null;
  if (probeFlagCount === 3) {
    probeConfig = parseJsonFile(values["--probe-config"], "probe-config");
  }

  const roleTiers = plan.tiers[role] || [];
  if (probeFlagCount === 0) {
    if (roleTiers.length === 0) {
      const diag = makeDiagnostic(ERROR_CODES.CHAIN_EXHAUSTED, "error", null, `tiers.${role}`);
      const advisory = makeAdvisory({
        role,
        candidate: null,
        health: "unverified",
        diagnostics: [diag]
      });
      return {
        exitCode: 4,
        outPath,
        result: buildResult({
          ok: false,
          data: advisory,
          attempts: [],
          diagnostics: [diag]
        }),
        stderrCode: ERROR_CODES.CHAIN_EXHAUSTED
      };
    }

    const first = roleTiers[0];
    const advisory = makeAdvisory({
      role,
      candidate: {
        tier: 0,
        agentRef: first.agentRef,
        modelRef: first.modelRef,
        poolRef: first.poolRef
      },
      health: "unverified",
      diagnostics: []
    });
    return {
      exitCode: 0,
      outPath,
      result: buildResult({
        ok: true,
        data: advisory,
        attempts: [],
        diagnostics: []
      })
    };
  }

  // Controlled opt-in probe (all 3 flags provided & validated)
  const probeOutcome = await probePlanRole({
    role,
    inventory,
    plan,
    probeConfig
  });

  const advisory = makeAdvisory({
    role,
    candidate: probeOutcome.candidate,
    health: probeOutcome.health,
    diagnostics: probeOutcome.diagnostics
  });

  return {
    exitCode: probeOutcome.ok ? 0 : exitCodeForError(probeOutcome.errorCode, 4),
    outPath,
    result: buildResult({
      ok: probeOutcome.ok,
      data: advisory,
      attempts: probeOutcome.attempts,
      diagnostics: probeOutcome.diagnostics
    }),
    stderrCode: probeOutcome.ok ? null : probeOutcome.errorCode
  };
}

async function main() {
  const argv = process.argv.slice(2);
  let outcome;

  try {
    if (argv.length === 0) {
      throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
    }
    const subcommand = argv[0];
    const rest = argv.slice(1);

    // Scan all args up front so forged privilege flags always exit 2 cleanly.
    for (const token of rest) {
      const flag = token.includes("=") ? token.slice(0, token.indexOf("=")) : token;
      if (FORBIDDEN_PRIVILEGE_FLAGS.has(flag)) {
        throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
      }
    }

    switch (subcommand) {
      case "discover":
        outcome = await handleDiscover(rest);
        break;
      case "generate":
        outcome = await handleGenerate(rest);
        break;
      case "validate":
        outcome = await handleValidate(rest);
        break;
      case "resolve":
        outcome = await handleResolve(rest);
        break;
      default:
        throw new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);
    }

    if (outcome.outPath !== null && outcome.outPath !== undefined) {
      const bytes = Buffer.concat([canonicalBytes(outcome.result), Buffer.from("\n", "utf8")]);
      writeNewRegularFileExclusive(outcome.outPath, bytes);
    }
  } catch (err) {
    const cliErr =
      err instanceof CliError
        ? err
        : err instanceof ContractError
          ? new CliError(err.code, exitCodeForError(err.code, 2), {
              field: err.field ?? null,
              subjectRef: err.subjectRef ?? null
            })
          : new CliError(ERROR_CODES.INVALID_ARGUMENT, 2);

    const diag = makeDiagnostic(cliErr.code, "error", cliErr.subjectRef ?? null, cliErr.field ?? null);
    const result = buildResult({
      ok: false,
      data: cliErr.partialData ?? null,
      attempts: [],
      diagnostics: cliErr.diagnostics || [diag]
    });
    const outBytes = Buffer.concat([canonicalBytes(result), Buffer.from("\n", "utf8")]);
    process.stdout.write(outBytes);
    process.stderr.write(`${cliErr.code}\n`);
    process.exit(cliErr.exitCode);
  }

  const outBytes = Buffer.concat([canonicalBytes(outcome.result), Buffer.from("\n", "utf8")]);
  process.stdout.write(outBytes);
  if (outcome.exitCode !== 0) {
    const code =
      outcome.stderrCode ||
      outcome.result.diagnostics?.[0]?.code ||
      ERROR_CODES.INVALID_ARGUMENT;
    process.stderr.write(`${code}\n`);
  }
  process.exit(outcome.exitCode);
}

main();
