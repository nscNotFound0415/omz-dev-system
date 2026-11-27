# OMZ 全角色应用开发方案与规范驱动工作流

本文档定义以 **Planner（规划）➔ Executor/Deep（工蜂）➔ Reviewer（法官）** 协同为核心的应用开发工程标准。

---

## 一、轻量依赖声明与智能体按需自装

**“轻量声明，按需自装，杜绝臃肿打包”**：
1. **技能与仓库零臃肿**：
   - 技能和公共工作区**绝不预打包**数百兆的 `node_modules/` 或 Python 环境；
   - 依赖信息以标准的 `dependencies/package.json` 和 `dependencies/requirements.txt` 进行元数据声明。
2. **免安装与按需自装策略**：
   - **CLI 工具优先采用免预装执行**：例如 OpenSpec 工具直接使用 `npx @fission-ai/openspec ...` 调用，由环境自动缓存；
   - **项目级依赖按需自装**：若应用需要集成测试或依赖库，执行工蜂在收到任务后，在应用根目录按需执行自安装（如 `npm install -D ...` 或 `pip install ...`）。

---

## 二、端到端应用开发五阶段流水线

### 阶段 1：需求解构与探查（Planner 主导）
- **环境与现状审视**：使用 `Read` 和 `Bash` 探查系统现有代码、配置、历史 OpenSpec 变更（`openspec/changes/`）；
- **范围与边界厘清**：明确目标（Goals）与非目标（Non-Goals），排查向后兼容性与受影响模块。

### 阶段 2：脚手架生成与规范四大物料编制（Planner 主导）
1. **生成变更脚手架**：
   ```bash
   npx @fission-ai/openspec new change <kebab-case-change-name>
   ```
2. **编制标准化四大核心物料**：
   - **`proposal.md`**：阐明 `## Why`（动机）、`## What Changes`（改动点）、`## Capabilities`（新增/修改能力清单）、`## Impact`（受影响模块及外部依赖）；
   - **`design.md`**：阐明 `## Context`、`## Goals / Non-Goals`、`## Decisions`（以 D1, D2 格式记录关键架构决策理由与被否决的方案）、`## Risks / Trade-offs`；
   - **`specs/<domain>/spec.md`**：形式化增量规范，严格遵循 `# Spec Delta` ➔ `## ADDED / MODIFIED Requirements` ➔ `### Requirement: ...` ➔ `#### Scenario: ...`（带 `- **WHEN**` 与 `- **THEN**`）；
   - **`tasks.md`**：按依赖拓扑划分的原子任务清单，每个任务必须细粒度（单人单次能完成），明确标注受影响文件与单测命令，初始全为未完成项：
     ```markdown
     ## 1. 基础设施与接口定义
     - [ ] 1.1 实现配置解析模块 (`src/config.py`)
           - 验证命令: `pytest tests/test_config.py`
     - [ ] 1.2 增加数据持久化接口 (`src/storage.py`)
     
     ## 2. 业务逻辑与错误隔离
     - [ ] 2.1 实现调度执行器核心流程 (`src/runner.py`)
           - 验证命令: `pytest tests/test_runner.py -k test_dispatch`
     ```
3. **规范合规自检**：
   ```bash
   npx @fission-ai/openspec validate <kebab-case-change-name>
   ```

### 阶段 3：GRILL-ME 审问与规范准入（审问者 / Reviewer 主导）
- 对四大物料发起 GRILL-ME 对抗性追问（详见 [revision_and_grillme_protocol.md](revision_and_grillme_protocol.md)）；
- Planner 逐条答复并修订设计，**未答项清零且独立法官确认通过**后，进入实现阶段。

### 阶段 4：原子任务实施与单测编写（Executor / Deep 工蜂主导）
1. **任务领取**：执行工蜂根据 `tasks.md` 逐项执行；
2. **轻量环境准备**：工蜂在执行具体实现前，按需执行最小依赖安装（如 `npm i -D ...` 或 `pip install ...`）；
3. **代码与测试双产出**：工蜂每实现一个原子特性，必须同步编写对应的单元测试，并运行单测确保真实 `Exit Code 0`；
4. **物料更新**：单测通过后，工蜂将 `tasks.md` 中对应的任务勾选为 `- [x]`。

### 阶段 5：客观对抗代码验收（Reviewer 法官主导）
1. **证据收集**：Reviewer 提取工作区状态（`git status --porcelain`）、Git Diff 与真实单测运行结果；
2. **场景比对**：法官在只读沙箱中，将测试行为与 `specs/` 中的 Scenario 条款逐项核验；
3. **裁决与合并**：
   - 裁决通过：打标验收完成，合入主线分支；
   - 裁决驳回：生成结构化缺陷报告（指出违背的 Scenario 与报错日志），工蜂返工修复（连续 3 次打回触发熔断）。
