# Changelog

本文件记录本技能的重要变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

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
- **探活派发工具**：
  - `scripts/resolve_role.sh` / `.mjs` —— 统一入口，
    支持 `--against`（强制非同源）、`--chain`（预览套链）、
    `--print-exclusions`（离线查看过滤口径）；
  - `scripts/lib/{host,families,probe,identity}.mjs` —— 宿主发现、族系判定、
    独立探活、身份回填；
  - `scripts/materialize_agents.mjs` —— 按静态链物化派生 agent。
- **离线自动化测试**：`test_standalone.mjs`（13 项，本地假上游）、
  `test_identity_backfill.mjs`（11 项）、`test_resolve_role.sh`（主套件）。
- **宿主接入文档**：`docs/HOST-INTEGRATION.md`、`docs/SAMPLE-OMZ-CONFIG.json`。

### 设计取舍

- 生效链口径唯一实现在 `lib/host.mjs`，优先级 `--chain` > `$OMZ_CHAIN` > `config.activeChain`，
  避免出现「过滤用一套链、实探用另一套链」的分叉。
- 族系判定**先剥 provider 前缀**再按模型名匹配 —— 否则
  `antigravity-gemini/claude-*` 会被 provider 名里的 `gemini` 误判。
- 非同源过滤**只排同族的具体模型**，绝不整块屏蔽 provider。
- 排除名单在**实探之前**生效 —— 先探活再改选会选出实际返回 429 的假健康法官。
- 身份回填走 `ROLE_KEYS` 映射 —— 配置里 `executor` / `deep` 的键是
  `executor_pool` / `deep_pool`，用角色名直取会静默返回空数组。
- 核心测试全部离线（本地假上游、无密钥），保证 CI 稳定且可复现。
