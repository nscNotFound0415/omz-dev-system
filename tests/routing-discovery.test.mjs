import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  ERROR_CODES,
  canonicalBytes,
  sha256Hex,
  validate
} from "../scripts/lib/routing_contract.mjs";
import {
  DEFAULT_LIMITS,
  DiscoveryError,
  classifyDeclaredAccess,
  discover,
  importManifest,
  mergeInventories,
  suggestRolesByHostConvention
} from "../scripts/lib/discovery.mjs";

const SENTINEL = "SYNTHETIC_SECRET";

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omz-disc-test-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeAgent(root, relName, content) {
  const agentsDir = path.join(root, "agents");
  fs.mkdirSync(agentsDir, { recursive: true });
  const filePath = path.join(agentsDir, relName);
  fs.writeFileSync(filePath, content, "utf8");
  return filePath;
}

function writeProviderConfig(root, objOrRaw) {
  const v2Dir = path.join(root, "v2");
  fs.mkdirSync(v2Dir, { recursive: true });
  const filePath = path.join(v2Dir, "provider_config.json");
  const text = typeof objOrRaw === "string" ? objOrRaw : JSON.stringify(objOrRaw);
  fs.writeFileSync(filePath, text, "utf8");
  return filePath;
}

const FZ1_CONTENT = [
  "---",
  "name: openspec-executor-local",
  "model: local-provider/model-a",
  "tools: [Read, Bash, Write, Edit]",
  "---",
  "",
  "# Synthetic FZ1 Agent"
].join("\n");

function makeFz2a(providerId = "local-provider") {
  return {
    config: {
      providerConfigRules: [
        {
          providerId,
          config: {
            access: { apiKey: SENTINEL },
            api: { baseUrl: "https://example.invalid" }
          }
        }
      ]
    }
  };
}

function makeFz2b(providerId = "local-provider") {
  return {
    config: {
      providerConfigRules: {
        providerRules: [
          {
            id: providerId,
            config: {
              access: { apiKey: SENTINEL },
              api: { baseUrl: "https://example.invalid" }
            }
          }
        ]
      }
    }
  };
}

function makeFz2c(providerId = "local-provider") {
  return {
    config: {
      providerConfigRules: {
        providerRules: {
          entry: {
            providerId,
            config: {
              access: { apiKey: SENTINEL },
              api: { baseUrl: "https://example.invalid" }
            }
          }
        }
      }
    }
  };
}

// ============================================================================
// Scenario B1: FZ1 & FZ2a/FZ2b/FZ2c Three-Shape Projection
// ============================================================================

test("B1: FZ1 agent frontmatter + FZ2a/FZ2b/FZ2c provider projection deduplicates models and omits secrets", () => {
  for (const [label, cfg] of [
    ["FZ2a", makeFz2a()],
    ["FZ2b", makeFz2b()],
    ["FZ2c-providerRules", makeFz2c()],
    [
      "FZ2c-direct-entry",
      {
        config: {
          providerConfigRules: {
            entry: {
              providerId: "local-provider",
              config: {
                access: { apiKey: SENTINEL },
                api: { baseUrl: "https://example.invalid" }
              }
            }
          }
        }
      }
    ]
  ]) {
    withTempDir((root) => {
      writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);
      // Second agent referencing the exact same model to verify deduplication
      writeAgent(
        root,
        "omz-executor-dup-model.md",
        [
          "---",
          "model: local-provider/model-a",
          "tools: [Read]",
          "---"
        ].join("\n")
      );
      writeProviderConfig(root, cfg);

      const inv = discover({ root, allowMetadataProjection: true });
      validate("inventory", inv);

      assert.equal(inv.agents.length, 2, `${label}: expected 2 agents`);
      assert.equal(inv.models.length, 1, `${label}: model should be deduplicated`);
      assert.equal(inv.models[0].id, "local-provider/model-a");
      assert.equal(inv.models[0].providerId, "local-provider");
      assert.equal(inv.models[0].modelId, "model-a");
      assert.equal(inv.models[0].poolRef, null);
      assert.equal(inv.models[0].family, null);

      const execAgent = inv.agents.find((a) => a.id === "openspec-executor-local");
      assert.ok(execAgent);
      assert.equal(execAgent.modelRef, "local-provider/model-a");
      assert.deepEqual(execAgent.tools, ["Read", "Bash", "Write", "Edit"]);
      assert.equal(execAgent.declaredAccess, "write-capable");
      assert.deepEqual(execAgent.roles, ["executor", "deep"]);
      assert.equal(execAgent.roleSource, "host-convention");

      // Missing name fell back to filename
      const fallbackAgent = inv.agents.find((a) => a.id === "omz-executor-dup-model");
      assert.ok(fallbackAgent);
      assert.equal(fallbackAgent.name, "omz-executor-dup-model");
      assert.equal(fallbackAgent.declaredAccess, "read-declared");

      // Projection source recorded, zero secrets/URLs leaked
      assert.ok(inv.sources.some((s) => s.id === "zcode-provider-config" && s.adapter === "zcode"));
      const serialized = JSON.stringify(inv);
      assert.equal(serialized.includes(SENTINEL), false);
      assert.equal(serialized.includes("example.invalid"), false);
      assert.equal(serialized.includes("apiKey"), false);
      assert.equal(serialized.includes("baseUrl"), false);
    });
  }
});

test("B1: rejects contradictory providerId and id fields in provider rule", () => {
  withTempDir((root) => {
    writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);
    writeProviderConfig(root, {
      config: {
        providerConfigRules: [
          {
            providerId: "local-provider",
            id: "different-provider",
            config: { access: { apiKey: SENTINEL } }
          }
        ]
      }
    });

    assert.throws(
      () => discover({ root, allowMetadataProjection: true }),
      (err) => {
        assert.ok(err instanceof DiscoveryError);
        assert.equal(err.code, ERROR_CODES.INVALID_SCHEMA);
        assert.equal(err.exitCode, 2);
        assert.ok(err.partialInventory);
        assert.equal(err.partialInventory.agents.length, 1);
        assert.equal(JSON.stringify(err.partialInventory).includes(SENTINEL), false);
        assert.equal(err.message.includes(SENTINEL), false);
        return true;
      }
    );
  });
});

// ============================================================================
// Scenario B2: Exhaustive Named Discovery Boundaries
// ============================================================================

test("B2.1: missing or unreadable root or agents directory exits 5 (and invalid contract exits 2)", () => {
  withTempDir((root) => {
    const missingRoot = path.join(root, "does-not-exist");
    assert.throws(
      () => discover({ root: missingRoot }),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.IO_FAILED && err.exitCode === 5
    );

    const noAgentsDir = path.join(root, "no-agents");
    fs.mkdirSync(noAgentsDir);
    assert.throws(
      () => discover({ root: noAgentsDir }),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.IO_FAILED && err.exitCode === 5
    );

    // agents is a regular file instead of directory
    const fileAsAgents = path.join(root, "file-agents");
    fs.mkdirSync(fileAsAgents);
    fs.writeFileSync(path.join(fileAsAgents, "agents"), "not-a-dir", "utf8");
    assert.throws(
      () => discover({ root: fileAsAgents }),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.IO_FAILED && err.exitCode === 5
    );

    // Invalid input contract (empty root string / non-boolean flag) -> exit 2
    assert.throws(
      () => discover({ root: "" }),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.INVALID_ARGUMENT && err.exitCode === 2
    );
    assert.throws(
      () => discover({ root, allowMetadataProjection: "yes" }),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.INVALID_ARGUMENT && err.exitCode === 2
    );
  });
});

test("B2.2: empty valid inventory succeeds with empty models and agents", () => {
  withTempDir((root) => {
    fs.mkdirSync(path.join(root, "agents"), { recursive: true });
    const inv = discover({ root });
    validate("inventory", inv);
    assert.deepEqual(inv.models, []);
    assert.deepEqual(inv.agents, []);
    assert.ok(inv.diagnostics.some((d) => d.code === ERROR_CODES.METADATA_PROJECTION_REQUIRED));
  });
});

test("B2.3: unreadable individual agent file isolates diagnostic and continues scan", () => {
  withTempDir((root) => {
    writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);
    writeAgent(root, "unreadable-agent.md", FZ1_CONTENT);

    const baseIo = {
      lstatSync: fs.lstatSync,
      statSync: fs.statSync,
      realpathSync: fs.realpathSync,
      readdirSync: fs.readdirSync,
      readFileSync: (p, enc) => {
        if (p.endsWith("unreadable-agent.md")) {
          const err = new Error("EACCES: permission denied");
          err.code = "EACCES";
          throw err;
        }
        return fs.readFileSync(p, enc);
      }
    };

    const inv = discover({ root }, baseIo);
    validate("inventory", inv);
    assert.equal(inv.agents.length, 1);
    assert.equal(inv.agents[0].id, "openspec-executor-local");
    assert.ok(
      inv.diagnostics.some(
        (d) => d.code === ERROR_CODES.IO_FAILED && d.subjectRef === "unreadable-agent"
      )
    );
  });
});

test("B2.4: oversized single agent file (>1 MiB) and oversized frontmatter (>64 KiB) isolate and continue", () => {
  withTempDir((root) => {
    writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);
    // > 1 MiB file
    writeAgent(root, "oversized-file.md", `---\nname: oversized-file\n---\n${"x".repeat(DEFAULT_LIMITS.maxFileBytes + 10)}`);
    // > 64 KiB frontmatter
    writeAgent(
      root,
      "oversized-fm.md",
      `---\nname: oversized-fm\ndesc: ${"a".repeat(DEFAULT_LIMITS.maxFrontmatterBytes + 10)}\n---\n`
    );

    const inv = discover({ root });
    validate("inventory", inv);
    assert.equal(inv.agents.length, 1);
    assert.equal(inv.agents[0].id, "openspec-executor-local");
    assert.ok(
      inv.diagnostics.some(
        (d) => d.code === ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED && d.subjectRef === "oversized-file"
      )
    );
    assert.ok(
      inv.diagnostics.some(
        (d) => d.code === ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED && d.subjectRef === "oversized-fm"
      )
    );
  });
});

test("B2.5: global file count > 10000 fails with DISCOVERY_LIMIT_EXCEEDED and exit 5", () => {
  const virtualRoot = "/virtual-zcode";
  const manyEntries = Array.from({ length: DEFAULT_LIMITS.maxFiles + 1 }, (_, i) => `a-${i}.md`);
  const virtualIo = {
    // 同 B2.7：显式 posix 语义，避免 Windows 宿主上虚拟根被按 win32 拼接。
    pathStyle: "posix",
    lstatSync: () => ({ isSymbolicLink: () => false }),
    statSync: () => ({ isDirectory: () => true, isFile: () => true, size: 10 }),
    realpathSync: (p) => p,
    readdirSync: () => manyEntries,
    readFileSync: () => ""
  };

  assert.throws(
    () => discover({ root: virtualRoot }, virtualIo),
    (err) =>
      err instanceof DiscoveryError &&
      err.code === ERROR_CODES.DISCOVERY_LIMIT_EXCEEDED &&
      err.exitCode === 5
  );
});

test("B2.6: missing, malformed, and duplicate-key frontmatter isolate diagnostics and continue scan", () => {
  withTempDir((root) => {
    writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);
    writeAgent(root, "no-frontmatter.md", "# Plain markdown without frontmatter\n");
    writeAgent(root, "unclosed-fm.md", "---\nname: unclosed\nmodel: p/m\n");
    writeAgent(root, "bad-array-fm.md", "---\nname: bad-arr\ntools: [Read, Write\n---\n");
    writeAgent(
      root,
      "dup-key-fm.md",
      "---\nname: first\nname: second\nmodel: p/m\n---\n"
    );
    writeAgent(
      root,
      "dup-nfc-key-fm.md",
      "---\ncafe\u0301: 1\ncaf\u00e9: 2\nmodel: p/m\n---\n"
    );

    const inv = discover({ root });
    validate("inventory", inv);
    assert.equal(inv.agents.length, 1);
    assert.equal(inv.agents[0].id, "openspec-executor-local");

    for (const badRef of [
      "no-frontmatter",
      "unclosed-fm",
      "bad-array-fm",
      "dup-key-fm",
      "dup-nfc-key-fm"
    ]) {
      assert.ok(
        inv.diagnostics.some(
          (d) => d.code === ERROR_CODES.AGENT_METADATA_INVALID && d.subjectRef === badRef
        ),
        `Expected isolated diagnostic for ${badRef}`
      );
    }
  });
});

test("B2.7: duplicate name, alias collision, and NFC collision are rejected deterministically", () => {
  // Duplicate explicit name across two files
  withTempDir((root) => {
    writeAgent(root, "a.md", "---\nname: shared-agent\nmodel: p/m\n---\n");
    writeAgent(root, "b.md", "---\nname: shared-agent\nmodel: p/m\n---\n");
    assert.throws(
      () => discover({ root }),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.AMBIGUOUS_IDENTITY && err.exitCode === 2
    );
  });

  // Alias collision: explicit name collides with another file's filename fallback
  withTempDir((root) => {
    writeAgent(root, "alias-source.md", "---\nname: target-name\nmodel: p/m\n---\n");
    writeAgent(root, "target-name.md", "---\nmodel: p/m\n---\n");
    assert.throws(
      () => discover({ root }),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.AMBIGUOUS_IDENTITY && err.exitCode === 2
    );
  });

  // NFC vs NFD collision across two distinct files
  withTempDir((root) => {
    const virtualRoot = "/nfc-test-root";
    const files = {
      [`${virtualRoot}/agents/agent-nfc.md`]: "---\nname: caf\u00e9\nmodel: p/m\n---\n",
      [`${virtualRoot}/agents/agent-nfd.md`]: "---\nname: cafe\u0301\nmodel: p/m\n---\n"
    };
    const virtualIo = {
      // 显式声明 posix 路径语义：否则在 Windows 宿主上库会用 path.win32.join 生成
      // "\nfc-test-root\agents"，与下面以 "/" 为键的 stub 不匹配，导致本用例在
      // windows-latest 上必然失败（IO_FAILED exit 5）而不是预期的 AMBIGUOUS_IDENTITY。
      pathStyle: "posix",
      lstatSync: () => ({ isSymbolicLink: () => false }),
      statSync: (p) => ({
        isDirectory: () => p === virtualRoot || p === `${virtualRoot}/agents`,
        isFile: () => Boolean(files[p]),
        size: files[p] ? Buffer.byteLength(files[p], "utf8") : 0
      }),
      realpathSync: (p) => p,
      readdirSync: () => ["agent-nfc.md", "agent-nfd.md"],
      readFileSync: (p) => files[p]
    };

    assert.throws(
      () => discover({ root: virtualRoot }, virtualIo),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.AMBIGUOUS_IDENTITY && err.exitCode === 2
    );
  });
});

test("B2.8: missing or malformed model preserves Agent with diagnostic and fabricates zero models", () => {
  withTempDir((root) => {
    writeAgent(root, "missing-model.md", "---\nname: omz-planner-a\ntools: [Read]\n---\n");
    writeAgent(root, "malformed-no-slash.md", "---\nname: omz-executor-a\nmodel: just-model\n---\n");
    writeAgent(root, "malformed-empty-prov.md", "---\nname: omz-deep-a\nmodel: /model-only\n---\n");
    writeAgent(root, "malformed-spaces.md", "---\nname: omz-reviewer-a\nmodel: bad prov/model\n---\n");

    const inv = discover({ root });
    validate("inventory", inv);
    assert.equal(inv.models.length, 0);
    assert.equal(inv.agents.length, 4);
    for (const a of inv.agents) {
      assert.equal(a.modelRef, null);
    }
    assert.ok(
      inv.diagnostics.some(
        (d) => d.code === ERROR_CODES.METADATA_MISSING && d.subjectRef === "omz-planner-a"
      )
    );
    for (const badId of ["omz-executor-a", "omz-deep-a", "omz-reviewer-a"]) {
      assert.ok(
        inv.diagnostics.some(
          (d) => d.code === ERROR_CODES.AGENT_METADATA_INVALID && d.subjectRef === badId
        )
      );
    }
  });
});

test("B2.9: orphan provider in provider_config.json is retained in sources/diagnostics without inventing models", () => {
  withTempDir((root) => {
    writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);
    writeProviderConfig(root, {
      config: {
        providerConfigRules: [
          {
            providerId: "local-provider",
            config: { access: { apiKey: SENTINEL } }
          },
          {
            providerId: "orphan-provider",
            config: { access: { apiKey: SENTINEL } }
          }
        ]
      }
    });

    const inv = discover({ root, allowMetadataProjection: true });
    validate("inventory", inv);
    assert.equal(inv.models.length, 1);
    assert.equal(inv.models[0].providerId, "local-provider");
    assert.ok(inv.sources.some((s) => s.id === "zcode-provider:orphan-provider"));
    assert.ok(
      inv.diagnostics.some(
        (d) =>
          d.code === ERROR_CODES.METADATA_MISSING &&
          d.subjectRef === "zcode-provider:orphan-provider" &&
          d.field === "models"
      )
    );
    assert.equal(JSON.stringify(inv).includes(SENTINEL), false);
  });
});

test("B2.10: corrupt JSON or unknown three-shape provider_config.json exits 5 with partialInventory", () => {
  withTempDir((root) => {
    writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);
    writeProviderConfig(root, `{"corrupt": "${SENTINEL}",`);

    assert.throws(
      () => discover({ root, allowMetadataProjection: true }),
      (err) => {
        assert.ok(err instanceof DiscoveryError);
        assert.equal(err.code, ERROR_CODES.IO_FAILED);
        assert.equal(err.exitCode, 5);
        assert.ok(err.partialInventory);
        validate("inventory", err.partialInventory);
        assert.equal(err.partialInventory.agents.length, 1);
        assert.equal(JSON.stringify(err.partialInventory).includes(SENTINEL), false);
        assert.equal(err.message.includes(SENTINEL), false);
        return true;
      }
    );

    writeProviderConfig(root, {
      config: {
        unexpectedV99Layout: [{ providerId: "x", config: { access: { apiKey: SENTINEL } } }]
      }
    });

    assert.throws(
      () => discover({ root, allowMetadataProjection: true }),
      (err) => {
        assert.ok(err instanceof DiscoveryError);
        assert.equal(err.code, ERROR_CODES.UNSUPPORTED_SOURCE_VERSION);
        assert.equal(err.exitCode, 5);
        assert.ok(err.partialInventory);
        assert.equal(err.partialInventory.agents.length, 1);
        assert.equal(JSON.stringify(err.partialInventory).includes(SENTINEL), false);
        return true;
      }
    );
  });
});

test("B2.11: missing provider_config.json or disabled projection warns METADATA_PROJECTION_REQUIRED and keeps agents", () => {
  withTempDir((root) => {
    writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);

    const invDisabled = discover({ root, allowMetadataProjection: false });
    validate("inventory", invDisabled);
    assert.equal(invDisabled.agents.length, 1);
    assert.ok(
      invDisabled.diagnostics.some(
        (d) => d.code === ERROR_CODES.METADATA_PROJECTION_REQUIRED && d.severity === "warning"
      )
    );

    const invMissingFile = discover({ root, allowMetadataProjection: true });
    validate("inventory", invMissingFile);
    assert.equal(invMissingFile.agents.length, 1);
    assert.ok(
      invMissingFile.diagnostics.some(
        (d) => d.code === ERROR_CODES.METADATA_PROJECTION_REQUIRED && d.severity === "warning"
      )
    );
  });
});

test("B2.12: explicit root isolation prevents leakage from HOME, cwd, or environment provider paths", () => {
  withTempDir((outer) => {
    const fakeHome = path.join(outer, "fake-home");
    const explicitRoot = path.join(outer, "explicit-root");
    writeAgent(
      path.join(fakeHome, ".zcode"),
      "home-secret-agent.md",
      "---\nname: home-leak-agent\nmodel: home-prov/home-model\n---\n"
    );
    writeProviderConfig(path.join(fakeHome, ".zcode"), makeFz2a("home-prov"));
    writeAgent(explicitRoot, "openspec-executor-local.md", FZ1_CONTENT);

    const prevHome = process.env.HOME;
    const prevOmzProv = process.env.OMZ_PROVIDER_CONFIG;
    const prevOmzRoot = process.env.OMZ_HOST_ROOT;
    process.env.HOME = fakeHome;
    process.env.OMZ_PROVIDER_CONFIG = path.join(fakeHome, ".zcode", "v2", "provider_config.json");
    process.env.OMZ_HOST_ROOT = fakeHome;
    try {
      const inv = discover({ root: explicitRoot, allowMetadataProjection: true }, { homedir: () => fakeHome });
      validate("inventory", inv);
      assert.equal(inv.agents.length, 1);
      assert.equal(inv.agents[0].id, "openspec-executor-local");
      assert.equal(inv.models.length, 1);
      assert.equal(inv.models[0].id, "local-provider/model-a");
      assert.equal(JSON.stringify(inv).includes("home-leak-agent"), false);
      assert.equal(JSON.stringify(inv).includes("home-prov"), false);
    } finally {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      if (prevOmzProv === undefined) delete process.env.OMZ_PROVIDER_CONFIG;
      else process.env.OMZ_PROVIDER_CONFIG = prevOmzProv;
      if (prevOmzRoot === undefined) delete process.env.OMZ_HOST_ROOT;
      else process.env.OMZ_HOST_ROOT = prevOmzRoot;
    }
  });
});

test("B2.13: symlink and Windows reparse point escaping root fail with PATH_OUTSIDE_ROOT (exit 5)", (t) => {
  // 真实符号链接用于 POSIX 语义验证。Windows 上创建符号链接需要开发者模式或管理员权限，
  // GitHub runner 策略变化会抛 EPERM/EACCES —— 那是环境能力缺失，不是本模块缺陷，
  // 因此显式跳过并记录原因，而不是让整个 suite 变成假红。
  // Windows 重解析点语义仍由下方「Virtual Windows reparse point」用例覆盖。
  const symlinkUnsupported = (err) =>
    err && (err.code === "EPERM" || err.code === "EACCES" || err.code === "UNKNOWN");

  if (process.platform === "win32") {
    t.diagnostic("Windows 宿主：跳过真实符号链接用例，改由虚拟重解析点用例覆盖");
  }

  // Real POSIX symlink escape for agent file and provider_config.json
  if (process.platform !== "win32") withTempDir((outer) => {
    const root = path.join(outer, "zroot");
    const outsideFile = path.join(outer, "outside.md");
    fs.writeFileSync(outsideFile, FZ1_CONTENT, "utf8");
    fs.mkdirSync(path.join(root, "agents"), { recursive: true });
    try {
      fs.symlinkSync(outsideFile, path.join(root, "agents", "escape.md"));
    } catch (err) {
      if (symlinkUnsupported(err)) {
        t.diagnostic(`跳过 agent 符号链接用例：${err.code}`);
        return;
      }
      throw err;
    }

    assert.throws(
      () => discover({ root }),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.PATH_OUTSIDE_ROOT && err.exitCode === 5
    );
  });

  // Real POSIX symlink escape for v2/provider_config.json
  if (process.platform !== "win32") withTempDir((outer) => {
    const root = path.join(outer, "zroot");
    const outsideCfg = path.join(outer, "outside-cfg.json");
    fs.writeFileSync(outsideCfg, JSON.stringify(makeFz2a()), "utf8");
    writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);
    fs.mkdirSync(path.join(root, "v2"), { recursive: true });
    try {
      fs.symlinkSync(outsideCfg, path.join(root, "v2", "provider_config.json"));
    } catch (err) {
      if (symlinkUnsupported(err)) {
        t.diagnostic(`跳过 provider_config 符号链接用例：${err.code}`);
        return;
      }
      throw err;
    }

    assert.throws(
      () => discover({ root, allowMetadataProjection: true }),
      (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.PATH_OUTSIDE_ROOT && err.exitCode === 5
    );
  });

  // Virtual Windows reparse point escaping root
  const winRoot = "C:\\Users\\Alice\\.zcode";
  const winIo = {
    caseInsensitive: true,
    lstatSync: () => ({ isSymbolicLink: () => true }),
    statSync: () => ({ isDirectory: () => true, isFile: () => true, size: 64 }),
    realpathSync: (p) => {
      if (p.toLowerCase().endsWith("reparse.md")) return "D:\\Outside\\secret.md";
      return p;
    },
    readdirSync: () => ["reparse.md"],
    readFileSync: () => FZ1_CONTENT
  };
  assert.throws(
    () => discover({ root: winRoot }, winIo),
    (err) => err instanceof DiscoveryError && err.code === ERROR_CODES.PATH_OUTSIDE_ROOT && err.exitCode === 5
  );
});

test("B2.14: non-ASCII Chinese paths, spaces, UNC paths, and case-insensitive aliases deduplicate safely without merging model IDs", () => {
  // Real filesystem Chinese paths + spaces
  withTempDir((outer) => {
    const root = path.join(outer, "测试 目录", "zcode 空间");
    writeAgent(
      root,
      "中文 agent.md",
      [
        "---",
        "model: Local-Provider/Model-A",
        "tools: [Read]",
        "---"
      ].join("\n")
    );
    writeAgent(
      root,
      "second-agent.md",
      [
        "---",
        "name: second-agent",
        "model: local-provider/model-a",
        "tools: [Write]",
        "---"
      ].join("\n")
    );
    const inv = discover({ root });
    validate("inventory", inv);
    assert.equal(inv.agents.length, 2);
    // Case-sensitive model IDs MUST NOT be merged
    assert.equal(inv.models.length, 2);
    assert.ok(inv.models.some((m) => m.id === "Local-Provider/Model-A"));
    assert.ok(inv.models.some((m) => m.id === "local-provider/model-a"));
    // Diagnostic subjectRef for space-containing agent name must remain sanitized
    assert.ok(inv.diagnostics.every((d) => d.subjectRef === null || !/\s/.test(d.subjectRef)));
  });

  // Virtual UNC path + case-insensitive alias pointing to same physical file
  const uncRoot = "\\\\server\\share\\zcode root";
  const canonicalAgentPath = "\\\\server\\share\\zcode root\\agents\\AgentA.md";
  const uncIo = {
    caseInsensitive: true,
    lstatSync: () => ({ isSymbolicLink: () => false }),
    statSync: (p) => ({
      isDirectory: () => !p.toLowerCase().endsWith(".md"),
      isFile: () => p.toLowerCase().endsWith(".md"),
      size: 100,
      dev: 1,
      ino: p.toLowerCase().endsWith(".md") ? 42 : 1
    }),
    realpathSync: (p) => {
      if (p.toLowerCase() === canonicalAgentPath.toLowerCase()) {
        return canonicalAgentPath;
      }
      return p;
    },
    readdirSync: () => ["AgentA.md", "agenta.md"],
    readFileSync: () => "---\nname: openspec-executor-alias\nmodel: p/m\ntools: [Read]\n---\n"
  };

  const uncInv = discover({ root: uncRoot }, uncIo);
  validate("inventory", uncInv);
  assert.equal(uncInv.agents.length, 1);
  assert.equal(uncInv.agents[0].id, "openspec-executor-alias");
});

test("B2.15: unknown tools, missing roles, and unpersisted dynamic models yield explicit diagnostics", () => {
  withTempDir((root) => {
    writeAgent(
      root,
      "custom-worker.md",
      [
        "---",
        "name: custom-worker",
        "model: local-provider/model-a",
        "tools: [CustomTool]",
        "---"
      ].join("\n")
    );
    const inv = discover({ root });
    validate("inventory", inv);
    assert.equal(inv.agents[0].declaredAccess, "unknown");
    assert.equal(inv.agents[0].roleSource, "unknown");
    assert.deepEqual(inv.agents[0].roles, []);
    assert.ok(inv.diagnostics.some((d) => d.field === "agents[0].roles"));
    assert.ok(inv.diagnostics.some((d) => d.field === "agents[0].declaredAccess"));
  });
});

// ============================================================================
// Scenario B3: Tools Declaration Parsing & Host-Convention Role Suggestions
// ============================================================================

test("B3: declaredAccess strictly maps Write/Edit, Bash, Read-only, empty, and unknown tools", () => {
  assert.equal(classifyDeclaredAccess(["Read", "Bash", "Write", "Edit"]), "write-capable");
  assert.equal(classifyDeclaredAccess(["Edit"]), "write-capable");
  assert.equal(classifyDeclaredAccess(["Bash"]), "shell-capable");
  assert.equal(classifyDeclaredAccess(["Read", "Bash"]), "shell-capable");
  assert.equal(classifyDeclaredAccess(["Read"]), "read-declared");
  assert.equal(classifyDeclaredAccess(["Read", "Grep", "Glob"]), "read-declared");
  assert.equal(classifyDeclaredAccess([]), "unknown");
  assert.equal(classifyDeclaredAccess(null), "unknown");
  assert.equal(classifyDeclaredAccess(["UnknownTool"]), "unknown");
  assert.equal(classifyDeclaredAccess(["Read", "UnknownTool"]), "unknown");

  // YAML list vs inline array in actual discovery
  withTempDir((root) => {
    writeAgent(
      root,
      "yaml-list-bash.md",
      [
        "---",
        "name: omz-executor-bash",
        "model: p/m1",
        "tools:",
        "  - Read",
        "  - Bash",
        "---"
      ].join("\n")
    );
    writeAgent(
      root,
      "inline-readonly.md",
      [
        "---",
        "name: omz-reviewer-ro",
        "model: p/m2",
        "tools: [Read, Grep]",
        "---"
      ].join("\n")
    );
    writeAgent(
      root,
      "bash-only.md",
      [
        "---",
        "name: omz-deep-bash",
        "model: p/m3",
        "tools: [Bash]",
        "---"
      ].join("\n")
    );

    const inv = discover({ root });
    validate("inventory", inv);
    const byId = Object.fromEntries(inv.agents.map((a) => [a.id, a]));
    assert.equal(byId["omz-executor-bash"].declaredAccess, "shell-capable");
    assert.equal(byId["omz-reviewer-ro"].declaredAccess, "read-declared");
    assert.equal(byId["omz-deep-bash"].declaredAccess, "shell-capable");
    assert.notEqual(byId["omz-deep-bash"].declaredAccess, "read-declared");
  });
});

test("B3: host-convention role suggestions enforce exact prefix or <prefix>- boundary", () => {
  assert.deepEqual(suggestRolesByHostConvention("omz-planner"), {
    roles: ["planner"],
    roleSource: "host-convention"
  });
  assert.deepEqual(suggestRolesByHostConvention("openspec-planner-v2"), {
    roles: ["planner"],
    roleSource: "host-convention"
  });
  assert.deepEqual(suggestRolesByHostConvention("omz-reviewer-ds"), {
    roles: ["reviewer"],
    roleSource: "host-convention"
  });
  assert.deepEqual(suggestRolesByHostConvention("openspec-reviewer"), {
    roles: ["reviewer"],
    roleSource: "host-convention"
  });
  assert.deepEqual(suggestRolesByHostConvention("omz-executor-1"), {
    roles: ["executor"],
    roleSource: "host-convention"
  });
  assert.deepEqual(suggestRolesByHostConvention("openspec-executor-local"), {
    roles: ["executor", "deep"],
    roleSource: "host-convention"
  });
  assert.deepEqual(suggestRolesByHostConvention("omz-deep"), {
    roles: ["deep"],
    roleSource: "host-convention"
  });
  assert.deepEqual(suggestRolesByHostConvention("omz-junior-alpha"), {
    roles: ["executor", "deep"],
    roleSource: "host-convention"
  });
  // Partial prefix without hyphen must NOT match
  assert.deepEqual(suggestRolesByHostConvention("omz-planner2"), {
    roles: [],
    roleSource: "unknown"
  });
  assert.deepEqual(suggestRolesByHostConvention("openspec-executorx"), {
    roles: [],
    roleSource: "unknown"
  });

  // Explicit roles in frontmatter override host-convention prefix
  withTempDir((root) => {
    writeAgent(
      root,
      "omz-planner-explicit.md",
      "---\nname: omz-planner-explicit\nmodel: p/m\nroles: [reviewer]\ntools: [Read]\n---\n"
    );
    const inv = discover({ root });
    validate("inventory", inv);
    assert.deepEqual(inv.agents[0].roles, ["reviewer"]);
    assert.equal(inv.agents[0].roleSource, "explicit");
  });
});

// ============================================================================
// Scenario B4: Explicit Root Replacement, Manifest Gap-Fill, & Sentinel Audit
// ============================================================================

test("B4: file-access audit proves zero recursion, zero key-file scan, default homedir/.zcode, and zero sentinel output", () => {
  withTempDir((outer) => {
    const defaultRoot = path.join(outer, "home", ".zcode");
    writeAgent(defaultRoot, "omz-planner-home.md", "---\nmodel: p/home\ntools: [Read]\n---\n");

    const overrideRoot = path.join(outer, "custom-zcode");
    writeAgent(overrideRoot, "openspec-executor-local.md", FZ1_CONTENT);
    writeProviderConfig(overrideRoot, makeFz2a());
    // Decoy nested subdir, host script, and standalone secret files that MUST NEVER be accessed
    fs.mkdirSync(path.join(overrideRoot, "agents", "nested"), { recursive: true });
    fs.writeFileSync(
      path.join(overrideRoot, "agents", "nested", "sub.md"),
      "---\nname: nested-should-ignore\nmodel: p/nested\n---\n",
      "utf8"
    );
    fs.writeFileSync(path.join(overrideRoot, "secret.key"), SENTINEL, "utf8");
    fs.writeFileSync(path.join(overrideRoot, ".env"), `API_KEY=${SENTINEL}`, "utf8");
    fs.writeFileSync(path.join(overrideRoot, "host_script.sh"), "#!/bin/sh\nexit 1\n", "utf8");

    // 1. Default root uses io.homedir()/.zcode when root is omitted
    const defaultInv = discover({}, { homedir: () => path.join(outer, "home") });
    validate("inventory", defaultInv);
    assert.equal(defaultInv.agents[0].id, "omz-planner-home");

    // 2. File-access audit with allowMetadataProjection: false (must NOT touch provider_config.json)
    const accessedDisabled = [];
    const auditIoDisabled = {
      lstatSync: (p) => {
        accessedDisabled.push(p);
        return fs.lstatSync(p);
      },
      statSync: (p) => {
        accessedDisabled.push(p);
        return fs.statSync(p);
      },
      realpathSync: (p) => {
        accessedDisabled.push(p);
        return fs.realpathSync(p);
      },
      readdirSync: (p) => {
        accessedDisabled.push(p);
        return fs.readdirSync(p);
      },
      readFileSync: (p, enc) => {
        accessedDisabled.push(p);
        return fs.readFileSync(p, enc);
      }
    };

    const invNoProj = discover({ root: overrideRoot, allowMetadataProjection: false }, auditIoDisabled);
    validate("inventory", invNoProj);
    assert.equal(accessedDisabled.some((p) => p.includes("provider_config.json")), false);
    assert.equal(accessedDisabled.some((p) => p.includes("nested")), false);
    assert.equal(accessedDisabled.some((p) => p.includes("secret.key")), false);
    assert.equal(accessedDisabled.some((p) => p.includes(".env")), false);
    assert.equal(accessedDisabled.some((p) => p.includes("host_script.sh")), false);
    assert.equal(accessedDisabled.some((p) => p.includes(defaultRoot)), false);

    // 3. File-access audit with allowMetadataProjection: true + SENTINEL check
    const accessedEnabled = [];
    const auditIoEnabled = {
      lstatSync: (p) => {
        accessedEnabled.push(p);
        return fs.lstatSync(p);
      },
      statSync: (p) => {
        accessedEnabled.push(p);
        return fs.statSync(p);
      },
      realpathSync: (p) => {
        accessedEnabled.push(p);
        return fs.realpathSync(p);
      },
      readdirSync: (p) => {
        accessedEnabled.push(p);
        return fs.readdirSync(p);
      },
      readFileSync: (p, enc) => {
        accessedEnabled.push(p);
        return fs.readFileSync(p, enc);
      }
    };

    const invWithProj = discover({ root: overrideRoot, allowMetadataProjection: true }, auditIoEnabled);
    validate("inventory", invWithProj);
    assert.ok(accessedEnabled.some((p) => p.endsWith("provider_config.json")));
    assert.equal(accessedEnabled.some((p) => p.includes("nested")), false);
    assert.equal(accessedEnabled.some((p) => p.includes("secret.key")), false);
    assert.equal(accessedEnabled.some((p) => p.includes(".env")), false);
    assert.equal(accessedEnabled.some((p) => p.includes("host_script.sh")), false);
    assert.equal(invWithProj.agents.some((a) => a.id === "nested-should-ignore"), false);

    const outJson = JSON.stringify(invWithProj);
    assert.equal(outJson.includes(SENTINEL), false);
    assert.equal(outJson.includes("example.invalid"), false);
  });
});

test("B4: importManifest enforces generic-manifest/declared and gap-fills missing fields and dynamic models without re-copying", () => {
  withTempDir((root) => {
    writeAgent(root, "openspec-executor-local.md", FZ1_CONTENT);
    writeProviderConfig(root, makeFz2a());
    const baseInv = discover({ root, allowMetadataProjection: true });

    const suppHash = sha256Hex("pool-p");
    const dynHash = sha256Hex("dyn-model");
    const supplementalManifest = {
      kind: "manifest",
      schemaVersion: 1,
      sources: [
        {
          id: "src-supp-1",
          adapter: "generic-manifest",
          version: "1.0.0",
          label: "Dynamic & Pool Gap-Fill"
        }
      ],
      models: [
        // Gap-fills existing local-provider/model-a without re-copying agents
        {
          id: "local-provider/model-a",
          providerId: "local-provider",
          modelId: "model-a",
          poolRef: "pool-p",
          family: "claude",
          capability: 4,
          cost: 2,
          capacity: 5,
          evidenceRefs: ["ev-supp-pool"]
        },
        // Adds unpersisted dynamic model
        {
          id: "dynamic-provider/model-dyn",
          providerId: "dynamic-provider",
          modelId: "model-dyn",
          poolRef: "pool-p",
          family: "gpt",
          capability: 5,
          cost: 3,
          capacity: 4,
          evidenceRefs: ["ev-supp-dyn"]
        }
      ],
      agents: [],
      pools: [
        {
          id: "pool-p",
          grants: [
            {
              effect: "allow",
              roles: ["executor", "deep", "reviewer"],
              modelRefs: ["local-provider/model-a", "dynamic-provider/model-dyn"],
              evidenceRefs: ["ev-supp-pool"]
            }
          ]
        }
      ],
      evidence: [
        {
          id: "ev-supp-pool",
          sourceRef: "src-supp-1",
          subjectRef: "local-provider/model-a",
          assertion: "pool",
          valueHash: suppHash,
          assurance: "declared"
        },
        {
          id: "ev-supp-dyn",
          sourceRef: "src-supp-1",
          subjectRef: "dynamic-provider/model-dyn",
          assertion: "identity",
          valueHash: dynHash,
          assurance: "declared"
        }
      ],
      diagnostics: []
    };

    // Standalone conversion preserves generic-manifest & declared
    const standalone = importManifest(supplementalManifest);
    validate("inventory", standalone);
    assert.equal(standalone.sources[0].adapter, "generic-manifest");
    assert.equal(standalone.evidence[0].assurance, "declared");

    // Merging onto discovered inventory gap-fills and preserves original local-metadata assurance
    const merged = mergeInventories(baseInv, supplementalManifest);
    validate("inventory", merged);
    assert.equal(merged.agents.length, 1);
    assert.equal(merged.agents[0].id, "openspec-executor-local");
    assert.equal(merged.models.length, 2);

    const localModel = merged.models.find((m) => m.id === "local-provider/model-a");
    assert.equal(localModel.poolRef, "pool-p");
    assert.equal(localModel.family, "claude");
    assert.equal(localModel.capability, 4);
    assert.equal(localModel.cost, 2);
    assert.equal(localModel.capacity, 5);

    const dynModel = merged.models.find((m) => m.id === "dynamic-provider/model-dyn");
    assert.ok(dynModel);
    assert.equal(dynModel.family, "gpt");

    // Ensure zcode source stayed zcode and manifest source stayed generic-manifest
    assert.equal(merged.sources.find((s) => s.id === "zcode-agents").adapter, "zcode");
    assert.equal(merged.sources.find((s) => s.id === "src-supp-1").adapter, "generic-manifest");
    assert.equal(merged.evidence.find((e) => e.id === "ev-supp-pool").assurance, "declared");
    assert.ok(
      merged.evidence.some(
        (e) => e.sourceRef === "zcode-agents" && e.assurance === "local-metadata"
      )
    );

    // Determinism check across repeated merges
    const mergedViaDiscover = discover({
      root,
      allowMetadataProjection: true,
      manifest: JSON.stringify(supplementalManifest)
    });
    assert.deepEqual(canonicalBytes(merged), canonicalBytes(mergedViaDiscover));
  });
});

test("B4: importManifest rejects zcode/local-metadata/host-attested/privileged fields", () => {
  const badZcode = {
    kind: "manifest",
    schemaVersion: 1,
    sources: [{ id: "s1", adapter: "zcode", version: "1", label: "Spoof" }],
    models: [],
    agents: [],
    pools: [],
    evidence: [],
    diagnostics: []
  };
  assert.throws(
    () => importManifest(badZcode),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );

  const badAssurance = {
    kind: "manifest",
    schemaVersion: 1,
    sources: [{ id: "s1", adapter: "generic-manifest", version: "1", label: "S" }],
    models: [],
    agents: [],
    pools: [],
    evidence: [
      {
        id: "e1",
        sourceRef: "s1",
        subjectRef: "s1",
        assertion: "identity",
        valueHash: "a".repeat(64),
        assurance: "local-metadata"
      }
    ],
    diagnostics: []
  };
  assert.throws(
    () => importManifest(badAssurance),
    (err) => err.code === ERROR_CODES.INVALID_SCHEMA
  );
});
