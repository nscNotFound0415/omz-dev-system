# Proposal

## Why

The baseline repository (`452cfe0`) cannot bootstrap from zero pre-existing routing chains: `scripts/resolve_role.mjs` requires a static chain, misreads `models[role]`, and fabricates agent names, while `scripts/lib/host.mjs` falls back to author-specific paths, treats `tools` declarations as real permissions, and leaves `dry-run` `mkdir` and implicit network risks open. We need automatic local model/agent discovery and deterministic static ranking with strict separation between public advisory CLI output and isolated host dispatch authority.

## What Changes

- **Module A (`routing_contract.mjs`)**: Freeze version-1 canonical JSON contracts (`Manifest`, `Inventory`, `Model`, `Agent`, `Pool`, `Evidence`, `Policy`, `Plan`, `Advisory`, `Diagnostic`, `Result`, `Attempt`, `ProbeConfig`) and deterministic UTF-8/NFC canonical serialization (`parseDocument`, `validate`, `canonicalBytes`).
- **Module B (`discovery.mjs`, `adapters/{zcode,manifest}.mjs`)**: Add bounded, read-only ZCode agent/provider projection (three known `provider_config.json` shapes under explicit `--allow-metadata-projection`, complete `--root` replacement, `declaredAccess` tool mapping, `host-convention` role suggestions) plus generic sanitized `manifest` import (`adapter: "generic-manifest"`, `assurance: "declared"`).
- **Module C (`static_ranking.mjs`)**: Add deterministic static ranking (`Planner`/`Deep`/`Reviewer` vs `Executor` tuples, planner cost limits, NFC + unsigned UTF-8 tie-breaking), four-pool maximization with W1/W2 two-pool degradation (`poolExceptions` + `deny`-first `Pool` grants), and static independent-reviewer family exclusion.
- **Module D (`reviewer_guard.mjs`, `host_router.mjs`)**: Separate Path P (advisory) from Path H (`createHostRouter(hostPort)`) running exclusively in an isolated host process; enforce per-role preconditions (`Planner` initial, `Executor`/`Deep` spec-approved scope, `Reviewer` quiescent full-`Actual` non-same-family exclusion + `read-only` sandbox), live probe gates, and frozen run-chain progression.
- **Module E (CLI & Legacy Tooling)**: Add advisory-only `scripts/local_routing.mjs` (`discover`, `generate`, `validate`, `resolve`) with strict exit codes `0/2/3/4/5` and explicit opt-in probe (`scripts/lib/probe.mjs`); unify `ROLE_KEYS`/`roleTiers` across `resolve_role.{mjs,sh}`, `host.mjs`, `families.mjs`, `identity.mjs`; remove fabricated agents/author fallbacks; make `install.sh` dry-run side-effect-free, `materialize_agents.mjs` draft-only, and `verify_benchmarks.sh` offline by default.
- **Module F (E2E, CI & Docs Migration)**: Add cross-process fake-host and forgery-resistance E2E tests, fix `dependencies/package.json` `test:offline` script path, enforce offline multi-platform Node 20 CI (including `bash scripts/test_resolve_role.sh --offline` on Ubuntu), and disclose breaking migrations and Path H real isolation status across docs.

## Capabilities

### New Capabilities
- `local-model-routing`: Automated local ZCode/manifest discovery, frozen routing contracts, deterministic static ranking with two-pool degradation, advisory-only public CLI (Path P), and isolated host-controlled dispatch & full-Actual reviewer independence gate (Path H).

### Modified Capabilities

## Impact

- **New Modules & Tests**: `scripts/lib/routing_contract.mjs`, `scripts/lib/discovery.mjs`, `scripts/lib/adapters/{zcode,manifest}.mjs`, `scripts/lib/static_ranking.mjs`, `scripts/lib/reviewer_guard.mjs`, `scripts/lib/host_router.mjs`, `scripts/local_routing.mjs`, `tests/routing-{contract,discovery,ranking,host,cli,e2e}.test.mjs`.
- **Modified Legacy Scripts**: `scripts/resolve_role.{mjs,sh}`, `scripts/lib/{host,families,identity,probe}.mjs`, `scripts/materialize_agents.mjs`, `scripts/install.sh`, `scripts/verify_benchmarks.sh`, `scripts/test_{standalone,identity_backfill}.mjs`, `scripts/test_resolve_role.sh`.
- **CI, Dependencies & Documentation**: `.github/workflows/ci.yml`, `dependencies/*`, `README.md`, `SKILL.md`, `docs/*`, `references/*`, `CONTRIBUTING.md`, `CHANGELOG.md`.
- **Runtime Dependencies**: Zero new third-party runtime dependencies; uses Node.js 20 built-in `node:test` and standard library only.
