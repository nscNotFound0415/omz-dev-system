# Tasks

## 0. Plan Approval & OpenSpec Baseline

- [x] 0.1 Author `construction-plan.md` (v4) and complete independent judge review (`omz-reviewer-ds`, `Verdict: PASS`).
- [x] 0.2 Update `REVIEW-LOG.md` with v4 `Verdict: PASS`, set `construction-plan.md` header `status: v4-approved-for-openspec`, initialize `openspec/config.yaml` and `openspec/specs/`, and author validated OpenSpec artifacts (`proposal.md`, `design.md`, `specs/local-model-routing/spec.md`, `tasks.md`).

## 1. Module A — Frozen Contracts & Canonical Serialization (Gate Prerequisite)

- **Exclusive Files**: `scripts/lib/routing_contract.mjs`, `tests/routing-contract.test.mjs`
- **Dependencies**: None (must freeze before Modules B, C, D, and F implementation begin)
- **Gate Command**: `node --test tests/routing-contract.test.mjs`
- **Verification Record**: `openspec/changes/build-local-model-routing/verification/module-a.md`

- [x] 1.1 Implement `scripts/lib/routing_contract.mjs` exporting `parseDocument(text)`, `validate(kind, value)`, and `canonicalBytes(value)` covering `schemaVersion: 1`, `Manifest`, `Inventory`, `Model`, `Agent`, `Pool`, `Evidence`, `Policy`, `Plan`, `Advisory`, `Diagnostic`, `Result`, `Attempt`, and `ProbeConfig` with duplicate-key, unknown-field, version, NFC, hash, and dangling-ref rejection.
- [x] 1.2 Enforce `manifest` (`adapter: "generic-manifest"`, `assurance: "declared"`) source constraints, `Policy` non-authority boundary, and `Diagnostic` sanitization (zero free-text/raw exceptions/accounts/absolute paths/HTTP bodies).
- [x] 1.3 Write `tests/routing-contract.test.mjs` covering scenarios `A1` and `A2` (including golden canonical byte vectors) using `node:test`.
- [x] 1.4 Obtain independent non-author judge execution of `node --test tests/routing-contract.test.mjs` (0 failed, 0 skipped/todo/cancelled) and record written verdict in `openspec/changes/build-local-model-routing/verification/module-a.md`.

## 2. Module B — Local ZCode Discovery & Manifest Adapter (Parallel after A)

- **Exclusive Files**: `scripts/lib/discovery.mjs`, `scripts/lib/adapters/zcode.mjs`, `scripts/lib/adapters/manifest.mjs`, `tests/routing-discovery.test.mjs`
- **Dependencies**: Module A frozen (`1.1`–`1.4`)
- **Gate Command**: `node --test tests/routing-discovery.test.mjs`
- **Verification Record**: `openspec/changes/build-local-model-routing/verification/module-b.md`

- [x] 2.1 Implement `scripts/lib/adapters/zcode.mjs` for bounded read-only scanning of `<root>/agents/*.md` (`FZ1`) and opt-in `<root>/v2/provider_config.json` (`FZ2a`/`FZ2b`/`FZ2c`), enforcing complete `--root` replacement, `1 MiB` / `64 KiB` / `10000` limits, `realpath` root containment, `declaredAccess` tool parsing, and `host-convention` role suggestions.
- [x] 2.2 Implement `scripts/lib/adapters/manifest.mjs` (`importManifest(value)`) enforcing `generic-manifest`/`declared` and gap-filling missing fields or unpersisted dynamic models without re-copying discovered inventory.
- [x] 2.3 Implement `scripts/lib/discovery.mjs` (`discover({root, allowMetadataProjection}, io) -> Inventory`) uniting adapters, deduplicating `Model` entries from Agent references, isolating per-agent errors, and returning deterministic exit/diagnostic codes (`5`/`2`).
- [x] 2.4 Write `tests/routing-discovery.test.mjs` covering scenarios `B1`, `B2` (exhaustive named boundary fixtures without "other" catch-alls), `B3`, and `B4` (credential sentinel + file-access audit).
- [x] 2.5 Obtain independent non-author judge execution of `node --test tests/routing-discovery.test.mjs` and record written verdict in `openspec/changes/build-local-model-routing/verification/module-b.md`.

## 3. Module C — Deterministic Static Ranking & Two-Pool Degradation (Parallel after A)

- **Exclusive Files**: `scripts/lib/static_ranking.mjs`, `tests/routing-ranking.test.mjs`
- **Dependencies**: Module A frozen (`1.1`–`1.4`)
- **Gate Command**: `node --test tests/routing-ranking.test.mjs`
- **Verification Record**: `openspec/changes/build-local-model-routing/verification/module-c.md`

- [x] 3.1 Implement `scripts/lib/static_ranking.mjs` (`generate(inventory, policy, legacy?) -> Plan`) enforcing role-specific ranking tuples, `plannerCostLimit`, NFC + unsigned UTF-8 byte-order tie-breaking, and `AMBIGUOUS_IDENTITY` / `BINDING_CONFLICT` rejection.
- [x] 3.2 Implement four-pool primary maximization (`Planner -> Executor -> Deep -> Reviewer` tie-break), per-role `poolRef` deduplication, `W1`/`W2` two-pool degradation with `deny`-first `Pool` grants and exact `role × modelRef` `poolExceptions`, `roleTiers` legacy chain intersection, and static non-same-family Reviewer exclusion (`NO_INDEPENDENT_REVIEWER`).
- [x] 3.3 Write `tests/routing-ranking.test.mjs` covering scenarios `C1`, `C2`, `C3`, `C4`, `C5`, and `C6`.
- [x] 3.4 Obtain independent non-author judge execution of `node --test tests/routing-ranking.test.mjs` and record written verdict in `openspec/changes/build-local-model-routing/verification/module-c.md`.

## 4. Module D — Trusted Host Router & Reviewer Independence Guard (Parallel after A)

- **Exclusive Files**: `scripts/lib/reviewer_guard.mjs`, `scripts/lib/host_router.mjs`, `tests/routing-host.test.mjs`
- **Dependencies**: Module A frozen (`1.1`–`1.4`); uses injected mock `probe` (does not touch Module E `probe.mjs`)
- **Gate Command**: `node --test tests/routing-host.test.mjs`
- **Verification Record**: `openspec/changes/build-local-model-routing/verification/module-d.md`

- [x] 4.1 Implement `scripts/lib/reviewer_guard.mjs` enforcing full-`Actual` (including non-four-role, auxiliary, custom-role, failed, and cancelled invocations) non-same-family exclusion, `coverage === "complete"`, `quiescent === true`, parent-closure completeness, unknown identity/family blocking, and real `read-only` sandbox verification.
- [x] 4.2 Implement `scripts/lib/host_router.mjs` (`createHostRouter(hostPort) -> {dispatchNext(role)}`) enforcing `HOST_CONTROL_UNAVAILABLE` when isolation is absent, role-specific preconditions (`Planner` initial, `Executor`/`Deep` spec-approved workspace, `Reviewer` quiescent full-`Actual` check), mandatory `passed` host probe, atomic `spawn` re-verification, and frozen run-chain progression (`attempts`, `HOST_PLAN_MISMATCH`, `HOST_REVISION_CHANGED`, `CHAIN_EXHAUSTED`).
- [x] 4.3 Write `tests/routing-host.test.mjs` with an isolated fake-host parent harness covering scenarios `D1`, `D2`, `D3`, `D4`, `D5`, and `D6`.
- [x] 4.4 Obtain independent non-author judge execution of `node --test tests/routing-host.test.mjs` and record written verdict in `openspec/changes/build-local-model-routing/verification/module-d.md`.

## 5. Module E — Advisory Public CLI, Controlled Probe & Legacy Tooling Refactor (Integrates B/C/D)

- **Exclusive Files**: `scripts/local_routing.mjs`, `scripts/resolve_role.mjs`, `scripts/resolve_role.sh`, `scripts/lib/host.mjs`, `scripts/lib/families.mjs`, `scripts/lib/identity.mjs`, `scripts/lib/probe.mjs`, `scripts/materialize_agents.mjs`, `scripts/install.sh`, `scripts/verify_benchmarks.sh`, `scripts/test_standalone.mjs`, `scripts/test_identity_backfill.mjs`, `scripts/test_resolve_role.sh`, `tests/routing-cli.test.mjs`
- **Dependencies**: Modules B (`2.5`), C (`3.4`), and D (`4.4`) independent gates passed
- **Gate Command**: `node --test tests/routing-cli.test.mjs`
- **Verification Record**: `openspec/changes/build-local-model-routing/verification/module-e.md`

- [x] 5.1 Implement `scripts/local_routing.mjs` (`discover`, `generate`, `validate`, `resolve`) strictly advisory (`dispatchable: false`, `reviewerAcceptance: "unavailable"`), enforcing exact exit codes `0/2/3/4/5`, `--out` new-regular-file safety, and rejection of `--context`/`--confirm-host-context`/forged privilege flags.
- [x] 5.2 Refactor `scripts/lib/probe.mjs` for explicit opt-in `--probe --allow-network --probe-config <json>` OpenAI `chat/completions` probing (HTTPS or loopback HTTP only, no userinfo/query/fragment/redirect, `<= 64 KiB` response, 1 attempt/tier, `429`/timeout/`5xx` fallback, `401`/`403` pool skip, zero credential persistence/logging).
- [x] 5.3 Refactor `scripts/resolve_role.{mjs,sh}` and `scripts/lib/{host,families,identity}.mjs` to unify on `ROLE_KEYS`/`roleTiers`, remove fabricated Agents and `~/agent-new` fallback paths, pass through JSON/errors cleanly, and exit `2` on bare-name mode.
- [x] 5.4 Refactor `scripts/install.sh` (side-effect-free default `dry-run` with zero `mkdir`, write only with `--apply`), `scripts/materialize_agents.mjs` (draft-only), and `scripts/verify_benchmarks.sh` (offline default; network only when explicitly authorized, never feeding ranking/CI), and verify legacy scripts (`test_standalone.mjs`, `test_identity_backfill.mjs`, `test_resolve_role.sh --offline`).
- [x] 5.5 Write `tests/routing-cli.test.mjs` covering scenarios `E1`, `E2`, and `E3` (including loopback fake probe and secret/network audit).
- [x] 5.6 Obtain independent non-author judge execution of `node --test tests/routing-cli.test.mjs` and record written verdict in `openspec/changes/build-local-model-routing/verification/module-e.md`.

## 6. Module F — Cross-Process E2E, CI Workflows, Dependencies & Docs Migration

- **Exclusive Files**: `tests/routing-e2e.test.mjs`, `.github/workflows/ci.yml`, `dependencies/*`, `README.md`, `SKILL.md`, `docs/*`, `references/*`, `CONTRIBUTING.md`, `CHANGELOG.md`
- **Dependencies**: Scaffolding/docs prep parallel after Module A (`1.4`); actual E2E execution requires Module E (`5.6`) gate passed
- **Gate Command**: `node --test tests/routing-e2e.test.mjs`
- **Verification Record**: `openspec/changes/build-local-model-routing/verification/module-f.md`

- [x] 6.1 Author `tests/routing-e2e.test.mjs` covering `F1` (cross-process local discovery -> manifest gap-fill -> generate -> validate -> advisory CLI -> fake-host `D2` dispatch), `F2` (separate worker subprocess forgery attack failing on protected parent control plane), and `F3` (`W2` positive / `W1` denial / absent-H fallback / default zero side effects).
- [x] 6.2 Fix `dependencies/package.json` `test:offline` script path (`../scripts/test_standalone.mjs` and `../scripts/test_identity_backfill.mjs`) while maintaining zero new runtime dependencies and no auto-install.
- [x] 6.3 Update `.github/workflows/ci.yml` for Node 20 on Ubuntu and Windows running all six `tests/routing-*.test.mjs` suites, `node scripts/test_standalone.mjs`, `node scripts/test_identity_backfill.mjs`, and `bash scripts/test_resolve_role.sh --offline` on Ubuntu with zero external network access.
- [x] 6.4 Update `README.md`, `SKILL.md`, `docs/*`, `references/*`, `CONTRIBUTING.md`, and `CHANGELOG.md` to document Path P vs Path H separation, breaking migrations (bare-name exit `2`, `dry-run` no `mkdir`, offline `verify_benchmarks.sh`, removed `~/agent-new`), and honest disclosure of real host Path H isolation availability.
- [x] 6.5 Obtain independent non-author judge execution of `node --test tests/routing-e2e.test.mjs` and record written verdict in `openspec/changes/build-local-model-routing/verification/module-f.md`.

## 7. Final Integrated Acceptance Gate (Independent Judge Sign-Off)

- **Dependencies**: Modules A–F gates (`1.4`, `2.5`, `3.4`, `4.4`, `5.6`, `6.5`) all passed with written records

- [x] 7.1 Run Final Command 1 (Ubuntu & Windows, Node 20, repo root): `node --test tests/routing-contract.test.mjs tests/routing-discovery.test.mjs tests/routing-ranking.test.mjs tests/routing-host.test.mjs tests/routing-cli.test.mjs tests/routing-e2e.test.mjs` (0 failed, 0 skipped/todo/cancelled).
  - **本地**：Ubuntu / Node v24.14.0 通过（60/60，连续 11 轮全绿）。
  - **双平台 CI**：run `46018663682`（提交 `84f9705`）在 ubuntu-latest 与 windows-latest、Node 20 上均 `success`，见 `verification/module-f.md` §7。
- [x] 7.2 Run Final Commands 2 & 3 (Ubuntu & Windows): `node scripts/test_standalone.mjs` and `node scripts/test_identity_backfill.mjs`.
  - **本地**：Ubuntu / Node v24.14.0 通过（17 / 11）。
  - **双平台 CI**：run `46018663682` 两平台均 `success`。
- [x] 7.3 Run Final Command 4 (Ubuntu): `bash scripts/test_resolve_role.sh --offline` (explicitly N/A for shell on Windows; all JS tests mandatory on both OSes).
  - **实测**：本地 Ubuntu / Node v24.14.0 通过 19/19。该项仅要求 Ubuntu，已满足。
- [x] 7.4 Verify all six written verification artifacts (`verification/module-{a,b,c,d,e,f}.md` containing `module`, `commit/treeHash`, `judge & all execution models + non-same-family basis`, `platform/Node`, `exact command/exit code`, `TAP counts/scenario IDs`, `defects/verdict`), source diff / tree hash, two-platform CI pass, documentation migration completeness, zero unresolved contradictions, and real host Path H isolation evidence (or explicit advisory-only Path P delivery disclosure).
  - **六份记录**：`verification/module-{a..f}.md` 齐备，代码基线可溯源。
  - **双平台 CI**：run `46018663682`（提交 `84f9705`）ubuntu + windows / Node 20 全绿。
  - **Path H 边界**：真实 ZCode 控制面隔离未接入，按计划以 Path P 交付 + 假宿主接口契约验收，并在文档中显式披露。
