# Changelog

本文件记录本技能的重要变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 新增（本地发现、冻结契约、两池降级与 Path P / Path H 分离）

- **Module A 冻结契约与规范序列化（`scripts/lib/routing_contract.mjs`）**：
  - 统一 `schemaVersion: 1` 严格校验、重复 JSON 键拒绝、NFC 字符串、小写 SHA-256 摘要与跨 OS 字节一致的 `canonicalBytes()`；
  - 明确区分 `generic-manifest`（`assurance: "declared"`）与只读本地发现（`local-metadata`），并界定 `Policy` 非实权边界与 `Diagnostic` 脱敏要求。
- **Module B 本地 ZCode 只读发现与 Manifest 补缺（`scripts/lib/discovery.mjs`, `scripts/lib/adapters/{zcode,manifest}.mjs`）**：
  - 支持零链起步有界扫描 `<root>/agents/*.md`（`1 MiB` / `64 KiB` / `10000` 上限与 `realpath` 防越界）；
  - 支持显式 `--allow-metadata-projection` 内存白名单投影 `provider_config.json` 三形态（`FZ2a`/`FZ2b`/`FZ2c`），只提取 `providerId` 且不接触/输出凭据；
  - 支持 `declaredAccess` 工具声明映射（含 `Bash` → `shell-capable`）与 `host-convention` 候选角色提示，以及 `generic-manifest` 增量补缺。
- **Module C 确定性静态排序与 W1/W2 两池降级（`scripts/lib/static_ranking.mjs`）**：
  - 实现四池优先最大化、每角色 `poolRef` 去重、`Planner` 成本上限、NFC + 无符号 UTF-8 字节序决胜、`W1` 未授权拒绝、`W2` 两池合规共享与静态非同源法官排除。
- **Module D 可信宿主控制面与全 `Actual` 守卫（`scripts/lib/host_router.mjs`, `scripts/lib/reviewer_guard.mjs`）**：
  - 提供 `createHostRouter(hostPort)` 隔离控制面入口，强制全 `Actual`（含非四角色、辅助、失败/取消记录）非同源排除、`coverage === "complete"`、`quiescent === true`、真实沙箱门禁、宿主实探与冻结链递增；
  - **诚实披露**：当真实宿主缺乏控制面隔离时闭路返回 `HOST_CONTROL_UNAVAILABLE`，当前交付包含假宿主参考验收，尚未提供真实 ZCode 控制面隔离实证。
- **Module E/F 公开 CLI、CI 矩阵与跨进程 E2E（`scripts/local_routing.mjs`, `tests/routing-*.test.mjs`, `.github/workflows/ci.yml`）**：
  - 新增永远 advisory-only（`dispatchable: false`, `reviewerAcceptance: "unavailable"`）的 `local_routing.mjs`（`discover` / `generate` / `validate` / `resolve`）及显式三参数受控 `probe.mjs`；
  - 升级 CI 为 Ubuntu 与 Windows（Node 20）双平台全离线矩阵，运行全部 6 组 `tests/routing-*.test.mjs`、旧两项 Node 离线脚本与 Ubuntu `test_resolve_role.sh --offline`。

### 破坏性变更（Breaking Changes）

- **`resolve_role.{mjs,sh}` 裸名字模式退出 `2`**：调用方未传入 `--json` 或 `--print-exclusions` 的旧裸名字模式现直接退出 `2`；移除虚构派生 Agent 名称逻辑并统一至 `ROLE_KEYS` / `roleTiers`。
- **`install.sh` 默认 `dry-run`（零 `mkdir`）**：不再在无参数执行时创建 `~/.zcode/skills/` 或软链，需显式传入 `--apply` 才会落盘写入。
- **`materialize_agents.mjs` 仅输出草案**：不再默认改写用户 Agent 目录。
- **`verify_benchmarks.sh` 默认离线**：不再默认发起外部网络 `curl` 请求，外链可达性检查需显式授权且永不进入排序或 CI。
- **移除作者路径与伪池依据**：彻底删除 `~/agent-new` 回落路径，且 `PROVIDER_TO_GATEWAY` 网关映射不再充当账号池隔离证据（`provider !== pool`）。
- **修复 `dependencies/package.json`**：将 `test:offline` 脚本路径修正为 `../scripts/test_standalone.mjs` 与 `../scripts/test_identity_backfill.mjs`；不新增任何运行时依赖。

## [1.0.0] — 2026-11-27

首个公开版本。

### 新增

- **四角色协作规范**：规划大脑（Planner）、主力工蜂（Executor）、深度工蜂（Deep）、
  独立法官（Reviewer）的职责、工具权限与三权分立铁律。
- **规范驱动开发流程**：OpenSpec 四大物料（`proposal` / `design` / `specs` / `tasks`）
  的标准结构与轻量依赖哲学（`npx` 免安装优先，零 `node_modules` 打包）。
- **GRILL-ME 对抗性审问协议**：十类必问维度、零未答项准入，
  以及实测证据驱动的修订闭环七条铁律。
- **静态选模四大铁律**：账号池隔离优先（Pool-First）、控耗与能力双优、
  能力梯次匹配、非同源对抗审查；含账号池例外披露要求。
- **证据分级**：选型依据统一标注 `[LOCAL-VERIFIED]` / `[EXTERNAL-UNVERIFIED]`，
  附 `scripts/verify_benchmarks.sh` 复核入口。
- **探活派发工具**：`scripts/resolve_role.{sh,mjs}`、`scripts/lib/{host,families,probe,identity}.mjs`、`scripts/materialize_agents.mjs`。
- **离线自动化测试**：`test_standalone.mjs`、`test_identity_backfill.mjs`、`test_resolve_role.sh`。
- **宿主接入文档**：`docs/HOST-INTEGRATION.md`、`docs/SAMPLE-OMZ-CONFIG.json`。
