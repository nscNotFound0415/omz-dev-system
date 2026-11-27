# 权威基准评测链接与系统关键物料索引

本文档汇总本技能选型、排序决策所依据的权威公开基准链接，以及系统内部承载核心真值与调度逻辑的文件索引。

> **⚠️ 证据分级铁律**：本文档把选型依据严格分成两级，**不得混用**：
> - **[LOCAL-VERIFIED]**：本机可复算、带文件路径与命令，判决可直接引用；
> - **[EXTERNAL-UNVERIFIED]**：外部公开榜单数值，本机**没有**可复算的测量环境。引用前必须人工打开榜单核对，未核对不得作为已核实依据。
>
> 复核命令：`bash scripts/verify_benchmarks.sh`

---

## 一、[LOCAL-VERIFIED] 本机可核验的选型真值

### 1. 生效套链与四角色首选（来源：静态链配置文件 `.omz/config.json`）

| 角色 | 配置键 | 首选档位 | 账号池字段 |
| :--- | :--- | :--- | :--- |
| **Planner** | `models.planner.primary` | 由配置决定 | `pool` |
| **Executor** | `models.executor_pool[0]` | 由配置决定 | `pool` |
| **Deep** | `models.deep_pool[0]` | 由配置决定 | `pool` |
| **Reviewer** | `models.reviewer.primary` | 由配置决定 | `pool` |

**字段路径**：`chains.<链名>.models.{planner,reviewer,executor_pool,deep_pool}`
**四池互异判定**：取四个角色的 `pool` 字段做 `SET` 比较，集合大小为 4 即互异；共用额度桶的特批必须以 `poolException` 字段显式登记理由。

**核验命令**：
```bash
bash scripts/verify_benchmarks.sh
```

### 2. 实时可用性与额度

| 核对项 | 命令 | 可核验内容 |
| :--- | :--- | :--- |
| 角色可用性 | `scripts/resolve_role.sh <role>` | 实发最小请求（HTTP 200）才判定该档位可用，返回值即应 spawn 的 agent 名 |
| 同源排除口径 | `scripts/resolve_role.sh reviewer --against <executor> --print-exclusions` | 离线打印本次会排除的模型前缀与候选清单，**不发网络请求** |
| 网关额度 | 宿主运行时提供的额度探针 | 各网关 5 小时 / 周 / 月度剩余百分比与模型级恢复时刻 |
| 套链生效 | `scripts/resolve_role.sh <role> --json` | 输出中的 `chainName` / `chainSource` 标明当前用的是哪套链、来源是配置还是环境变量覆盖 |

### 3. 账号余额是波动值

静态链配置的 `desc` 里写的余额百分比是**设计时的历史快照**，会过期。
引用任何具体余额数字前，必须先跑宿主的额度探针取当前值；
「某账号优先」这类**排序决策**不因瞬时余额波动而自动重排。

---

## 二、[EXTERNAL-UNVERIFIED] 外部公开基准（仅链接可达性已验证，数值待人工核对）

| 评测体系 | 官方链接 | 提供的指标 | 核对要求 |
| :--- | :--- | :--- | :--- |
| **Artificial Analysis (AA)** | [https://artificialanalysis.ai/](https://artificialanalysis.ai/) | 综合推理质量与性价比 Index | 人工打开对应模型页读当前 Index |
| **LMSYS Chatbot Arena** | [https://lmarena.ai/](https://lmarena.ai/) | 盲测人类偏好 Elo | 人工在浏览器榜单页读取当前 Elo |
| **Terminal-Bench (T-Bench)** | [https://www.tbench.ai/](https://www.tbench.ai/) | 真实终端环境任务解决率 | 人工读对应模型结果页 |
| **SWE-bench** | [https://www.swebench.com/](https://www.swebench.com/) <br>[https://github.com/swe-bench/](https://github.com/swe-bench/) | 真实开源软件工程缺陷修复率 | 人工读对应模型结果页 |
| **OpenSpec 规范工具** | [https://github.com/fission-ai/openspec](https://github.com/fission-ai/openspec) | 规范驱动开发工具链版本 | `npm show @fission-ai/openspec version` 可复核 |

### 关于「计费倍率」类断言

诸如「某模型消耗是另一模型的 N 倍」的具体倍率，多数 provider 的本地配置**不提供**可复算的倍率字段 → 标记为 **[EXTERNAL-UNVERIFIED]**，需在订阅平台计费页面人工核对后再写入正式选型结论。
部分 provider 把倍率直接编码进模型标识（如 `glm-5.3 ×0.69`），这类属于**模型标识本身**，属本机可核验。

---

## 三、本技能的文件索引

### 1. 规范与原则物料（`references/`）
| 文件 | 作用 |
| :--- | :--- |
| `roles_and_triad_cooperation.md` | 四角色职责、工具权限矩阵、三权分立、协作状态机 |
| `app_development_workflow.md` | 轻量依赖哲学 + 规范驱动开发全流程 |
| `revision_and_grillme_protocol.md` | GRILL-ME 十类必问 + 实测证据驱动修订七条铁律 |
| `static_sorting_principles.md` | 静态选模四大铁律与账号池例外披露 |
| `links_and_benchmarks.md` | 本文件：证据分级与链接索引 |
| `dispatch_guide.md` | 四角色标准 Prompt 模板与派发契约 |

### 2. 可执行工具（`scripts/`）
| 文件 | 作用 |
| :--- | :--- |
| `resolve_role.sh` / `resolve_role.mjs` | 全角色统一探活入口：`--against` 强制非同源、`--chain` 预览套链、`--print-exclusions` 离线查看过滤口径 |
| `lib/host.mjs` | 宿主发现与静态链读取（生效链口径的唯一实现） |
| `lib/families.mjs` | 模型家族判定（先剥 provider 前缀）与 provider→网关映射 |
| `lib/probe.mjs` | 独立探活实现（不依赖宿主解析器） |
| `lib/identity.mjs` | 身份回填与 agent 解析 |
| `materialize_agents.mjs` | 按静态链物化派生 agent 文件 |
| `test_resolve_role.sh` | 主测试套件 |
| `test_standalone.mjs` | 独立模式离线确定性测试（本地假上游，无需密钥） |
| `test_identity_backfill.mjs` | 身份回填确定性离线单元测试 |
| `verify_benchmarks.sh` | 基准与选型真值复核脚本 |
| `install.sh` | 安装引导：建立 `~/.zcode/skills/` 软链与别名 |

### 3. 宿主集成（可选）
宿主若提供以下能力，本技能会**自动优先使用**（否则回落到自带实现）：
- 静态链配置 `.omz/config.json`（通过 `$OMZ_CONFIG` / `$OMZ_HOST_ROOT` / 自动发现定位）
- 带额度探针与熔断感知的角色解析器 `$OMZ_HOST_ROOT/scripts/resolve_role_model.mjs`
- provider 端点与密钥 `$OMZ_PROVIDER_CONFIG`（默认 `~/.zcode/v2/provider_config.json`）

详见 [../docs/HOST-INTEGRATION.md](../docs/HOST-INTEGRATION.md)。
