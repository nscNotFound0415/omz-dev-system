# OMZ 全角色应用开发方案与规范驱动工作流

本文档定义以 **Planner（规划）➔ Executor/Deep（工蜂）➔ Reviewer（法官）** 协同为核心的应用开发工程标准。

---

## 一、轻量依赖声明与智能体按需自装

**“轻量声明，按需自装，杜绝臃肿打包”**：
1. **技能与仓库零臃肿**：
   - 技能和公共工作区**绝不预打包**庞大的 `node_modules/` 或 Python `.venv/`；
   - 本技能自身代码仅依赖 **Node 20 标准库**（`node:fs` / `node:path` / `node:http` / `node:crypto` / `node:test` / `fetch`），无第三方运行时依赖且**绝不自动安装**；
   - 项目侧可选声明见 `dependencies/package.json`（含 `test:offline` 修复路径 `../scripts/test_*.mjs`）和 `dependencies/requirements.txt`。
2. **免安装与按需自装策略**：
   - **CLI 工具优先采用免预装执行**：例如 OpenSpec 工具直接使用 `npx @fission-ai/openspec ...` 调用；
   - **项目级依赖按需自装**：若应用需要额外测试或依赖库，执行工蜂在收到任务后，在应用根目录按需执行最小安装。

---

## 二、端到端应用开发五阶段流水线

### 阶段 1：需求解构与探查（Planner 主导）
- **环境与现状审视**：使用 `Read` 和 `Bash` 探查系统现有代码、配置与历史 OpenSpec 变更（`openspec/changes/`）；
- **范围与边界厘清**：明确目标（Goals）与非目标（Non-Goals），排查向后兼容性、信任边界（Path P vs Path H）与受影响模块。

### 阶段 2：脚手架生成与规范四大物料编制（Planner 主导）
1. **生成变更脚手架**：
   ```bash
   npx @fission-ai/openspec new change <kebab-case-change-name>
   ```
2. **编制标准化四大核心物料**：
   - **`proposal.md`**：阐明 `## Why`、`## What Changes`、`## Capabilities`、`## Impact`；
   - **`design.md`**：阐明 `## Context`、`## Goals / Non-Goals`、`## Decisions`（含被否决的备选方案）、`## Risks / Trade-offs`；
   - **`specs/<domain>/spec.md`**：形式化增量规范，严格遵循 `# Spec Delta` ➔ `## ADDED / MODIFIED Requirements` ➔ `### Requirement: ...` ➔ `#### Scenario: ...`（`- **WHEN**` / `- **THEN**`）；
   - **`tasks.md`**：按依赖拓扑划分的原子任务清单，明确标注文件所有权边界、验证命令与独立门禁记录路径，初始全为未完成项（`- [ ]`）。
3. **规范合规自检**：
   ```bash
   npx @fission-ai/openspec validate <kebab-case-change-name>
   ```

### 阶段 3：GRILL-ME 审问与规范准入（审问者 / Reviewer 主导）
- 对四大物料发起 GRILL-ME 对抗性追问（详见 [revision_and_grillme_protocol.md](revision_and_grillme_protocol.md)）；
- Planner 逐条答复并修订设计，**未答项清零且独立法官确认通过**后，由受控流程/主理人批准进入实现阶段。

### 阶段 4：原子任务实施与单测编写（Executor / Deep 工蜂主导）
1. **任务领取**：执行工蜂按模块所有权边界逐项完成 `tasks.md` 任务，**严禁越界修改未分配模块文件**；
2. **代码与测试双产出**：工蜂每实现一个原子特性，必须同步编写 `node:test` / 单元测试并实际运行，确保 **Exit Code 0 且零 `skip`/`todo`/`cancel`**；
3. **严禁自封通过**：工蜂不得擅自修改 `tasks.md` 勾选为完成（由独立法官验收裁定）。

### 阶段 5：客观对抗代码验收（Reviewer 法官主导）
1. **证据收集**：Reviewer 在只读沙箱中提取工作区状态（`git diff` / 树哈希）与全部适用测试命令的真实退出码；
2. **场景比对**：将真实测试行为与 `specs/` 中的 Scenario 条款逐项核验，检查文档迁移与边界诚实披露；
3. **裁决与书面记录**：
   - 裁决通过：生成独立书面验收记录（含 `module`、`commit/treeHash`、法官与全部执行模型及非同源依据、平台/Node、精确命令/退出码、TAP 计数/场景 ID、缺陷/结论）；
   - 裁决驳回：明确列出违背的 Scenario 与缺陷清单（连续 3 次打回触发熔断）。
   - **诚实提示**：在真实宿主尚未接入 Path H 控制面隔离时，仅可交付 Path P 建议功能与假宿主参考测试结果，不得将假宿主测试宣称为真实宿主独立验收。
