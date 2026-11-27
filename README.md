# omz-dev-system

> **多智能体协同开发与本地静态路由规范** —— 一份可独立安装、可开源分发的 Agent Skill。
> 覆盖 **规划大脑 / 主力工蜂 / 深度工蜂 / 独立法官** 四角色协同、
> 规范驱动开发流程、对抗性审问与实测证据修订闭环、
> 本地只读模型/Agent 自动发现、两池降级静态排序、以及 **Path P（公开只读建议）与 Path H（可信宿主独立控制面）** 严格分离架构。

[![CI](https://github.com/nscNotFound0415/omz-dev-system/actions/workflows/ci.yml/badge.svg)](https://github.com/nscNotFound0415/omz-dev-system/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## ⚠️ 两路径边界与真实宿主隔离状态披露

本技能将路由能力严格拆分为两条不可混淆的路径：

1. **Path P（公开 CLI：`scripts/local_routing.mjs`）—— 永远仅作建议（advisory-only）**：
   - 任何时候输出的 `Advisory` 恒定包含 `dispatchable: false` 与 `reviewerAcceptance: "unavailable"`；
   - 即使显式执行 `--probe --allow-network --probe-config <json>` 且探活通过，**也不授出执行权、不证明宿主健康、不产生独立验收结论**；
   - 伪造高权参数（`--context`、`--confirm-host-context` 等）退出 `2`；`--require-reviewer-check` 恒定退出 `3`（`INDEPENDENT_REVIEW_UNAVAILABLE`）。
2. **Path H（可信宿主控制面：`scripts/lib/host_router.mjs` `createHostRouter(hostPort)`）—— 独立隔离核准与直接派发**：
   - 仅可在具备独立权限隔离的可信宿主编排器进程中运行，通过宿主闭包 `hostPort` 读取受保护批准副本与全量 `Actual` 调度记录；
   - **诚实披露**：截至当前版本，真实 ZCode 宿主（以及 WorkBuddy）尚未接入或提供工蜂不可读/不可调用的独立控制面隔离证据；缺失真实控制面隔离时 Path H 闭路返回 `HOST_CONTROL_UNAVAILABLE`。因此本仓库当前交付的实际可用能力为 **Path P 公开建议 CLI** 与 **假宿主参考验收套件（验证 Path H 接口契约，不代表真实 ZCode 已完成控制面隔离）**；本技能也不承诺拦截宿主的原生子智能体派发。

---

## 快速开始（零链起步，Path P）

```bash
# 1. 克隆仓库，查看安装预览（默认 dry-run，零副作用、不创建目录）
git clone https://github.com/nscNotFound0415/omz-dev-system.git
bash omz-dev-system/scripts/install.sh
# 确认无误后显式传入 --apply 才写入 ~/.zcode/skills/ 软链：
# bash omz-dev-system/scripts/install.sh --apply

# 2. 本地只读发现（不读 provider_config.json，不联网，默认 root 为 ~/.zcode）
node omz-dev-system/scripts/local_routing.mjs discover --adapter zcode --root /path/to/zcode-root

#    若需按白名单只投影 providerId（内存解析、不输出/复制凭据）：
#    node omz-dev-system/scripts/local_routing.mjs discover --adapter zcode --root /path/to/zcode-root --allow-metadata-projection

# 3. 通过脱敏 Manifest 仅补齐缺失字段（poolRef / family / capability / cost / capacity / 动态模型）
node omz-dev-system/scripts/local_routing.mjs discover --adapter manifest --input /path/to/gap-fill-manifest.json

# 4. 生成确定性静态排序方案 Plan（跨 OS 字节一致，支持 W1/W2 两池降级）
node omz-dev-system/scripts/local_routing.mjs generate --inventory inventory.json --policy policy.json > plan-result.json

# 5. 校验静态完备性（--require-static-eligible 不达标退出 3）
node omz-dev-system/scripts/local_routing.mjs validate --inventory inventory.json --policy policy.json --plan plan.json --require-static-eligible

# 6. 获取角色候选建议（默认零网络；结果恒为 dispatchable: false）
node omz-dev-system/scripts/local_routing.mjs resolve --role planner --inventory inventory.json --policy policy.json --plan plan.json
```

---

## 破坏性迁移披露（v2.0.0 相对 v1.0.0）

升级前请务必核对以下显式破坏性变更：

1. **旧 `resolve_role.{mjs,sh}` 裸名字模式退出 `2`**：调用 `resolve_role.sh <role>` 不再默认输出裸 Agent 名字或虚构派生 Agent 名，未传 `--json` / `--print-exclusions` 的裸名字模式一律退出 `2`；所有档位读取统一走 `ROLE_KEYS` / `roleTiers`。
2. **`install.sh` 默认改为 `dry-run`（零 `mkdir`）**：无参数执行 `bash scripts/install.sh` 仅打印计划动作且绝不创建目录；只有显式传入 `--apply` 才实际建立目录与软链。
3. **`materialize_agents.mjs` 默认仅输出草案**：不再直接写入 `~/.zcode/agents/`，避免覆盖或伪造宿主注册状态。
4. **`verify_benchmarks.sh` 默认离线**：默认仅核验 `[LOCAL-VERIFIED]` 静态状态，不再自动联网 `curl` 外部站点；外网检查需显式授权且结果永不进入排序或 CI。
5. **移除作者专属回落路径与伪账号池映射**：已彻底移除 `~/agent-new` 目录回落，且 `PROVIDER_TO_GATEWAY` 网关表不再充当账号池隔离证据（`provider !== pool`）。
6. **`dependencies/package.json` 路径修复**：`test:offline` 修复为 `node ../scripts/test_standalone.mjs && node ../scripts/test_identity_backfill.mjs`。

---

## 四角色与三权分立

| 角色 | 职责 | 声明工具 / 宿主真实沙箱要求 | 不可越权项 |
| :--- | :--- | :--- | :--- |
| **规划大脑 Planner** | 业务解构、架构设计、OpenSpec 四大物料生成 | 声明 `Read`/`Bash`/`Write`/`Edit`；Path H 要求 `planner-scoped` | **绝不编写生产实现代码** |
| **主力工蜂 Executor** | 按 `tasks.md` 逐项实现并写单测 | 声明 `Write`/`Edit`；Path H 要求 `specApproval` + `workspace-scoped` | **不擅自改设计、不放宽边界** |
| **深度工蜂 Deep** | 复杂重构、疑难 Bug 攻坚 | 声明 `Write`/`Edit`；Path H 要求 `specApproval` + `workspace-scoped` | **不破坏向后兼容** |
| **独立法官 Reviewer** | 以 Spec 与真实测试退出码验收 | 声明 `Read`（`Bash`-only 判 `shell-capable` 非只读）；Path H 要求真实 `read-only` 沙箱 | **全实际集合非同源、不自审自查** |

> 注意：`agents/*.md` 里的 `tools` 仅产生 `declaredAccess` 声明提示（含 `Bash` 即判 `shell-capable` 而非 `read-declared`），**不能**替代可信宿主 Path H 的真实沙箱校验。

---

## 静态排序与两池降级（W1 / W2）

1. **账号池隔离优先（Pool-First，`provider !== pool`）**：首选四角色优先最大化独立 `poolRef` 数量，同分按 `Planner -> Executor -> Deep -> Reviewer` 序位决胜；每角色全链按 `poolRef` 去重。
2. **两池降级（`W1` / `W2`）**：
   - **`W1`（未授权企业池）**：`Pool` 授权遵循 `deny` 优先、空范围不匹配任何对象、未匹配为 `unknown`；个人池 `P` 有效而企业池 `E` 未授权（或仅窄授权单个角色/模型）时，通用角色不扩展授权（`missingPools: 3`）。
   - **`W2`（两池合规共享）**：当个人池 `P` 承载异族 `Planner`/`Reviewer`、企业池 `E` 承载第三族 `Executor`/`Deep` 且两池均获授权、并在 `Policy.poolExceptions` 中以精确 `role × modelRef` 声明例外时，标记 `degraded: true`、`poolCompliant: false`、`missingPools: 2`、`staticEligible: true`（不伪标四池合规）。
3. **控耗与能力梯次**：Planner/Deep/Reviewer 按 `(capability desc, cost asc, capacity desc)`，Executor 按 `(capacity desc, cost asc, capability desc)`；Planner 成本未知或超 `plannerCostLimit`（默认 `3`）判不合格；同分按 NFC + 无符号 UTF-8 字节序决胜（跨 OS 字节一致）。
4. **静态与运行时双层非同源审查**：生成阶段排除 `Planner`/`Executor`/`Deep` 可达档族系并集；Path H 运行时由 `reviewer_guard.mjs` 排除**全部 `Actual` 调用记录**（含非四角色、辅助 Agent、失败与取消记录）的族系并集。

完整表述见 [`references/static_sorting_principles.md`](references/static_sorting_principles.md)。

---

## 离线自动化验证与 CI

```bash
# Ubuntu & Windows (Node 20) 全部 6 组路由规范与跨进程 E2E 测试（零外网）
node --test tests/routing-contract.test.mjs tests/routing-discovery.test.mjs tests/routing-ranking.test.mjs tests/routing-host.test.mjs tests/routing-cli.test.mjs tests/routing-e2e.test.mjs

# 离线确定性回归（Ubuntu & Windows）
node scripts/test_standalone.mjs
node scripts/test_identity_backfill.mjs

# Ubuntu 离线主套件（Windows 上 Shell 项 N/A）
bash scripts/test_resolve_role.sh --offline
```

---

## 仓库结构

```text
omz-dev-system/
├── SKILL.md                      # 技能入口：四角色矩阵、两路径边界、四大铁律与 CLI 速查
├── references/                   # 按主题拆分的细则（渐进披露，按需读取）
│   ├── roles_and_triad_cooperation.md
│   ├── app_development_workflow.md
│   ├── revision_and_grillme_protocol.md
│   ├── static_sorting_principles.md
│   ├── links_and_benchmarks.md
│   └── dispatch_guide.md
├── scripts/
│   ├── local_routing.mjs         # Path P 公开 CLI（discover / generate / validate / resolve）
│   ├── resolve_role.sh / .mjs    # 兼容包装器（统一 roleTiers，裸名字模式退出 2）
│   ├── materialize_agents.mjs    # 派生 Agent 草案生成（零默认写盘）
│   ├── verify_benchmarks.sh      # 基准核验（默认离线）
│   ├── install.sh                # 安装引导（默认 dry-run 零 mkdir，--apply 才写入）
│   ├── test_*.mjs / test_*.sh    # 离线确定性回归脚本
│   └── lib/
│       ├── routing_contract.mjs  # Module A 冻结契约与规范序列化
│       ├── discovery.mjs         # Module B 有界只读发现
│       ├── adapters/{zcode,manifest}.mjs
│       ├── static_ranking.mjs    # Module C 静态排序与 W1/W2 降级
│       ├── reviewer_guard.mjs    # Module D 全 Actual 非同源与沙箱守卫
│       ├── host_router.mjs       # Module D Path H 可信宿主路由器
│       └── {host,families,probe,identity}.mjs
├── tests/
│   └── routing-{contract,discovery,ranking,host,cli,e2e}.test.mjs
├── dependencies/                 # 轻量依赖声明（无 node_modules / 无自动安装）
├── docs/
│   ├── HOST-INTEGRATION.md       # Path P / Path H 接入与迁移指南
│   ├── ARCHITECTURE.md           # 架构边界与六层测试说明
│   └── SAMPLE-OMZ-CONFIG.json    # 兼容 --existing-chain 的示例结构
└── .github/workflows/ci.yml      # Ubuntu + Windows Node 20 全离线 CI
```

---

## English summary

**omz-dev-system** is a standalone, open-source Agent Skill for spec-driven multi-agent workflows and deterministic local model/agent routing.

- **Strict Path P / Path H Separation**:
  - **Path P (`scripts/local_routing.mjs`)** is permanently advisory-only (`dispatchable: false`, `reviewerAcceptance: "unavailable"`). It supports bounded read-only ZCode discovery (`discover`), sanitized `generic-manifest` gap-filling, cross-OS byte-identical `Plan` generation (`generate`) with `W1`/`W2` two-pool degradation, static validation (`validate`), and explicit opt-in loopback/HTTPS probing (`resolve --probe --allow-network --probe-config`).
  - **Path H (`scripts/lib/host_router.mjs`, `scripts/lib/reviewer_guard.mjs`)** executes solely inside a privileged host orchestrator holding an in-process `hostPort` closure. When real control-plane isolation is unavailable (`controlPlaneIsolated !== true` or `coverage !== "complete"`), it fails closed with `HOST_CONTROL_UNAVAILABLE`.
  - **Honest Status Disclosure**: Real ZCode (and WorkBuddy) control-plane isolation is not yet wired or proven; the delivered repo provides Path P advisory tooling plus fake-host Path H reference verification tests.
- **Breaking Migrations**: Legacy bare-name mode in `resolve_role.{mjs,sh}` exits `2`; `install.sh` defaults to side-effect-free `dry-run` (no `mkdir` without `--apply`); `materialize_agents.mjs` outputs drafts only; `verify_benchmarks.sh` defaults to offline; `~/agent-new` fallback paths are removed; `dependencies/package.json` `test:offline` points to `../scripts/...`.

## License

MIT — 见 [LICENSE](LICENSE)。
