# omz-dev-system

> **多智能体协同开发与选模规范** —— 一份可独立安装、可开源分发的 Agent Skill。
> 覆盖 **规划大脑 / 主力工蜂 / 深度工蜂 / 独立法官** 四角色协同、
> 规范驱动开发流程、对抗性审问与实测证据修订闭环、
> 静态选模四大铁律，以及**可机械执行的强制非同源审查**派发工具。

[![CI](https://github.com/nscNotFound0415/omz-dev-system/actions/workflows/ci.yml/badge.svg)](https://github.com/nscNotFound0415/omz-dev-system/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## 为什么做这个

多智能体协作最容易翻车的地方不是「模型不够强」，而是三件事没定死：

1. **谁干什么** —— 规划者跑去写代码、审查者顺手改了被审查的文件；
2. **模型怎么排** —— 排序写死在文档里，没人和配置对账，额度一躺平就全线卡死；
3. **规则靠不靠得住** —— 「法官不得与执行侧同源」这种铁律，如果没有工具强制执行，
   它就只是一句倡议。人会忘，模型会忘，只有机器不会。

本技能把这三件事分别落成：**权能矩阵**、**静态链真值**、**带实探的派发工具**。

---

## 快速开始

```bash
# 1. 安装（建立 ~/.zcode/skills/ 软链与别名）
git clone https://github.com/nscNotFound0415/omz-dev-system.git
bash omz-dev-system/scripts/install.sh

# 2. 准备一份静态链配置（最小示例见 docs/SAMPLE-OMZ-CONFIG.json）
export OMZ_CONFIG=/path/to/.omz/config.json

# 3. 探活：问「这个角色现在该派哪个 agent？」
./omz-dev-system/scripts/resolve_role.sh planner
./omz-dev-system/scripts/resolve_role.sh executor
./omz-dev-system/scripts/resolve_role.sh deep

# 4. 派发法官时必须带上执行侧身份 —— 这会强制非同源
./omz-dev-system/scripts/resolve_role.sh reviewer --against openspec-executor
```

---

## 四角色与三权分立

| 角色 | 职责 | 工具权限 | 不可越权项 |
| :--- | :--- | :--- | :--- |
| **规划大脑 Planner** | 业务解构、架构设计、规范物料生成 | Read / Bash / Write / Edit | **绝不编写生产实现代码** |
| **主力工蜂 Executor** | 按 `tasks.md` 逐项实现并写单测 | Read / Bash / Write / Edit | **不擅自改设计、不放宽边界** |
| **深度工蜂 Deep** | 复杂重构、疑难 Bug 攻坚 | Read / Bash / Write / Edit | **不破坏向后兼容** |
| **独立法官 Reviewer** | 以 Spec 与真实测试退出码验收 | **仅 Read / Bash（严格只读）** | **不与执行侧同源、不自审自查** |

三权分立是硬约束，不是建议：法官被放进只读沙箱，是为了让它**既不能改代码、也不能改题**。

---

## 强制非同源审查：把铁律变成工具

这是本技能与其它「AI 协作规范」最大的区别 —— 它不是一套建议，而是一段**可执行、可测试**的代码。

```bash
# 审查时必须指明执行侧是谁
scripts/resolve_role.sh reviewer --against openspec-executor
```

背后做了四件事，每一件都有对应的回归测试：

1. **族系判定先剥 provider 前缀** ——
   `antigravity-gemini/claude-sonnet-4-6` 若按整串做关键词匹配，会被 provider 名里的
   `gemini` 误判成 Gemini 家族，导致同源 Claude 仍然入选；
2. **只排除同族的具体模型，绝不整块屏蔽 provider** ——
   同一 provider 常同时承载多个族系，整块屏蔽会误杀合法候选，把免费档位白白让给付费档；
3. **排除发生在实探之前** ——
   先探活再改选，会选出「静态链看着可用、实际返回 429」的假健康法官；
4. **身份字段与探活证据强一致** ——
   `agent / tier / provider / model / gateway / desc / pool` 与成功探活的那一条，
   全部指向同一个最终档位。

### 离线可复跑的验证

```bash
node scripts/test_standalone.mjs        # 13 项 · 本地假上游 · 不联网 · 不需要密钥
node scripts/test_identity_backfill.mjs # 11 项 · 身份回填确定性单测
bash scripts/test_resolve_role.sh        # 主套件（汇总上面两组 + 参数拒绝与过滤口径）
```

`test_standalone.mjs` 会启动一个本地假上游：第 0 档返回 429、第 1 档返回 200，
用来断言「逐档实探并顺延」「被排除的档位根本没收到请求」「全部失败时退出码为 1」。
**这套测试不需要任何 API 密钥，因此可以直接放进 CI。**

---

## 静态选模四大铁律

1. **账号池隔离优先（Pool-First）** ——
   「额度是**账号池级**的，不是模型级的」。四个角色的首选必须落在四个互不重叠的额度池；
   共用额度池的特批必须**在铁律条目内显式披露**，并写明载体递补次序。
2. **控耗与能力双优** —— 规划大脑必须强，但不许用极速烧 token 的旗舰档。
3. **能力梯次匹配** —— 主力量大管饱，深度攻坚，法官客观对抗。
4. **非同源对抗审查** —— 法官与执行侧不得同族系（由工具强制，见上）。

完整表述见 [`references/static_sorting_principles.md`](references/static_sorting_principles.md)。

### 证据分级

文档里的每个选型依据都标了级别，不允许混用：

- **`[LOCAL-VERIFIED]`** —— 本机可复算，附文件路径、字段路径与命令；
- **`[EXTERNAL-UNVERIFIED]`** —— 外部公开榜单数值，本机**没有**可复算的测量环境，
  必须人工核对后才可引用。

「链接能打开」**不等于**「表里的分数已核实」。复核入口：`bash scripts/verify_benchmarks.sh`。

---

## 规范驱动开发

Planner 的产出是四份物料，不是一堆代码：

```
proposal.md    Why / What Changes / Capabilities / Impact
design.md      Context / Goals / Non-Goals / Decisions / Risks
specs/<域>/spec.md   Gherkin 形式的 WHEN / THEN 验收场景
tasks.md       按依赖拓扑编号、粒度可独立完成、附验证命令的原子任务清单
```

配套工具链走 `npx` 免安装调用，**技能本身不打包 `node_modules`**：

```bash
npx @fission-ai/openspec new change <change-name>
npx @fission-ai/openspec validate <change-name>
```

---

## 对抗性审问（GRILL-ME）

规范写完先别动手 —— 先被独立审问一轮。

- **审设计，不审用户**：普通工程选型由 Planner 与主理人自行决定，不推给用户；
- **未答项不为零 = 停报**：没有明确答案或写「实现时再说」的模块，不得进入实现；
- **必问十类维度**：真值来源、覆盖对象、漏报、误报、歧义、失败模式、确定性、兼容性、越权、可测试性。

修订时另有一条硬规矩：**被复现命令证伪的断言必须重构其承重链路**，
每条事实性断言都要附可复现命令与输出摘要 —— 不能靠「我记得是这样」。

完整协议见 [`references/revision_and_grillme_protocol.md`](references/revision_and_grillme_protocol.md)。

---

## 仓库结构

```
omz-dev-system/
├── SKILL.md                      # 技能入口：四角色矩阵、闭环流程、铁律速查、派发命令
├── references/                   # 按主题拆分的细则（渐进披露，按需读取）
│   ├── roles_and_triad_cooperation.md
│   ├── app_development_workflow.md
│   ├── revision_and_grillme_protocol.md
│   ├── static_sorting_principles.md
│   ├── links_and_benchmarks.md
│   └── dispatch_guide.md
├── scripts/
│   ├── resolve_role.sh / .mjs    # 统一探活入口（--against / --chain / --print-exclusions）
│   ├── lib/{host,families,probe,identity}.mjs
│   ├── materialize_agents.mjs    # 按静态链物化派生 agent
│   ├── test_*.mjs / test_*.sh    # 离线自动化测试
│   ├── verify_benchmarks.sh      # 基准与选型真值复核
│   └── install.sh                # 安装引导
├── dependencies/                 # 轻量依赖声明（无 node_modules / 无虚拟环境）
├── docs/
│   ├── HOST-INTEGRATION.md       # 如何接入自己的静态链与 provider
│   └── ARCHITECTURE.md           # 内部结构与设计取舍
└── .github/workflows/ci.yml      # CI：跑离线测试，不需要密钥
```

---

## 接入方式

本技能**不绑定任何私有仓库**。两种模式自动选择：

| 模式 | 触发条件 | 行为 |
| :--- | :--- | :--- |
| **host** | 找到 `$OMZ_HOST_ROOT/scripts/resolve_role_model.mjs` | 委托宿主解析器（带额度探针与熔断感知） |
| **standalone** | 没有宿主运行时 | 用自带探活实现，只依赖静态链配置 + provider 端点配置 |

静态链配置的发现顺序：`$OMZ_CONFIG` → `$OMZ_HOST_ROOT/.omz/config.json` → 当前目录 → `~/.omz/config.json`。
provider 端点配置：`$OMZ_PROVIDER_CONFIG`，默认 `~/.zcode/v2/provider_config.json`。

详见 [`docs/HOST-INTEGRATION.md`](docs/HOST-INTEGRATION.md)。

---

## English summary

**omz-dev-system** is a standalone, open-source Agent Skill for multi-agent development workflows.

It defines four roles with strict separation of powers — **Planner** (spec only, never writes production code),
**Executor** (implements atomic tasks), **Deep Worker** (complex refactors), and **Reviewer**
(read-only sandbox, never reviews its own family of models) — plus:

- **Spec-driven development** with four standard artifacts (`proposal` / `design` / `specs` / `tasks`);
- **An adversarial review protocol** (10 mandatory dimensions, zero unanswered items before implementation)
  and an evidence-driven revision loop;
- **Four model-selection iron laws**, led by *account-pool isolation* — quota is a property of the
  **pool**, not of the model;
- **Executable non-homologous review**: `resolve_role.sh reviewer --against <executor>` mechanically
  excludes same-family judge candidates *before* live probing, so the selected judge is both
  non-homologous and genuinely healthy.

The tooling runs in **host mode** (delegating to an existing resolver with quota awareness) or
**standalone mode** (self-contained, needs only a static chain config and provider endpoints).
The full test suite runs **offline with no API keys**, so it works in CI out of the box.

## License

MIT — 见 [LICENSE](LICENSE)。
