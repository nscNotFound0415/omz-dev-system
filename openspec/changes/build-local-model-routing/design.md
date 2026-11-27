# Design

## Context

In the baseline repository (`/home/ubuntu/workspace/omz-dev-system`, commit `452cfe0`), eight evidence-backed gaps prevent safe zero-chain bootstrapping and trustworthy reviewer gating:
- **E1 (`scripts/resolve_role.mjs:134-147,287-288`)**: Requires an existing static chain, misuses `models[role]`, and fabricates missing Agent names.
- **E2 (`scripts/lib/host.mjs:31-35,152-157`)**: Already defines `ROLE_KEYS` (`planner`, `executor_pool`, `deep_pool`, `reviewer`) and `roleTiers`, which must be reused as the single normalization format.
- **E3 (`scripts/lib/host.mjs:51-89,180-228`)**: Contains author-specific directory fallbacks (`~/agent-new`) and documents ZCode's mixed `provider_config.json` three-shape structure (`FZ2a`/`FZ2b`/`FZ2c`).
- **E4 (`scripts/lib/families.mjs:8-21`)**: Gateway mapping does not constitute account-pool isolation evidence (`provider !== pool`).
- **E5 (`scripts/lib/host.mjs:251-302`, `scripts/lib/identity.mjs:33-37,59-62`)**: Maps declared `tools` directly to `writable`, passes through unknown permissions, and treats `Bash`-only agents as non-writable despite shell write capability; also holds role-naming conventions.
- **E6 (`scripts/materialize_agents.mjs`, `scripts/install.sh`)**: `dry-run` paths can still trigger `mkdir` side effects.
- **E7 (`.github/workflows/ci.yml`, `scripts/verify_benchmarks.sh`, `dependencies/package.json`)**: CI runs only `bash -n` on `scripts/test_resolve_role.sh`, `verify_benchmarks.sh` hits network by default, and `dependencies/package.json` `test:offline` points to `scripts/...` instead of `../scripts/...`.
- **E8**: Prior `v1` standalone (`13/13`) and `v2` synthetic projection (`3/3`) checks do not verify the v4 specification.

No implementation or verification gate has been executed yet. Work is strictly scoped to `/home/ubuntu/workspace/omz-dev-system` without touching `/home/ubuntu/agent-new` or reading real credential files.

## Goals / Non-Goals

**Goals:**
- Bootstrap model/agent inventories from zero pre-existing chains via bounded read-only ZCode scanning and generic sanitized manifests.
- Enforce strict separation between public advisory outputs (**Path P**) and privileged host-controlled routing/dispatch (**Path H**).
- Guarantee cross-OS byte-identical `Plan` generation via frozen schemas, NFC + unsigned UTF-8 tie-breaking, two-pool degradation (`W1`/`W2`), and static/runtime non-same-family Reviewer exclusion.
- Isolate modules A–F with disjoint file ownership, parallel DAG execution after Module A freezes, standard `node:test` suites, and independent non-author verification logs.

**Non-Goals:**
- Building custom authentication, cryptographic signing, or long-term ledger platforms.
- Claiming that skill scripts can intercept or block native host agent spawns when host control-plane isolation is absent.
- Claiming native WorkBuddy support or proving real ZCode control-plane isolation without real host evidence.
- Adding third-party runtime dependencies or running network probes by default in CLI or CI.

## Decisions

### 1. Strict P / H Two-Path Separation
- **Path P (Public CLI `scripts/local_routing.mjs`)**: Permanently advisory-only. Every resolution outputs `Advisory` with `dispatchable: false` and `reviewerAcceptance: "unavailable"`. High-privilege context/confirmation flags (`--context`, `--confirm-host-context`, or forged auth flags) are absent and rejected with exit code `2`; `--require-reviewer-check` always exits `3` (`INDEPENDENT_REVIEW_UNAVAILABLE`). Public `--probe` validates candidate reachability only and never produces host health proof or dispatch authorization.
- **Path H (Trusted Host Router `createHostRouter(hostPort)`)**: Exported by `scripts/lib/host_router.mjs` for invocation solely inside a privileged orchestrator process holding a real `hostPort` closure (`readSnapshot(role)`, `probe(candidate, limits)`, `spawn(candidate, scope, expectedRevision)`). `hostPort` is never deserialized from JSON or environment flags. Worker subprocesses importing the module or constructing a fake `hostPort` affect only their own process and gain zero parent spawn capability. If `authority.controlPlaneIsolated !== true` or `coverage !== "complete"`, Path H returns `HostOutcome` (`status: "blocked"`, `reason: "HOST_CONTROL_UNAVAILABLE"`), leaving Path P as the sole available mode.
- *Alternative rejected*: Allowing a `--context <json>` + `--confirm-host-context` CLI flag (v3 design) — rejected because worker-controllable JSON/flags cannot serve as a trust boundary.

### 2. Bounded ZCode Read-Only Projection and Generic Sanitized Manifest
- **ZCode Adapter (`scripts/lib/adapters/zcode.mjs`)**: Default root is `os.homedir()/.zcode`. Explicit `--root <dir>` replaces the root completely without stacking `HOME`, `cwd`, or environment provider paths, without recursion, without executing host scripts, and without scanning standalone key files.
- Scans `<root>/agents/*.md` frontmatter (`FZ1`: `name` defaults to filename, conflicts rejected; missing `model` retains Agent diagnostic without inventing a model) and opt-in (`--allow-metadata-projection`) `<root>/v2/provider_config.json` across the three known layouts (`FZ2a`: `config.providerConfigRules[]`; `FZ2b`: `config.providerConfigRules.providerRules[]`; `FZ2c`: `{"entry": <rule>}`). Only `providerId` (fallback `id`, conflict rejected) is projected; `access`, `api`, `baseUrl`, and credentials are never copied, returned, or echoed. In-memory parsing is explicitly disclosed as unable to guarantee GC zeroing and is never described as streaming.
- First-version `Model` catalog is deduplicated from discovered Agent `provider/model` references (never misrepresenting provider rules as a full model catalog).
- `tools` (inline array or YAML list) maps strictly to `declaredAccess`: `Write`/`Edit` -> `write-capable`; else `Bash` -> `shell-capable`; only `Read`/read-only tools -> `read-declared`; missing/empty/unknown -> `unknown`. `Bash`-only is never `read-declared` and never proves a sandbox. Prefix-based `roleSource: "host-convention"` suggestions (`omz-planner`/`openspec-planner`, `omz-reviewer`/`openspec-reviewer`, `omz-executor`/`openspec-executor`, `omz-deep`, `omz-junior`, plus `openspec-executor` -> `deep`, full word or `-` suffix) are advisory candidate hints only.
- Bounded scan limits: `1 MiB` max file size, `64 KiB` max frontmatter, `10000` max total files, root containment via `realpath`/file identity (blocking symlink/Windows reparse escapes with exit `5` / `PATH_OUTSIDE_ROOT`).
- **Manifest Adapter (`scripts/lib/adapters/manifest.mjs`)**: Forces `adapter: "generic-manifest"` and `assurance: "declared"`, rejects `zcode`/`local-metadata`/`host-attested`/privileged runtime fields, and supplements missing fields or unpersisted dynamic models without requiring manual duplication of discovered inventory.

### 3. Frozen Contracts, Static Ranking, and W1/W2 Two-Pool Degradation
- **Module A (`routing_contract.mjs`)**: Enforces `schemaVersion: 1`, strict enum/field/reference validation, duplicate-key rejection, and canonical JSON (`UTF-8`/`LF`, `NFC`, unsigned UTF-8 sorted keys, sorted sets, preserved tier/attempt ordering, lowercase SHA-256 hashes). `Policy` (`minimum`, `plannerCostLimit` default `3`, `bindings`, `roleOverrides`, `poolExceptions`) influences ranking/filtering/shared-pool metadata only and never confers OS, account, pool, sandbox, or acceptance rights.
- **Module C (`static_ranking.mjs`)**: Scores are integers `0..5`. Ordering tuples: `(capability desc, cost asc, capacity desc)` for `planner`/`deep`/`reviewer`; `(capacity desc, cost asc, capability desc)` for `executor`. Planner unknown cost or `cost > plannerCostLimit` fails static eligibility. Ties break deterministically via NFC + unsigned UTF-8 byte order (never `localeCompare` or filesystem order; Windows drive/separator path equivalence never merges model IDs).
- **Pool Selection & Degradation**: Maximizes distinct primary `poolRef` across the 4 roles first, then breaks ties in `Planner -> Executor -> Deep -> Reviewer` order; each role's tier list deduplicates by `poolRef` keeping the role's best model (`provider !== pool`; unknown pool is not distinct). `< 4` distinct primary pools sets `degraded: true`, `poolCompliant: false`, `missingPools: 4 - distinctPrimaryPools`. Shared pools require exact `role × modelRef` `poolExceptions` and non-same-family eligibility to set `staticEligible: true` (**W2** positive static path; **W1** unauthorized enterprise pool denied via `deny`-first `Pool` grants).
- **Reviewer Exclusion**: Static `generate()` excludes the union of reachable `Planner`/`Executor`/`Deep` families (`NO_INDEPENDENT_REVIEWER` if empty). Runtime Path H `reviewer_guard.mjs` excludes the union of ALL `Actual` executions (including non-four-role, auxiliary, custom `roleLabel`, failed, and cancelled invocations) and blocks on any unknown identity/family, incomplete parent closure, `coverage !== "complete"`, `quiescent !== true`, or `started`/`unknown` status.

### 4. Role-Specific Host Dispatch Gates and Frozen Run Chains
- **Planner (Initial)**: Allows empty `executions`, `artifactHash: null`, and `specApproval: null`; requires frozen eligible `Plan`, subsequent non-same-family Reviewer candidate, authorized task/artifact scope, real `registered` + `planner-scoped` sandbox, `complete` isolated coverage with zero unknown calls, and `passed` host probe.
- **Executor / Deep**: Additionally requires host-approved `specApproval` for current `taskId`, `workspace-scoped` + `allowedPaths` write permissions, all prior/active calls identified, and remaining independent Reviewer after adding candidate.
- **Reviewer**: Requires bound `artifactHash` + `specApproval`, `coverage: "complete"`, `quiescent: true`, complete parent closure, all invocations terminated, real `read-only` sandbox, exclusion of ALL `Actual` families, and `passed` host probe.
- **Frozen Run Chains**: Per run, hashes and `chainId` are frozen; host tracks `attempts` starting at `#0` (`success` retains tier, `model-failed`/`timeout` advances tier, `pool-failed`/`auth-failed` skips pool; replay detects backward/unexplained jumps; config hash mismatch -> `HOST_PLAN_MISMATCH`; `revision` change -> `HOST_REVISION_CHANGED`; Reviewer exhaustion -> `exhausted` / `CHAIN_EXHAUSTED` with zero out-of-chain fallback).

### 5. Module Ownership, DAG Concurrency, and Independent Written Gates
- **A (`routing_contract.mjs`)**: Must freeze first.
- **B (`discovery.mjs`, `adapters/{zcode,manifest}.mjs`), C (`static_ranking.mjs`), D (`reviewer_guard.mjs`, `host_router.mjs`), and F test/doc scaffolding**: Authored in parallel after A freezes (D injects mock `probe` without touching E's `probe.mjs`).
- **E (`local_routing.mjs`, `resolve_role.{mjs,sh}`, `lib/{host,families,identity,probe}.mjs`, `materialize_agents.mjs`, `install.sh`, `verify_benchmarks.sh`, legacy tests)**: Integrates after B, C, and D pass their independent module gates.
- **F E2E & Final Gate**: Executes after E integrates.
- Every module A–F requires a non-author independent judge running that module's `node --test` command (exit `0`, zero `skip`/`todo`/`cancel`, 100% scenario coverage) and writing a verification record at `openspec/changes/build-local-model-routing/verification/<module>.md`.

## Risks / Trade-offs

- **In-memory Credential Parsing**: Parsing `provider_config.json` in memory when `--allow-metadata-projection` is enabled leaves raw credentials transiently in V8 heap without guaranteed GC zeroing -> *Mitigation*: disabled by default, immediate allowlist projection of `providerId` only, zero persistence/echo/forwarding, verified via credential sentinel and file-access audit tests (`B4`, `E3`).
- **Absence of Real Host Control-Plane Isolation**: Real ZCode or host environments may lack worker-inaccessible control-plane isolation -> *Mitigation*: Path H explicitly fails closed with `HOST_CONTROL_UNAVAILABLE`, fake-host tests clearly disclose they do not prove real ZCode isolation, and documentation restricts delivered capability to Path P advisory mode unless real host isolation evidence is attached.
- **Legacy Breaking Migrations**: Rejecting bare-name mode in `resolve_role.mjs` with exit `2`, disabling implicit `mkdir` in `install.sh --dry-run`, disabling default network calls in `verify_benchmarks.sh`, and removing `~/agent-new` fallback paths break implicit legacy invocations -> *Mitigation*: explicit disclosure and migration guidance in `README.md`, `SKILL.md`, `CHANGELOG.md`, and `docs/*`, plus preserved legacy regression suites (`test_standalone.mjs`, `test_identity_backfill.mjs`, `test_resolve_role.sh --offline`).
