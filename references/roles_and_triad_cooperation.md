# OMZ 全角色职责定义与四重奏协作流

本文档定义 OMZ 体系中四大核心角色——**规划大脑（Planner）**、**主力工蜂（Executor）**、**深度工蜂（Deep）**、**独立法官（Reviewer）** 的职责定位、声明与真实权限区别、三权分立及协作状态机。

---

## 一、四大角色定位与双层权限矩阵

> **重要边界**：Agent frontmatter 中的 `tools` 仅产生只读声明字段 `declaredAccess`（`write-capable` / `shell-capable` / `read-declared` / `unknown`）。`declaredAccess` **不是**真实沙箱证明；`Bash`-only 会被判为 `shell-capable`（可执行 shell 写入），绝不会判为只读。真实执行权限与沙箱由可信宿主 Path H（`Registration`）强制实施。

| 角色名称 | 英文标识 | 核心定位与职责 | `declaredAccess` 期望 | Path H 宿主真实 `sandbox` / `effectivePermissions` |
| :--- | :--- | :--- | :--- | :--- |
| **规划大脑** | **Planner** | 业务需求解构、架构设计、边界厘清与 OpenSpec 四大物料生成。**严禁编写生产实现代码。** | `write-capable`（限物料） | `planner-scoped` / `artifact-write` |
| **主力工蜂** | **Executor** | 按 `tasks.md` 原子清单编写生产代码与单元测试。高吞吐、零擅改。 | `write-capable` | `workspace-scoped` + `allowedPaths` / `workspace-write`（需宿主 `specApproval`） |
| **深度工蜂** | **Deep** | 复杂重构、疑难 Bug 根因攻坚与跨模块改造，保持向后兼容。 | `write-capable` | `workspace-scoped` + `allowedPaths` / `workspace-write`（需宿主 `specApproval`） |
| **独立法官** | **Reviewer** | 以 `specs/` 与真实测试退出码客观验收 Diff 与产物。**全 `Actual` 非同源对抗审查。** | `read-declared`（无 `Write`/`Edit`/`Bash`） | 真实 `read-only` 沙箱 / `read-only`（需绑定 `artifactHash` + `specApproval` + `quiescent: true`） |

---

## 二、三权分立与不可越权铁律

1. **规划与实现分离（Planner vs Executor/Deep）**：
   - Planner 只产出确定性规范与原子任务；
   - Executor / Deep 不得自行批准规范（`specApproval` 必须由宿主记录）、不得扩大 `allowedPaths` 范围、不得私自放宽需求。
2. **实现与审查分离（全 `Actual` 集合 vs Reviewer）**：
   - 法官必须处于宿主真实 `read-only` 沙箱中；
   - Path H 运行时排除 `HostSnapshot.executions` 中**所有实际参与者**（含非四角色、辅助、自定义 `roleLabel`、Planner、子调用、失败/取消记录）的族系并集；任一调用身份/族系未知、`coverage !== "complete"`、`quiescent !== true` 或存在 `started`/`unknown` 状态，直接阻断派发。
3. **Path P 建议与 Path H 实权分离**：
   - 公开 CLI（Path P `local_routing.mjs`）永远返回 `dispatchable: false` 与 `reviewerAcceptance: "unavailable"`；
   - 真实 ZCode 宿主尚未接入独立 Path H 控制面隔离时，系统只能运行在 Path P 建议模式（无法独立证明原生宿主未进行同源调用或越权派发）。

---

## 三、四重奏全生命周期协作状态机

```text
       [用户需求 + 本地只读盘点]
             │  local_routing.mjs discover -> generate -> validate
             ▼
    ┌─────────────────┐
    │ 1. Planner 规划 │  Path P 建议候选 / Path H 核准 planner-scoped 初始派发
    └────────┬────────┘
             │ 产出四大物料 (proposal / design / specs / tasks)
             ▼
    ┌─────────────────┐
    │ 2. GRILL-ME 审问│  十大核心维度对抗追问，未答项=0 准入
    │    与宿主批复   │  可信宿主记录 specApproval
    └────────┬────────┘
             │ 规范核准
             ▼
    ┌─────────────────┐
    │ 3. 工蜂编码实现 │  Executor / Deep（workspace-scoped + allowedPaths）
    │    与单测编写   │  严格按 tasks.md 推进，全部单测 Exit Code 0
    └────────┬────────┘
             │ 工作区静止 (quiescent=true) + 绑定 artifactHash
             ▼
    ┌─────────────────┐
    │ 4. Reviewer     │  Path H 全 Actual 非同源检查 + read-only 沙箱派发
    │    独立终审裁决 │  (无真实 Path H 隔离时仅提供 Path P 建议，不标独立验收)
    └────────┬────────┘
             ├─ [验收通过] ──── 交付合并
             └─ [打回重试] ──── 工蜂返工（连续 3 次打回熔断 BLOCKED）
```
