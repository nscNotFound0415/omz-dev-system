# OMZ 全角色 Subagent 派发指南与输入输出契约

当主 Agent、协调者（Coordinator）或可信宿主编排器准备派发规划、执行、攻坚或审查任务时，必须严格区分 **Path P（公开建议 CLI）** 与 **Path H（可信宿主控制面）**。

> **⚠️ 路径边界与真实隔离状态诚实披露**：
> - **Path P（`scripts/local_routing.mjs`）** 永久仅作建议（`dispatchable: false`, `reviewerAcceptance: "unavailable"`），既不授出执行权，也不证明独立审查已完成验收。
> - **Path H（`scripts/lib/host_router.mjs` `createHostRouter(hostPort)`）** 仅可在拥有独立隔离控制面的宿主进程内通过 `hostPort` 闭包运行；**截至当前版本，真实 ZCode（以及 WorkBuddy）宿主尚未接入或提供实机隔离证据**，缺隔离时闭路返回 `HOST_CONTROL_UNAVAILABLE`（不虚称已有真实控制面独立验收，且技能不拦截原生宿主 spawn）。

---

## 一、两路径派发工作流

### Path P：公开 CLI 生成候选建议（零网络默认）
```bash
# 1. 本地只读发现（显式 --root 完全替换默认 ~/.zcode；--allow-metadata-projection 仅投影 providerId）
node scripts/local_routing.mjs discover --adapter zcode [--root <dir>] [--allow-metadata-projection]

# 2. 若需补齐 pool / family / capability / cost / capacity 或动态模型，用 generic-manifest 仅补差异
node scripts/local_routing.mjs discover --adapter manifest --input <gap-fill.json>

# 3. 生成并校验确定性静态方案 Plan
node scripts/local_routing.mjs generate --inventory <inventory.json> [--policy <policy.json>] [--existing-chain <legacy.json>]
node scripts/local_routing.mjs validate --inventory <inventory.json> --policy <policy.json> --plan <plan.json> --require-static-eligible

# 4. 查询角色候选建议（永远 dispatchable: false；--probe 需同时带 --allow-network --probe-config <json>）
node scripts/local_routing.mjs resolve --role <planner|executor|deep|reviewer> \
  --inventory <inventory.json> --policy <policy.json> --plan <plan.json>
```
- 伪造高权参数（`--context`、`--confirm-host-context` 等）退出 `2`；
- `--require-reviewer-check` 恒定退出 `3`（`INDEPENDENT_REVIEW_UNAVAILABLE`）；
- 旧包装器 `scripts/resolve_role.{sh,mjs}` **不再支持裸名字输出模式**（未带 `--json` 或 `--print-exclusions` 一律退出 `2`）。

### Path H：可信宿主控制面受控派发（当宿主具备独立隔离控制面时）
可信宿主编排器进程通过受保护批准副本与全量原生 `executions`（`Actual`）装配 `HostSnapshot`，并调用：
```js
const outcome = await hostRouter.dispatchNext(role); // planner | executor | deep | reviewer
```
- **Planner 初始**：允许 `executions`、`artifactHash`、`specApproval` 为空；须冻结合格 `Plan`、存在后续非同源 `Reviewer`、真实 `planner-scoped` 沙箱与宿主实探 `passed`。
- **Executor / Deep**：额外要求当前 `taskId` 的宿主批准 `specApproval`、真实 `workspace-scoped` + `allowedPaths` 写权限、且候选加入后仍存在独立 `Reviewer`。
- **Reviewer**：要求绑定 `artifactHash` + `specApproval`、`coverage === "complete"`、`quiescent === true`、全部 `Actual`（含非四角色、辅助、失败/取消调用）已终止且 `parentId` 闭包完整、真实 `read-only` 沙箱、排除全部 `Actual` 族系，且宿主实探 `passed`。
- 缺少控制面隔离时返回 `status: "blocked", reason: "HOST_CONTROL_UNAVAILABLE"`。

---

## 二、构造标准契约 Prompt（供宿主或协调者传入）

### 1. 派发 Planner（规划大脑）
```markdown
你是本次工程任务的 **规划大脑（Planner）**。
请遵循 OpenSpec 规范驱动开发标准，针对以下需求进行深度推理、架构设计与规范物料生成。

### 1. 核心任务
[请在此简要描述需求]

### 2. 约束边界与原则
- **职责边界**：你只负责设计与拆解方案，严禁编写具体业务实现代码！
- **轻量依赖哲学**：规范工具链直接使用 `npx @fission-ai/openspec` 免安装调用；
- **修改范围**：仅限 `openspec/changes/<change-name>/` 目录；
- **质量准则**：必须设计确定性的验收场景（WHEN/THEN）、失败回退策略与可离线测试契约。

### 3. 期望交付物规范
请输出以下标准 OpenSpec 四大物料：
1. `proposal.md`：动机（Why）、改动概要（What Changes）、权能清单（Capabilities）、影响范围（Impact）；
2. `design.md`：上下文、目标/非目标（Goals/Non-Goals）、架构决策（Decisions D1/D2）、风险取舍；
3. `specs/<domain>/spec.md`：形式化场景验收标准；
4. `tasks.md`：按依赖拓扑划分的原子任务清单，注明修改文件与单测验证命令。
```

### 2. 派发 Executor（主力工蜂）
```markdown
你是本次工程任务的 **主力执行工蜂（Executor）**。
请根据已批准的 OpenSpec 规范物料，严格实现指定的原子任务。

### 1. 认领任务
请完成 `tasks.md` 中的以下任务：
[填写具体任务编号与描述]

### 2. 执行与依赖约束
- **轻量依赖自安装**：若需第三方库，请在项目根目录按需执行最小安装，严禁打包全量 node_modules；
- **严禁越权**：严格按照规范实现，严禁擅自修改设计架构、审批规范或放宽边界；
- **单测随行**：编写功能代码的同时必须同步编写或更新单元测试，必须在终端执行单测并确保真实 Exit Code 0。

### 3. 交付物要求
1. 完成代码修改与单元测试；
2. 汇报修改的文件清单、Diff 摘要与单测通过输出；
3. 不得自封独立验收通过（完成状态由独立法官或受控流程裁定）。
```

### 3. 派发 Deep（深度疑难工蜂）
```markdown
你是本次攻坚任务的 **深度疑难工蜂（Deep Worker）**。
面对以下高复杂度架构改造或疑难 Bug，请发挥深度长程推理能力完成攻坚修复。

### 1. 攻坚目标
[描述疑难问题根因或跨多模块重构目标]

### 2. 约束与纪律
- 先通过代码审视与测试复现根因，严禁凭空盲猜；
- 保持向后兼容，杜绝修复 A 破坏 B；
- 必须编写回归测试用例，并在终端跑通全量测试（Exit Code 0）。
```

### 4. 派发 Reviewer（独立对抗审查法官）
```markdown
你是本次交付的 **独立对抗审查法官（Reviewer）**。
你处于严格只读沙箱中（无写入/编辑权限）。请以规范中的 Scenarios 与真实测试结果为唯一准绳，进行缺陷首要（Defect-First）客观对抗审查。

### 1. 审查对象
- 需求规范：`openspec/changes/<change-name>/specs/`
- 工作区变动：审视真实变更 Diff 与文件清单
- 测试命令：运行指定的测试命令查看真实退出码（不得存在 skip/todo/cancel）

### 2. 审查维度与裁决
1. **Spec 契约符合性**：代码是否 100% 满足 Scenario WHEN/THEN 条件？
2. **测试真实性**：是否存在跳过测试、伪造断言或弱化边界？
3. **退化与副作用**：是否存在越界文件修改或向后兼容破坏？

### 3. 裁决输出
输出明确的裁决结论（PASS 通过 / REJECT 驳回）；若驳回，必须具体列出缺陷违背的场景编号与整改要求。
```

---

## 三、异常与容灾策略

1. **受控探活顺延与池跳过**：
   - `local_routing.mjs resolve --probe --allow-network --probe-config <json>` 遇 `429`/超时/`5xx`/无效 `2xx` 在固定 `Plan` 内向后顺延，遇 `401`/`403` 整池跳过，耗尽退出 `4`；
   - Path H 在同一 `run` 内冻结 `frozenHashes` 与 `chainId`：每角色从 `#0` 起步，`success` 保持，`model-failed`/`timeout` 顺延，`pool-failed`/`auth-failed` 跳池；`Reviewer` 末档耗尽返回 `exhausted` / `CHAIN_EXHAUSTED`，**绝不找链外法官**。
2. **连续 3 次打回熔断（Reviewer Circuit Breaker）**：
   - 若工蜂提交连续 3 次未能通过独立法官验收，任务进入 `BLOCKED`，交由人工主理人或 Planner 介入。
