---
name: omz-dev-system
description: "多智能体协同开发与本地静态路由规范（可独立开源使用）：规划大脑 (Planner)、主力工蜂 (Executor)、深度工蜂 (Deep)、独立法官 (Reviewer) 四角色协同体系；OpenSpec 规范驱动开发与 GRILL-ME 对抗审问；零链本地只读发现、两池降级静态排序（W1/W2）、Path P 公开建议 CLI（local_routing.mjs）与 Path H 可信宿主隔离控制面（host_router.mjs）。触发场景：多 Agent 协同开发、系统设计、重构攻坚、代码审查、本地模型发现或角色路由调度。"
---

# OMZ 全角色协同开发与本地静态路由规范 (OMZ Multi-Agent Dev System)

本技能定义 **规划大脑（Planner）**、**主力工蜂（Executor）**、**深度工蜂（Deep）** 与 **独立法官（Reviewer）** 四角色的工程协作标准、本地只读模型发现、静态排序铁律，以及 **Path P（公开建议）与 Path H（可信宿主控制面）** 的严格分离边界。

> **⚠️ Path P / Path H 与真实宿主隔离诚实声明**：
> - **Path P（公开 CLI `scripts/local_routing.mjs`）** 永久仅作建议（`dispatchable: false`, `reviewerAcceptance: "unavailable"`），不授出执行权或验收权；
> - **Path H（可信宿主 `scripts/lib/host_router.mjs`）** 仅在具备独立控制面隔离的宿主进程内通过 `hostPort` 闭包运行；
> - **截至当前版本，真实 ZCode（以及 WorkBuddy）宿主尚未接入或提供实机控制面隔离证据**。缺隔离时 Path H 闭路返回 `HOST_CONTROL_UNAVAILABLE`，本技能仅交付 **Path P 公开建议** 与 **假宿主参考验收**，不宣称能拦截原生宿主派发或已完成真实控制面独立验收。

---

## 核心闭环架构：两路径分离与四角色协同

```text
  [1. 零链本地只读发现 & 补缺]
      local_routing.mjs discover --adapter zcode [--root <dir>] [--allow-metadata-projection]
      local_routing.mjs discover --adapter manifest --input <gap-fill.json>
                    │
                    ▼
  [2. 确定性静态排序与两池降级 (W1 / W2)]
      local_routing.mjs generate --inventory <inv.json> [--policy <pol.json>] [--existing-chain <legacy.json>]
      local_routing.mjs validate --inventory <inv.json> --policy <pol.json> --plan <plan.json> --require-static-eligible
                    │
        ┌───────────┴───────────────────────────────────────────────┐
        ▼                                                           ▼
  [Path P：公开 CLI 建议]                                     [Path H：可信宿主独立控制面]
  local_routing.mjs resolve --role <role> ...                 createHostRouter(hostPort).dispatchNext(role)
  - 永远 dispatchable: false                                  - 宿主受保护批准副本 + 全量 Actual 记录
  - reviewerAcceptance: "unavailable"                         - 无隔离闭路返回 HOST_CONTROL_UNAVAILABLE
  - 默认零网络；--probe 需三参数且不作 H 证明                 - 门禁通过 + 宿主实探 passed 后原子 spawn
                    │                                               │
                    └───────────┬───────────────────────────────────┘
                                ▼
  [3. 规范驱动开发 -> GRILL-ME 审问 -> 工蜂实现 -> 全 Actual 非同源独立终审]
```

---

## 一、四大角色定位与权能矩阵

详细说明见 [references/roles_and_triad_cooperation.md](references/roles_and_triad_cooperation.md)。

| 角色名称 | 核心职责 | 声明工具（`declaredAccess`） | Path H 宿主真实沙箱要求 | 核心纪律 |
| :--- | :--- | :--- | :--- | :--- |
| **规划大脑 (Planner)** | 业务解构、架构设计、OpenSpec 四大物料生成 | `Read`, `Bash`, `Write`, `Edit` | `registered` + `planner-scoped` (`artifact-write`) | **纯净规划，绝对不直接写生产实现代码** |
| **主力工蜂 (Executor)** | 依据 `tasks.md` 逐项实现功能并编写单元测试 | `Read`, `Bash`, `Write`, `Edit` | `specApproval` + `workspace-scoped` + `allowedPaths` | **按图索骥，严禁擅自修改设计或放宽边界** |
| **深度工蜂 (Deep)** | 攻坚复杂重构、疑难 Bug 修复与多模块耦合改造 | `Read`, `Bash`, `Write`, `Edit` | `specApproval` + `workspace-scoped` + `allowedPaths` | **深入根因分析，保持向后兼容** |
| **独立法官 (Reviewer)** | 审查真实 Git Diff、树哈希与单测退出码，比对 Spec | 仅 `Read`（注：`Bash` 为 `shell-capable`，非只读） | 绑定 `artifactHash`/`specApproval` + `quiescent: true` + 真实 `read-only` 沙箱 | **全 `Actual` 集合非同源对抗审查，严禁自审** |

---

## 二、全角色应用开发方案（轻量依赖与规范驱动）

详细说明见 [references/app_development_workflow.md](references/app_development_workflow.md)。

1. **轻量依赖哲学**：技能不含 `node_modules/` 或 `.venv/`，核心代码仅用 **Node 20 标准库**；OpenSpec 工具优先 `npx @fission-ai/openspec` 免安装调用；项目测试依赖见 [dependencies/instructions.md](dependencies/instructions.md)。
2. **标准化四大物料**：`proposal.md` / `design.md` / `specs/<domain>/spec.md`（Gherkin WHEN/THEN）/ `tasks.md`（拓扑编号原子任务）。

---

## 三、方案修订与对抗性审问协议（GRILL-ME）

详细说明见 [references/revision_and_grillme_protocol.md](references/revision_and_grillme_protocol.md)。

- **审设计，不审用户**：工程选择由主理人与 Planner 决定，不推给用户；未答项不为 0 禁止进入实现。
- **十类必问**：真值来源、覆盖对象、漏报、误报、歧义消除、失败模式、绝对确定性、兼容性与回滚、越权防范、可测试性。
- **实测证据驱动（R1–R13）**：清除承重错误假设、量化唯一性（≥2 判歧义，禁止默认选第一个）、UTC 绝对时刻比对、双本账一致、零计费/配额保护。

---

## 四、静态排序选择原则（四大铁律与 W1/W2 两池降级）

详细说明见 [references/static_sorting_principles.md](references/static_sorting_principles.md)。

1. **账号池隔离优先（Pool-First · `provider !== pool`）**：
   - 首选四角色优先最大化独立 `poolRef` 数，同分按 `Planner -> Executor -> Deep -> Reviewer` 序位决胜；每角色全链按 `poolRef` 去重；
   - **`W1`（未授权企业池）**：`deny` 优先、空范围不匹配任何角色/模型、未匹配为 `unknown`；企业池仅窄授权或未授权时，通用角色不扩权（`missingPools: 3`）。
   - **`W2`（两池合规共享）**：当个人池承载异族 `Planner`/`Reviewer`、企业池承载第三族 `Executor`/`Deep` 且两池授权齐全时，须在 `Policy.poolExceptions` 中以精确 `role × modelRef` 显式登记，并由 Path H 宿主独立核准真实范围；结果标 `degraded: true`、`poolCompliant: false`、`missingPools: 2`、`staticEligible: true`（不伪标四池合规）。
2. **控耗与能力双优**：Planner 未知 `cost` 或 `cost > plannerCostLimit`（默认 `3`）判不合格；Planner/Deep/Reviewer 按 `(capability desc, cost asc, capacity desc)`；同分按 NFC + 无符号 UTF-8 字节序决胜（跨 OS 字节一致）。
3. **能力梯次匹配**：Executor 按 `(capacity desc, cost asc, capability desc)`，优先高吞吐零边际成本档位；Deep 与 Reviewer 能力梯次满足复杂重构与客观对抗审查。
4. **双层非同源对抗审查**：
   - 静态 `generate()` 排除 `Planner`/`Executor`/`Deep` 可达档族系并集（空差集标 `NO_INDEPENDENT_REVIEWER`）；
   - 运行时 Path H `reviewer_guard.mjs` 排除**全部 `Actual` 调用**（含非四角色、辅助、失败、取消记录）的族系并集；族系判定必须先剥离 provider 前缀且仅排具体模型，不整块屏蔽 provider。

---

## 五、权威公开基准与系统真值索引

详细说明见 [references/links_and_benchmarks.md](references/links_and_benchmarks.md)。

- **`[LOCAL-VERIFIED]`**：本机可复算事实（只读发现清单、`Plan` 规范哈希、离线测试退出码）；
- **`[EXTERNAL-UNVERIFIED]`**：外部公开榜单（AA / LMSYS Arena / T-Bench / SWE-bench）与未编码进模型标识的计费倍率，本机无法自证，引用前须人工核对。
- **`scripts/verify_benchmarks.sh` 默认离线**（不自动联网，外链检查需显式授权且永不进入排序或 CI）。

---

## 六、受控 CLI 用法与破坏性迁移速查

详细派发与模板见 [references/dispatch_guide.md](references/dispatch_guide.md) 与 [docs/HOST-INTEGRATION.md](docs/HOST-INTEGRATION.md)。

### 1. Path P 公开 CLI（`scripts/local_routing.mjs`）
```bash
# 1. 本地只读发现（显式 --root 完全替换默认 ~/.zcode）
node scripts/local_routing.mjs discover --adapter zcode --root /path/to/zcode-root [--allow-metadata-projection]

# 2. 脱敏 Manifest 补缺
node scripts/local_routing.mjs discover --adapter manifest --input gap-fill.json

# 3. 生成确定性静态 Plan（可选 --policy 与显式 --existing-chain）
node scripts/local_routing.mjs generate --inventory inv.json [--policy pol.json] [--existing-chain legacy.json]

# 4. 校验契约与静态合格性
node scripts/local_routing.mjs validate --inventory inv.json --policy pol.json --plan plan.json [--require-static-eligible]

# 5. 输出角色建议（永远 dispatchable: false；--probe 需三参数且从 credentialEnv 读凭据）
node scripts/local_routing.mjs resolve --role <planner|executor|deep|reviewer> --inventory inv.json --policy pol.json --plan plan.json
```

### 2. 破坏性迁移提醒
- 旧 `scripts/resolve_role.{mjs,sh}` **裸名字模式退出 `2`**（必须带 `--json` 或 `--print-exclusions`），已移除虚构 Agent 名与 `~/agent-new` 回落；
- `scripts/install.sh` **默认 `dry-run`（零 `mkdir`）**，传 `--apply` 才写入软链；
- `scripts/materialize_agents.mjs` **仅输出草案**，不默认写 `~/.zcode/agents/`；
- `scripts/verify_benchmarks.sh` **默认离线**；
- `dependencies/package.json` `test:offline` 路径已修复为 `../scripts/test_*.mjs`。

### 3. 离线全量验证命令
```bash
node --test tests/routing-contract.test.mjs tests/routing-discovery.test.mjs tests/routing-ranking.test.mjs tests/routing-host.test.mjs tests/routing-cli.test.mjs tests/routing-e2e.test.mjs
node scripts/test_standalone.mjs
node scripts/test_identity_backfill.mjs
bash scripts/test_resolve_role.sh --offline
```

---

## 七、支持与参考文档导航

* **[全角色职责定义与四重奏协作流](references/roles_and_triad_cooperation.md)**
* **[轻量依赖声明与应用开发全流程](references/app_development_workflow.md)**
* **[方案修订方案与 GRILL-ME 审问协议](references/revision_and_grillme_protocol.md)**
* **[静态排序选择原则与两池降级铁律](references/static_sorting_principles.md)**
* **[权威基准评测链接与系统关键物料索引](references/links_and_benchmarks.md)**
* **[全角色 Subagent 派发指南与输入输出契约](references/dispatch_guide.md)**
* **[依赖按需安装与调用说明](dependencies/instructions.md)**
* **[宿主接入与迁移文档](docs/HOST-INTEGRATION.md)**
* **[架构说明与六层测试](docs/ARCHITECTURE.md)**
