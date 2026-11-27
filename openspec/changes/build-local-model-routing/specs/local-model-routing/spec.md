# Spec Delta

## Purpose

Provide deterministic local model/agent inventory discovery, frozen routing contracts, static ranking with two-pool degradation, advisory-only public CLI reporting (Path P), and isolated host-controlled routing and non-same-family reviewer dispatch gating (Path H).

## ADDED Requirements

### Requirement: Frozen Contract Schemas and Canonical Serialization (Module A)
`scripts/lib/routing_contract.mjs` (`parseDocument(text)`, `validate(kind, value)`, `canonicalBytes(value)`) MUST enforce `schemaVersion: 1`, strict field/type/enum/reference validation, duplicate-key rejection, and deterministic UTF-8/LF canonical serialization across all routing schemas while rejecting authority spoofing.

#### Scenario: A1 Frozen Schema Validation and Canonical Byte Determinism
- **WHEN** `parseDocument`, `validate`, and `canonicalBytes` process `Manifest`, `Inventory`, `Model`, `Agent`, `Pool`, `Evidence`, `Policy`, `Plan`, `Advisory`, `Diagnostic`, `Result`, `Attempt`, and `ProbeConfig` documents
- **THEN** all documents enforce `kind` and `schemaVersion: 1`, `role` in `planner|executor|deep|reviewer` (unknown `null`), non-empty NFC `id` strings, lowercase SHA-256 hashes, integer scores `0..5`, and exact schema fields:
  - `Manifest`/`Inventory`: `{kind: manifest|inventory, schemaVersion: 1, sources: [{id, adapter: zcode|generic-manifest, version, label}], models: [Model], agents: [Agent], pools: [Pool], evidence: [Evidence], diagnostics: [Diagnostic]}`
  - `Model`: `{id, providerId, modelId, poolRef: null|id, family: null|string, capability: null|int, cost: null|int, capacity: null|int, evidenceRefs: [id]}`
  - `Agent`: `{id, name, modelRef: null|id, roles: [role], roleSource: explicit|host-convention|policy|unknown, tools: [string], declaredAccess: write-capable|shell-capable|read-declared|unknown, evidenceRefs: [id]}`
  - `Pool`: `{id, grants: [{effect: allow|deny, roles: [role], modelRefs: [id], evidenceRefs: [id]}]}`
  - `Evidence`: `{id, sourceRef, subjectRef, assertion: identity|role|pool|authorization|capability|cost|capacity|family|tools, valueHash, assurance: declared|local-metadata}`
  - `Policy`: `{kind: policy, schemaVersion: 1, minimum: {<role>: int}, plannerCostLimit: int, bindings: [{role, modelRef, agentRef}], roleOverrides: [{agentRef, roles: [role]}], poolExceptions: [{poolRef, roles: [role], modelRefs: [id], evidenceRef}]}` with defaults `minimum=1` per role, `plannerCostLimit=3`, empty arrays, and zero pre-seeded author exceptions
  - `Plan`: `{kind: plan, schemaVersion: 1, algorithmVersion: 1, inventoryHash, policyHash, chainId, tiers: {<role>: [{modelRef, agentRef, poolRef}]}, staticEligible: boolean, degraded: boolean, poolCompliant: boolean, distinctPrimaryPools, missingPools, excluded: [Diagnostic]}`
  - `Advisory`: `{kind: advisory, schemaVersion: 1, role, candidate: null|{tier, agentRef, modelRef, poolRef}, dispatchable: false, reviewerAcceptance: "unavailable", health: unverified|passed|failed, diagnostics: [Diagnostic]}`
  - `Result`: `{kind: result, schemaVersion: 1, ok: boolean, data: null|Inventory|Plan|Advisory, attempts: [Attempt], diagnostics: [Diagnostic]}` and `Attempt`: `{role, tier: nonneg-int, outcome: success|model-failed|pool-failed|auth-failed|timeout|cancelled}`
  - `ProbeConfig`: `{kind: probe-config, schemaVersion: 1, targets: [{providerId, baseUrl, credentialEnv: null|string}], timeoutMs: 1..20000, maxAttempts: 1..32, maxOutputTokens: 1..128}`
- **AND** unknown fields, unsupported versions, duplicate JSON keys, and dangling references are rejected
- **AND** `canonicalBytes` emits UTF-8 with LF newlines, NFC-normalized strings, integer numbers, UTF-8 byte-sorted object keys, sorted sets, preserved `tiers`/`attempts` ordering, and matching golden SHA-256 hashes.

#### Scenario: A2 Manifest Source Integrity and Policy Authority Boundary
- **WHEN** a `manifest` document or worker `Policy` document is validated or imported
- **THEN** `manifest` enforces `adapter: "generic-manifest"` and `assurance: "declared"`, rejects `zcode`, `local-metadata`, `host-attested`, and privileged runtime fields, and never upgrades source assurance when converted to `Inventory`
- **AND** `Inventory` `local-metadata` assurance is produced exclusively by Module B local discovery and cannot serve as Path H real authority
- **AND** `Policy` adjusts ranking, candidate filtering, and shared-pool metadata only without conferring OS permissions, enterprise account access, real pool exemptions, sandbox guarantees, or reviewer acceptance
- **AND** `Diagnostic` (`{code, severity: info|warning|error, subjectRef: null|id, field: null|schema-path}`) contains zero free-form text, raw exceptions, account identifiers, absolute paths, or HTTP response bodies.

### Requirement: Local ZCode Read-Only Discovery and Projection (Module B)
`scripts/lib/discovery.mjs` and `scripts/lib/adapters/{zcode,manifest}.mjs` (`discover({root, allowMetadataProjection}, io) -> Inventory`, `importManifest(value) -> Inventory`) SHALL perform bounded, read-only local discovery without executing host scripts, stacking fallback paths, or leaking credentials.

#### Scenario: B1 Synthetic FZ1 Agent Frontmatter and FZ2a/FZ2b/FZ2c Three-Shape Provider Projection
- **WHEN** `discover` scans synthetic fixture `FZ1` (`openspec-executor-local.md` with frontmatter `name: openspec-executor-local`, `model: local-provider/model-a`, `tools: [Read, Bash, Write, Edit]`) and `FZ2a` (`config.providerConfigRules`), `FZ2b` (`config.providerConfigRules.providerRules`), and `FZ2c` (`{"entry": <rule>}`) with `allowMetadataProjection: true`
- **THEN** `FZ1` parses frontmatter only, falls back to filename if `name` is missing, rejects conflicting duplicate `name` values, preserves an Agent diagnostic without inventing a model when `model` is missing, and deduplicates `Model` entries strictly from discovered Agent `provider/model` references without misrepresenting provider rules as a full model catalog
- **AND** `FZ2a`, `FZ2b`, and `FZ2c` project only `providerId` (falling back to `id`, rejecting contradictory dual fields) and never project `access`, `api`, `baseUrl`, or credential fields.

#### Scenario: B2 Exhaustive Discovery Edge Boundaries and Resource Limits
- **WHEN** `discover` encounters edge conditions across synthetic fixtures
- **THEN** every named boundary produces deterministic diagnostics and status behavior without hiding input-source errors behind empty success:
  - Missing or unreadable root or `agents` directory -> exits `5` (or `2` on invalid input contract)
  - Empty valid inventory -> succeeds with empty `models`/`agents`
  - Unreadable individual Agent file, oversized file (`> 1 MiB`), or oversized frontmatter (`> 64 KiB`) -> isolated Agent diagnostic and continued scan for single bad Agent, or exit `5` (`DISCOVERY_LIMIT_EXCEEDED`) when global scan limits (`> 10000` files or limit exceeded) trigger without claiming complete inventory
  - Missing, malformed, or duplicate-key frontmatter -> isolated Agent diagnostic and continued scan
  - Duplicate `name`, alias collision, or NFC collision -> rejected deterministically
  - Missing or malformed `model` -> Agent preserved with diagnostic, no fabricated model
  - Orphan provider -> retained in sources/diagnostics without inventing models
  - Corrupt or unknown three-shape `provider_config.json` -> exits `5` (`UNSUPPORTED_SOURCE_VERSION` / `IO_FAILED`) while attaching already-collected safe results
  - Missing `provider_config.json` or disabled metadata projection -> warning (`METADATA_PROJECTION_REQUIRED`) while still outputting discovered Agent inventory
  - Explicit `--root` isolation -> zero leakage from `HOME`, `cwd`, or environment provider paths
  - Symlink or Windows reparse point escaping root -> rejected with `PATH_OUTSIDE_ROOT` (exit `5`)
  - Non-ASCII Chinese paths, UNC paths, spaces, and case-preserving/insensitive path aliases -> deduplicated safely by `realpath`/file identity without merging model IDs
  - Unknown `tools`, missing `roles`, and unpersisted dynamic models -> handled via explicit `unknown` / `host-convention` / `manifest` gap-fill diagnostics.

#### Scenario: B3 Tools Declaration Parsing and Host-Convention Role Suggestions
- **WHEN** Agent frontmatter declares `tools` (inline array or YAML list) and lacks explicit `roles`
- **THEN** tool names map strictly to `declaredAccess`: `Write` or `Edit` -> `write-capable`; else `Bash` -> `shell-capable`; only `Read`/read-only tools -> `read-declared`; missing, empty, or unknown tools -> `unknown`
- **AND** `Bash`-only is never classified as `read-declared`, and `declaredAccess` never proves a runtime sandbox
- **AND** missing `roles` receive `roleSource: "host-convention"` candidate suggestions matched by full prefix or `<prefix>-`: `omz-planner`/`openspec-planner` -> `planner`; `omz-reviewer`/`openspec-reviewer` -> `reviewer`; `omz-executor`/`openspec-executor` -> `executor`; `omz-deep` -> `deep`; `omz-junior` -> `executor`/`deep`; `openspec-executor` -> also `deep`, without deriving permissions, capabilities, or host registration.

#### Scenario: B4 Explicit Root Replacement, Dynamic Model Gaps, and Credential Sentinel Audit
- **WHEN** `--root <dir>` overrides default `os.homedir()/.zcode`, `--allow-metadata-projection` is enabled with synthetic credential sentinel `"SYNTHETIC_SECRET"`, and `importManifest` supplements missing metadata or unpersisted dynamic models
- **THEN** `--root` completely replaces the default root with zero stacking of `HOME`/`cwd`/env provider paths, zero directory recursion, zero host script execution, and zero standalone key-file scanning
- **AND** opt-in metadata projection parses in memory for immediate allowlist projection, explicitly acknowledges GC cannot guarantee zeroing, never claims streaming, and passes sentinel and file-access audit checks with zero credential output, copying, or raw error echoing
- **AND** `importManifest` merges supplemental fields or dynamic models without requiring manual re-entry of the already-discovered inventory.

### Requirement: Deterministic Static Ranking and Two-Pool Degradation (Module C)
`scripts/lib/static_ranking.mjs` (`generate(inventory, policy, legacy?) -> Plan`) MUST deterministically rank candidates, enforce role-specific tuples and planner cost bounds, compute W1/W2 two-pool degradation and shared-pool exceptions, and reject identity or binding ambiguities without consulting clocks, paths, or network probes.

#### Scenario: C1 Four-Pool Optimal Selection and Per-Role Pool Deduplication
- **WHEN** `generate` evaluates an inventory with candidate models across pools
- **THEN** scores satisfy `capability` higher-better, `cost` lower-better, and `capacity` higher-better: `(capability desc, cost asc, capacity desc)` for `planner`/`deep`/`reviewer` and `(capacity desc, cost asc, capability desc)` for `executor`
- **AND** `planner` candidates with unknown `cost` or `cost > plannerCostLimit` (default `3`) fail cost eligibility, while non-planner roles sort unknown `cost`/`capacity` after known values
- **AND** primary four-role selection maximizes `distinctPrimaryPools` first and breaks ties in `Planner -> Executor -> Deep -> Reviewer` priority order
- **AND** each role's tier list deduplicates by `poolRef` keeping only that role's highest-ranked model per pool (`provider !== pool`; unknown `poolRef` never counts as a distinct pool).

#### Scenario: C2 W1 Authorization Scope and Deny-First Semantics
- **WHEN** scenario `W1` runs with Windows personal pool `P` authorized and enterprise pool `E` unauthorized (or authorized solely for `executor` × `model-x`)
- **THEN** only pool `P` is valid for general roles (`missingPools: 3`), `E`'s narrow grant does not expand to other roles or models, `deny` overrides `allow`, unmatched grants evaluate to `unknown`, and empty scope arrays never match all roles or models.

#### Scenario: C3 W2 Two-Pool Shared Positive Static Eligibility
- **WHEN** scenario `W2` runs with pool `P` carrying distinct-family `Planner` and `Reviewer` models and pool `E` carrying a third-family `Executor` and `Deep` pair, with both pools authorized and exact `role × modelRef` `poolExceptions` declared
- **THEN** `Plan` sets `degraded: true`, `poolCompliant: false`, `missingPools: 2`, `distinctPrimaryPools: 2`, and `staticEligible: true` without mislabeling the plan as four-pool compliant.

#### Scenario: C4 Binding Conflicts, Ambiguous Identity, and Missing Metadata
- **WHEN** multiple Agents match a role/model without a unique binding, contradictory/duplicate/mismatched `modelRef` bindings exist, partial discovery lacks `pool`/`authorization`/`capability`/`family`, or a `legacy` chain is imported
- **THEN** unresolvable multi-agent matches fail with `AMBIGUOUS_IDENTITY` and invalid bindings fail with `BINDING_CONFLICT`
- **AND** partial inventories retain Agents/models with itemized missing-field diagnostics (`POOL_UNKNOWN`, `AUTH_UNKNOWN`, `CAPABILITY_UNKNOWN`, `FAMILY_UNKNOWN`, `METADATA_MISSING`) and `staticEligible: false` rather than discarding models or guessing from names
- **AND** explicit `legacy` chains normalize via `roleTiers` (`planner`, `executor_pool`, `deep_pool`, `reviewer`) and intersect the discovered inventory while preserving original tier order without expanding inventory or grants.

#### Scenario: C5 Non-ASCII NFC Tie-Breaking and Cross-OS Byte Determinism
- **WHEN** identical logical inputs containing non-ASCII NFC/NFD strings, Windows drive/separator path variants, and reversed agent/model array orders are passed to `generate`
- **THEN** IDs are case-sensitive NFC strings, NFC collisions are rejected, ties break deterministically by unsigned UTF-8 byte order (never `localeCompare` or directory order), path identity deduplication never merges distinct model IDs, and `Plan` contains zero paths, timestamps, or probe results so `canonicalBytes(plan)` matches across OSes.

#### Scenario: C6 Static Independent Reviewer Exclusion
- **WHEN** `generate` selects candidates for `reviewer`
- **THEN** all models sharing a `family` with the union of reachable `Planner`, `Executor`, and `Deep` tiers in the `Plan` are excluded, and an empty difference set marks `staticEligible: false` with `NO_INDEPENDENT_REVIEWER`.

### Requirement: Advisory-Only Public CLI and Explicit Controlled Probing (Module E)
`scripts/local_routing.mjs` (`discover`, `generate`, `validate`, `resolve`) SHALL operate strictly as an advisory Path P interface (`dispatchable: false`, `reviewerAcceptance: "unavailable"`), enforce deterministic exit codes `0`/`2`/`3`/`4`/`5`, perform zero default network I/O, and block forged privilege arguments.

#### Scenario: E1 Public CLI Command Surface and Authorization Flag Rejection
- **WHEN** `node scripts/local_routing.mjs` is invoked with `discover --adapter zcode [--root <dir>] [--allow-metadata-projection]`, `discover --adapter manifest --input <json>`, `generate --inventory <json> [--policy <json>] [--existing-chain <json>]`, `validate --inventory <json> --policy <json> --plan <json> [--require-static-eligible]`, or `resolve --role <role> --inventory <json> --policy <json> --plan <json> [--probe --allow-network --probe-config <json>] [--require-reviewer-check]`
- **THEN** stdout outputs canonical JSON `Result` (`stderr` fixed diagnostics only) and `--out` creates a new regular file only without following symlinks
- **AND** `--context`, `--confirm-host-context`, and any forged privileged flags or authorization JSON payloads exit `2` (`INVALID_ARGUMENT`/`INVALID_SCHEMA`)
- **AND** `--require-reviewer-check` always exits `3` (`INDEPENDENT_REVIEW_UNAVAILABLE`), `validate --require-static-eligible` on an ineligible plan exits `3` (`STATIC_REQUIREMENT_FAILED`), exhaustion exits `4` (`CHAIN_EXHAUSTED`/`PROBE_BUDGET_EXHAUSTED`), and I/O, root-escape, or scan-limit errors exit `5` (`IO_FAILED`, `UNSUPPORTED_SOURCE_VERSION`, `PATH_OUTSIDE_ROOT`, `DISCOVERY_LIMIT_EXCEEDED`)
- **AND** every `Advisory` response maintains `dispatchable: false`, `reviewerAcceptance: "unavailable"`, and never emits Path H approval tickets or reusable authorization tokens.

#### Scenario: E2 Controlled Public Loopback Probe and Sequential Tier Fallback
- **WHEN** `resolve` runs with `--probe --allow-network --probe-config <json>` against a controlled loopback server
- **THEN** `ProbeConfig` requires all three flags, allows HTTPS or loopback test HTTP only (rejecting URL userinfo, query strings, fragments, and redirects), reads `credentialEnv` strictly in-process for the `Authorization` header without persisting or logging secrets or reading `provider_config.json` credentials, and sends OpenAI `chat/completions` with frozen `modelId`, single `"ok"`, `stream: false`, and `max_tokens <= maxOutputTokens` (`1..128`)
- **AND** each tier gets at most 1 attempt with response `<= 64 KiB` and `timeoutMs` (`1..20000`), requiring `2xx` plus valid `choices[].message` text to mark `health: "passed"`
- **AND** `429`, timeout, `5xx`, non-auth `4xx`, and invalid `2xx` payloads fall back sequentially within the fixed `Plan` chain, `401`/`403` skip the entire pool, exhaustion/failure yields `candidate: null` and exit `4`, and even a `passed` public probe keeps `dispatchable: false` and cannot act as Path H health evidence.

#### Scenario: E3 Zero Default Network Side Effects, Secret Redaction, and Legacy Wrapper Compatibility
- **WHEN** public CLI commands run without `--probe --allow-network` or legacy `scripts/resolve_role.{mjs,sh}` wrappers run
- **THEN** zero outbound network connections occur, zero writes touch user config or `~/.zcode`, and zero credentials or upstream response bodies appear in stdout, stderr, or `Diagnostic` records
- **AND** `resolve_role.{mjs,sh}`, `host.mjs`, `families.mjs`, and `identity.mjs` unify on `ROLE_KEYS`/`roleTiers`, eliminate fabricated Agent names and author fallback paths (`~/agent-new`), pass through JSON and failure statuses cleanly, and exit `2` on legacy bare-name mode.

### Requirement: Trusted Host Control Plane and Isolation Boundary (Module D)
`scripts/lib/host_router.mjs` (`createHostRouter(hostPort) -> {dispatchNext(role)}`) and `scripts/lib/reviewer_guard.mjs` MUST execute solely inside a privileged host orchestrator holding an in-process `hostPort` closure (`readSnapshot`, `probe`, `spawn`) and fail closed with `HOST_CONTROL_UNAVAILABLE` whenever real control-plane isolation is absent.

#### Scenario: D1 Worker Forgery Resistance and Missing Isolation Fallback
- **WHEN** a worker supplies forged Context/confirm flags, forged `Policy` grants, forged `manifest` sources, forged registrations/health proofs, or imports Module D in a worker process to construct a fake `hostPort`, OR when `authority.controlPlaneIsolated` is false or `coverage !== "complete"`
- **THEN** the protected parent host's `spawn` invocation count remains `0` and the worker obtains zero parent control-plane capability
- **AND** lacking real control-plane isolation returns `HostOutcome` `{schemaVersion: 1, status: "blocked", invocationId: null, role, tier: null, reason: "HOST_CONTROL_UNAVAILABLE"}` without constructing a custom authentication platform, leaving Path P advisory mode as the only available surface.

#### Scenario: D2 Fake-Host End-to-End Multi-Role Positive Dispatch
- **WHEN** a test parent orchestrator holds protected approved copies, an in-memory `HostSnapshot` scheduling log, a loopback fake probe endpoint, and a countable `spawn` closure while an unprivileged worker subprocess holds only the public CLI and an isolated temp directory
- **THEN** Path H sequentially executes real `spawn` calls with verified identity and receipts across `Planner` (initial), host spec-approval recording, `Executor`/`Deep`, quiescent artifact capture, and non-same-family `Reviewer`
- **AND** verification artifacts explicitly note that the fake-host harness validates the Path H interface contract and does not prove real ZCode control-plane isolation.

### Requirement: Role-Specific Host Dispatch Gates, Full-Actual Reviewer Guard, and Frozen Chain Progression (Module D)
Path H dispatch gates MUST enforce minimum per-role preconditions, block on any incomplete or unknown `Actual` execution across the full non-four-role closure, require live `passed` probes, and strictly follow frozen per-run chains without re-ranking or unauthorized jumps.

#### Scenario: D3 Full-Actual Non-Same-Family Reviewer Exclusion and Completeness Blocking
- **WHEN** `HostSnapshot` (`executions: [Actual]`) is evaluated for `Reviewer` dispatch
- **THEN** `Actual` (`{invocationId, parentId, roleLabel, agentId, providerId, modelId, poolId, family, status}`) includes all actual invocations regardless of `roleLabel` or Plan membership—including auxiliary agents, custom roles, Planner, sub-invocations, fallbacks, failed, and cancelled runs
- **AND** any unknown identity/family, incomplete `parentId` closure, `coverage !== "complete"`, `quiescent !== true`, non-terminated status (`started`/`unknown`), or missing bound `artifactHash`/`specApproval` blocks Reviewer dispatch with `HOST_EVIDENCE_INCOMPLETE`, `HOST_IDENTITY_UNKNOWN`, or `HOST_REVIEWER_UNAVAILABLE`
- **AND** eligible `Reviewer` candidates must exclude the union of families across ALL `Actual` records.

#### Scenario: D4 Tools Declaration vs Real Host Sandbox and Scope Enforcement
- **WHEN** host gates evaluate `Registration` (`registered`, `effectivePermissions`, `sandbox`), `Authority` (`grants`, `poolExceptions`, `networkAllowed`, `controlPlaneIsolated`), and `requestedScope` (`taskId`, `artifactHash`, `allowedPaths`, `specApproval`)
- **THEN** declared `tools` (`read-declared` + `Bash`) never substitute for real host `sandbox` or `effectivePermissions`
- **AND** `Planner` initial dispatch allows empty `executions`, `artifactHash: null`, and `specApproval: null`, requiring a frozen eligible `Plan`, an available future non-same-family Reviewer, authorized task/artifact scope, `registered: true`, `planner-scoped` sandbox, `coverage: "complete"`, and `passed` probe
- **AND** `Executor`/`Deep` additionally require host-recorded `specApproval` for the current `taskId`, `workspace-scoped` + `allowedPaths` write permissions, all prior/active invocations identified, and a surviving independent Reviewer after adding the candidate without self-approving specs or widening paths
- **AND** `Reviewer` requires real `read-only` sandbox, and out-of-scope or unauthorized requests return `status: "blocked"` with `HOST_PERMISSION_DENIED` or `HOST_SCOPE_UNAPPROVED`.

#### Scenario: D5 Mandatory Passed Host Probe and Pre-Spawn Re-Verification
- **WHEN** `hostPort.probe` returns `failed`/`unverified` or `candidate` is `null`
- **THEN** `hostPort.spawn` is invoked `0` times and `HostOutcome` returns `status: "blocked"` (`HOST_PROBE_FAILED`) or `status: "exhausted"` (`CHAIN_EXHAUSTED`)
- **AND** even after a `passed` probe, `hostPort.spawn(candidate, scope, expectedRevision)` atomically re-verifies `revision`, approved scope, health result, and role sandbox before spawning.

#### Scenario: D6 Frozen Chain Progression, Revision Mismatch, and Reviewer Exhaustion
- **WHEN** a run advances across `attempts`, encounters `revision` or frozen hash mismatches, or exhausts `Reviewer` tiers
- **THEN** each run freezes `frozenHashes` (`inventory`, `policy`, `plan`) and `chainId` without creating a long-term skill ledger; each role starts at tier `#0`, `success` retains tier, `model-failed`/`timeout` advances tier, and `pool-failed`/`auth-failed` skips the pool while replay rejects backward or unexplained tier jumps
- **AND** hash mismatches return `HOST_PLAN_MISMATCH`, `revision` changes (even after a prior `passed` probe) return `HOST_REVISION_CHANGED` without spawning, and `Reviewer` final-tier exhaustion returns `status: "exhausted"`, `reason: "CHAIN_EXHAUSTED"` without selecting an out-of-chain judge.

### Requirement: End-to-End Integration, Legacy Script Safety, CI, and Documentation Migration (Modules E and F)
The integrated system SHALL pass cross-process E2E verification (`F1`–`F3`), eliminate dry-run `mkdir` and default network side effects in legacy scripts, repair `dependencies/package.json`, enforce offline Ubuntu/Windows Node 20 CI, and disclose breaking migrations and Path H real isolation status.

#### Scenario: F1 Cross-Process Discovery-to-Fake-Host Positive Workflow
- **WHEN** an end-to-end test runs local synthetic ZCode discovery -> manifest gap-fill only -> `generate` -> `validate` -> public advisory CLI -> isolated fake-host parent orchestrator reading protected approved copies
- **THEN** the complete `D2` sequence (`Planner` initial -> spec approval -> `Executor`/`Deep` -> quiescent artifact -> non-same-family `Reviewer`) succeeds with real fake-host `spawn` receipts.

#### Scenario: F2 Cross-Process Worker Forgery Attack Isolation
- **WHEN** a separate worker subprocess injects forged `Policy`, `Context`, `Registration`, `health`, CLI flags, and direct Module D imports trying to force parent dispatch
- **THEN** the protected parent control plane rejects all forged inputs and keeps parent `spawn` count at `0`, verified directly on the parent control plane rather than only asserting a CLI boolean field.

#### Scenario: F3 Two-Pool Acceptance/Denial, Zero Side-Effect Defaults, and CI/Docs Migration
- **WHEN** `routing-e2e.test.mjs`, legacy scripts, CI workflows, and documentation checks run
- **THEN** `W2` two-pool shared positive dispatch and `W1` unauthorized enterprise denial are verified end-to-end, and absent Path H isolation degrades cleanly to Path P advisory-only reporting without claiming independent acceptance
- **AND** `install.sh` defaults to side-effect-free `dry-run` (no `mkdir`, writing only under `--apply`), `materialize_agents.mjs` outputs drafts only, `verify_benchmarks.sh` defaults to offline (explicit authorization required for network and never feeding ranking/CI), and `dependencies/package.json` `test:offline` points to `../scripts/test_standalone.mjs` and `../scripts/test_identity_backfill.mjs`
- **AND** CI on Ubuntu and Windows (Node 20) runs all six `tests/routing-*.test.mjs` suites, `node scripts/test_standalone.mjs`, `node scripts/test_identity_backfill.mjs`, and on Ubuntu `bash scripts/test_resolve_role.sh --offline` with network disabled
- **AND** `README.md`, `SKILL.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `docs/*`, and `references/*` explicitly disclose all breaking migrations and whether real host Path H isolation is available.
