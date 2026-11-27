---
name: omz-dev-system
description: "多智能体协同开发与选模规范（可独立开源使用）：规划大脑 (Planner)、主力工蜂 (Executor)、深度工蜂 (Deep)、独立法官 (Reviewer) 四角色协同体系；规范驱动应用开发方案（轻量依赖按需自装 / OpenSpec 四大物料）；方案修订与对抗性审问（GRILL-ME 十大必问 / 实测证据闭环）；静态排序四大铁律（四池隔离 / 账号池例外披露 / 控耗双优 / 能力梯次 / 强制非同源实探）。附带可执行的探活派发工具与离线自动化测试。触发场景：多 Agent 协同开发、系统设计、重构攻坚、代码审查、模型选型或调度任一子智能体。"
---

# OMZ 全角色协同开发与选模规范 (OMZ Multi-Agent Dev System)

本技能定义 **规划大脑（Planner）**、**主力工蜂（Executor）**、**深度工蜂（Deep）** 与 **独立法官（Reviewer）** 四角色的完整协作工程标准、静态排序铁律与落地链路。

> **可独立运行**：本技能不绑定任何私有仓库。规范与原则部分完全自包含；
> 探活派发工具既能接入宿主运行时（带额度探针与熔断感知的解析器），
> 也能仅凭一份静态链配置 + provider 端点配置**独立完成解析与实探**。

---

## 核心闭环架构：四角色协同与决策流

```text
               ┌────────────────────────────────────────────────────────┐
               │ 1. 静态排序与动态实探 (Static Selection & Probe)         │
               │    - 四池隔离 (Pool-First) 与账号池例外显式披露          │
               │    - 静态真值配置 · 运行期根据Agent模型库存动态自选 (--probe)│
               └──────────────────────────┬─────────────────────────────┘
                                          │ 探活并派发 Planner
                                          ▼
               ┌────────────────────────────────────────────────────────┐
               │ 2. 规范驱动开发 (Spec-Driven Application Dev)           │
               │    - 纯净规划，绝不写业务代码 · 轻量依赖按需自装 (npx)   │
               │    - OpenSpec 四大物料 (proposal / design / specs / tasks)│
               └──────────────────────────┬─────────────────────────────┘
                                          │ 初稿完成
                                          ▼
               ┌────────────────────────────────────────────────────────┐
               │ 3. 方案修订与对抗审问 (Revision & GRILL-ME Protocol)    │
               │    - 审设计不审用户 · 十大必问 · 未答项=停报 (零未答准入) │
               │    - 实测证据驱动修订 (R1-R13 闭环) · 消除伪兜底与歧义   │
               └──────────────────────────┬─────────────────────────────┘
                                          │ 规范核准，派发实现
                                          ▼
               ┌────────────────────────────────────────────────────────┐
               │ 4. 工蜂任务实现 (Executor / Deep Implementation)        │
               │    - 常规任务交 Executor (高吞吐)，疑难复杂交 Deep (攻坚)│
               │    - 严格按 tasks.md 原子推进，代码伴随单测 (Exit 0)     │
               └──────────────────────────┬─────────────────────────────┘
                                          │ 提交 Git Diff 与测试
                                          ▼
               ┌────────────────────────────────────────────────────────┐
               │ 5. 法官独立沙箱终审 (Reviewer Adversarial Review)        │
               │    - 严格只读沙箱 · 强制传参逐档实探非同源法官 (--against)  │
               │    - 以 Spec 为唯一真值 · 验收通过合入 / 连续 3 次打回熔断 │
               └────────────────────────────────────────────────────────┘
```

---

## 一、四大角色定位与权能矩阵

详细说明见 [references/roles_and_triad_cooperation.md](references/roles_and_triad_cooperation.md)。

| 角色名称 | 核心职责 | 工具权限 | 核心纪律 | 典型首选模型 |
| :--- | :--- | :--- | :--- | :--- |
| **规划大脑 (Planner)** | 业务解构、系统架构设计、边界厘清与 OpenSpec 四大物料生成 | `Read`, `Bash`, `Write`, `Edit` (限物料) | **纯净规划，绝对不直接写生产实现代码** | `gpt-6.2-sol` (cpa) / `gemini-4-hydrogen` (ag) |
| **主力工蜂 (Executor)** | 依据 `tasks.md` 逐项实现功能并编写单元测试 | `Read`, `Bash`, `Write`, `Edit` | **按图索骥，严禁擅自修改设计或放宽边界** | `MiniMax-M3.1-Flash` / `gemini-3.8-flash` |
| **深度工蜂 (Deep)** | 攻坚复杂重构、疑难 Bug 修复与多模块耦合改造 | `Read`, `Bash`, `Write`, `Edit` | **深入根因分析，保持向后兼容，回归测试防退化** | `gemini-4-hydrogen` (ag) / `glm-5.3` (1M) |
| **独立法官 (Reviewer)** | 审查真实 Git Diff、树哈希与单测退出码，比对 Spec 验收条件 | **严格只读沙箱**：仅 `Read`, `Bash` | **严格非同源对抗审查，严禁同源自审自查** | `claude-sonnet-4-6` (ag) / `gpt-6.2-sol` (cpa) / `deepseek-flash` |

---

## 二、全角色应用开发方案（轻量依赖与规范驱动）

详细说明见 [references/app_development_workflow.md](references/app_development_workflow.md)。

### 1. 轻量依赖哲学（按需自装，零臃肿打包）
* **依赖绝不预先全量打包**：技能与工作区不包含数百兆庞大的 `node_modules/`；
* **声明式配置**：在 `dependencies/package.json`（OpenSpec ^2.2.0）与 `dependencies/requirements.txt`（pytest >=9.0.0）中声明依赖清单；
* **按需自装与免安装调用**：
  * OpenSpec 工具链优先通过 `npx @fission-ai/openspec` 免安装即时调用；
  * 执行工蜂在进入具体实现阶段时，按需在项目根目录执行最小安装（如 `npm i -D ...` 或 `pip install ...`）。详见 [dependencies/instructions.md](dependencies/instructions.md)。

### 2. 脚手架与标准化四大核心物料
1. **初始化变更脚手架**：
   ```bash
   npx @fission-ai/openspec new change <kebab-case-change-name>
   ```
2. **四大核心物料标准结构**：
   - **`proposal.md`**：动机（Why）、改动概要（What Changes）、权能清单（Capabilities）、影响范围（Impact）；
   - **`design.md`**：上下文背景、目标/非目标（Goals/Non-Goals）、架构决策（Decisions D1/D2 及被否决方案）、风险取舍；
   - **`specs/<domain>/spec.md`**：增量场景规范，严格以 Gherkin 语法书写（`- **WHEN**` 与 `- **THEN**`），提供客观检验真值；
   - **`tasks.md`**：按依赖拓扑编号的原子任务清单（细粒度可独立完成），带指定修改文件与单测命令，初始全为未完成项。
3. **合规自检命令**：
   ```bash
   npx @fission-ai/openspec validate <kebab-case-change-name>
   ```

---

## 三、方案修订方案与对抗性审问协议（GRILL-ME）

详细说明见 [references/revision_and_grillme_protocol.md](references/revision_and_grillme_protocol.md)。

### 1. GRILL-ME 审问原则
* **审设计，不审用户**：审问者追问的是系统设计的漏洞、边界、歧义和确定性；普通工程选择（阈值、数据结构、测试方式）由主理人和 Planner 自行决定并记录理由，**不把技术选型推给用户**。
* **未答上来 = 停报（零未答项准入）**：设计文档中没有明确答案或写“实现时再说”的，未答项不为 0 绝对禁止进入实现。

### 2. 必问的十类核心问题
1. **真值来源**：权威数据在哪里？系统内是否存在第二套真值造成事实冲突？
2. **覆盖对象**：规则覆盖哪些真实形态？抽样来源与覆盖率分子/分母是什么？
3. **漏报分析**：哪些合法材料会被系统误判为“不认识”？严禁写模糊的“其他”。
4. **误报分析**：哪些合法内容会被系统误判为错误？举出真实反例。
5. **歧义消除**：同一输入是否存在多种合法解释？如何保证百分之百确定性选择？删除伪兜底。
6. **失败模式**：数据缺失、损坏、并发、超预算时，系统是停报还是放行？停报是否点名？
7. **绝对确定性**：跨环境跨实现运行，输出是否逐字节一致？
8. **兼容性与回滚**：是否破坏旧会话/旧测试？破坏是否显式、可回滚？
9. **权限越权防范**：是否越权改动核心决策、外部交易指令或派发权限？
10. **可测试性保证**：每个场景能否用临时沙箱、固定 Mock 时钟、故障注入完成独立测试？

### 3. 实测证据驱动的修订原则（R1–R13 闭环经验）
* **清除承重错误假设**：凡被复现命令证明错误的断言必须重构全链路，每条修订断言必须附**可复现命令**与真实输出摘要；
* **消除伪兜底与量化唯一性**：匹配数恰好为 1 视为成功；≥2 必须判定为歧义并抛出显式异常，禁止“默认选第一个”；
* **绝对时刻比对**：时间比对必须统一解析为 UTC `datetime` 绝对时刻，禁止弱字符相等判断；
* **双本账一致**：新增状态必须同步重放器（`_replay()`），内存账与持久化日志必须强一致；
* **零计费与预算闸**：未推理错误（401/配置缺失）必须释放预占配额，避免幽灵扣款打爆预算闸；
* **版本修订说明**：物料末尾必须附带逐条对应的修订说明（如 `v2 修订说明`）。

---

## 四、静态排序选择原则（四大铁律与共池披露）

详细说明见 [references/static_sorting_principles.md](references/static_sorting_principles.md)。

1. **四池隔离优先原则（Pool-First Rule · 系统级最高铁律）**：
   * **“额度是账号池级的，不是模型级的”**：在单次任务生命周期中，四个激活角色——**Planner、Executor、Deep、Reviewer**，其首选档位（#0）原则上必须来自**四个互不重叠的独立账号池**。
   * 账号池真值：`cpa` (Codex Plus), `minimax_official` (MiniMax), `antigravity_gemini` (Gemini 周桶), `antigravity_claude` (Claude 周桶), `cmdc` (Command Code), `opencode_go` (OpenCode Go), `workbuddy_wuyue` (吴越号), `deepseek_official` (官方按量)。
   * **例外必须显式披露**：任何「两角色共用一个额度池」的特批，都必须同时
     （1）在静态链配置里显式登记（如 `poolException`，写明角色对与理由）；
     （2）在**本铁律条目内**直接写出，不得只藏在配置里；
     （3）写清载体账号递补次序（如 主账号 → 同族次账号 → …），且**换号是一次新决策**，必须显式成档，不许代理或解析器私自偷换载体；
     - **余额是波动值**：静态链 `desc` 里的余额百分比是设计时快照，引用具体数字前必须先跑额度探针取当前值。
   * **备选档位严禁同池紧挨**（前一档池耗尽，同池后一档必然同样不可用）。
2. **控耗与能力双优原则（Capacity & Cost-Conscious）**：
   * 规划大脑必须能力强，但**绝不选用极速烧 token 的高倍率旗舰（如 Astra）**；
   * 首选选用高性价比旗舰 **GPT-6.2 Sol**（A/B 两套链的 Planner 首选恒定）；备选接力免费周桶旗舰 **Gemini 4 Hydrogen**（Antigravity Gemini 独立周桶）。
   * **证据边界**：具体扣费倍率本机无可复算字段，属外部未核验项，引用前须人工核对（详见 [references/links_and_benchmarks.md](references/links_and_benchmarks.md)）。
3. **能力梯次匹配原则（Role-to-Capability Matching）**：
   * **Executor**：量大管饱、吞吐高、零边际成本（MiniMax Flash / Gemini 3.8 Flash）；
   * **Deep**：能力比主力稍微强点即可，专攻复杂重构与疑难 Bug（Gemini 4 Hydrogen / GLM-5.3）；
   * **Reviewer**：能力与深度工蜂相当，只读沙箱，客观对抗验收。
4. **非同源对抗审查原则（Non-Homologous Review）与逐档实探传参**：
   * 审查法官严禁与执行侧同源（MiniMax/Gemini 与 Claude/GPT/GLM/DeepSeek 隔离），杜绝自审自查。
   * **派发法官必须带参**：运行 `resolve_role.sh reviewer --against <executor>`，脚本底层自动排除同族系模型，并逐档发送 `--probe` 实探，跳过 429 与网络不可用档位，直到选出真实健康的非同源法官。
5. **双链配置真值与动态自选机制**：
   * 两条链本质上是两套静态链配置，调度核心在于：**在运行期根据当前 Agent 拥有的模型库存与实时健康状态，通过 `--probe` 实探动态自选最合适的可用模型**。

---

## 五、权威公开基准与系统真值链接全景索引

详细说明见 [references/links_and_benchmarks.md](references/links_and_benchmarks.md)。
**证据分级铁律**：选型依据分 `[LOCAL-VERIFIED]`（本机可复算，带文件路径与命令）与 `[EXTERNAL-UNVERIFIED]`（外部榜单，本机无法自证，须人工核对）。复核命令：`bash scripts/verify_benchmarks.sh`。

### 1. 公开权威评测基准
* **Artificial Analysis (AA)**：[https://artificialanalysis.ai/](https://artificialanalysis.ai/)（综合推理与性价比指数，实测 HTTP 200）
* **LMSYS Chatbot Arena**：[https://lmarena.ai/](https://lmarena.ai/)（盲测人类偏好 Elo 排行榜；命令行 curl 触发 Cloudflare 403 人机防护，需浏览器访问）
* **Terminal-Bench (T-Bench)**：[https://www.tbench.ai/](https://www.tbench.ai/)（真实终端命令行与长程任务解决率，实测 HTTP 200）
* **SWE-bench**：[https://www.swebench.com/](https://www.swebench.com/)（开源真实软件工程缺陷修复率，实测 HTTP 200）
* **OpenSpec 规范工具**：[https://github.com/fission-ai/openspec](https://github.com/fission-ai/openspec)（最新稳定版本 v2.2.0，实测 HTTP 200）

### 2. 本技能的核心文件与接入点
* **静态链配置**：由 `$OMZ_CONFIG` / `$OMZ_HOST_ROOT` / 自动发现定位（默认形状 `<host>/.omz/config.json`），详见 [docs/HOST-INTEGRATION.md](docs/HOST-INTEGRATION.md)
* **本技能工具**：`scripts/resolve_role.sh`（探活 + 强制非同源）、`scripts/resolve_role.mjs`（实现）、`scripts/materialize_agents.mjs`（派生 agent 物化）、`scripts/test_resolve_role.sh`（主测试套件）、`scripts/test_standalone.mjs`（离线确定性测试）、`scripts/test_identity_backfill.mjs`（身份回填单测）、`scripts/verify_benchmarks.sh`（基准复核）

---

## 六、全角色标准派发指南与实操脚本

详细指南与 Prompt 模板见 [references/dispatch_guide.md](references/dispatch_guide.md)。

### 1. 探活可用 Agent（含非同源联动传参）
```bash
# 1. 探活 Planner
scripts/resolve_role.sh planner
# 输出: omz-planner-sol

# 2. 探活 Executor
scripts/resolve_role.sh executor
# 输出: executor-<provider>-<model>（视实时额度顺延）

# 3. 探活 Deep
scripts/resolve_role.sh deep
# 输出: deep-<provider>-<model>

# 4. 探活 Reviewer (【必传】执行侧 agent，强制底层逐档实探非同源法官)
scripts/resolve_role.sh reviewer --against openspec-executor
# 自动避开同族模型，实探通过后输出非同源法官

# 5. 离线查看过滤口径（不发网络请求，便于审计）
scripts/resolve_role.sh reviewer --against gpt-6.2-sol --print-exclusions

# 6. 物化派生 agent 文件（让解析出的名字真正可被 spawn）
node scripts/materialize_agents.mjs

# 7. 自动化回归测试（离线，无需密钥）
bash scripts/test_resolve_role.sh
```

### 2. 派发调用与防范熔断
使用 ZCode 的 `Agent` 工具传入探出的 Agent，注入标准输入契约 Prompt。
若工蜂提交的代码连续 3 次未能通过 Reviewer 验收，系统触发**熔断机制（Circuit Breaker）**，任务状态转入 `BLOCKED`，由人工主理人或 Planner 介入重新审视需求。

---

## 七、支持与参考文档导航

* **[全角色职责定义与四重奏协作流](references/roles_and_triad_cooperation.md)**：深入理解四角色的权能矩阵、三权分立与状态机流转。
* **[轻量依赖声明与应用开发全流程](references/app_development_workflow.md)**：查看免打包依赖调用、OpenSpec 四大物料编制与单测验收闭环。
* **[方案修订方案与 GRILL-ME 审问协议](references/revision_and_grillme_protocol.md)**：查看对抗性审问十大维度与实测证据驱动的 R1-R13 闭环方法论。
* **[静态排序选择原则与多池调度铁律](references/static_sorting_principles.md)**：查看四池隔离最高铁律、账号池例外披露、控耗双优与动态自选机制。
* **[权威基准评测链接与系统关键物料索引](references/links_and_benchmarks.md)**：查看外部权威评测与内部核心脚本全景路径。
* **[全角色 Subagent 派发指南与输入输出契约](references/dispatch_guide.md)**：获取各角色的标准 Prompt 模板、非同源传参与容灾策略。
* **[依赖按需安装与调用说明](dependencies/instructions.md)**：查看 node / python 依赖按需自装指引。
* **[自动化测试套件](scripts/test_resolve_role.sh)**：27 项回归测试（参数拒绝 8 + 过滤口径 6 + 四角色实探 4 + 非同源与身份一致性 8 + 身份回填离线单元测试 1 组），可直接复跑。
* **[身份回填离线单元测试](scripts/test_identity_backfill.mjs)**：12 项确定性测试，覆盖 executor/deep 跨 provider 顺延后的 carrier 身份重建。
* **[基准与选型真值复核脚本](scripts/verify_benchmarks.sh)**：区分本机可核验事实与外部未核验榜单数值。
* **[宿主接入文档](docs/HOST-INTEGRATION.md)**：如何接入自己的静态链配置与 provider 端点。
* **[架构说明](docs/ARCHITECTURE.md)**：四角色协作状态机与派发工具的内部结构。
