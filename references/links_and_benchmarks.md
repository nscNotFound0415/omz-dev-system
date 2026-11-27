# 权威基准评测链接与系统关键物料索引

本文档汇总本技能选型、排序决策所依据的权威公开基准链接，以及系统内部承载冻结契约与调度逻辑的文件索引。

> **⚠️ 证据分级铁律**：本文档把选型依据严格分成两级，**不得混用**：
> - **`[LOCAL-VERIFIED]`**：本机可复算、带文件路径与命令，判决可直接引用；
> - **`[EXTERNAL-UNVERIFIED]`**：外部公开榜单数值，本机**没有**可复算的测量环境，引用前必须人工打开榜单核对。
>
> 复核命令：`bash scripts/verify_benchmarks.sh`（**默认离线**，仅输出 `[LOCAL-VERIFIED]`；外网可达性检查需显式授权且永不进入排序或 CI）。

---

## 一、`[LOCAL-VERIFIED]` 本机可核验的选型与路由真值

### 1. 本地只读发现与静态排序真值（零链起步）
| 核对项 | 命令 / 工件 | 可核验内容 |
| :--- | :--- | :--- |
| 本地只读发现 | `node scripts/local_routing.mjs discover --adapter zcode [--root <dir>]` | 扫描 `<root>/agents/*.md`；显式 `--allow-metadata-projection` 仅白名单投影 `providerId`（不读/不输出凭据） |
| 静态排序方案 | `node scripts/local_routing.mjs generate --inventory <inv.json> [--policy <pol.json>]` | 生成跨 OS 字节一致 `Plan`，含 `distinctPrimaryPools`、`missingPools`、`degraded`、`poolCompliant`、`staticEligible` |
| 静态完备校验 | `node scripts/local_routing.mjs validate --inventory <inv.json> --policy <pol.json> --plan <plan.json> --require-static-eligible` | 校验 Schema、哈希与静态合格性（不合格退出 `3`） |
| Path P 候选建议 | `node scripts/local_routing.mjs resolve --role <role> ...` | 输出永久 `dispatchable: false`、`reviewerAcceptance: "unavailable"` 的只读建议 |
| 离线规范验证 | `node --test tests/routing-*.test.mjs` | 六组标准化 `node:test` 全离线验证（Ubuntu & Windows Node 20） |

### 2. 兼容旧版 `--existing-chain` 映射（`ROLE_KEYS` / `roleTiers`）
仅在显式传入 `--existing-chain` 时按 `ROLE_KEYS` 读取 `chains.<链名>.models.{planner,reviewer,executor_pool,deep_pool}` 并与已发现库存取交集，绝不扩展库存或授权。旧 `~/agent-new` 回落路径与将 `PROVIDER_TO_GATEWAY` 当作账号池证据的逻辑已移除。

---

## 二、`[EXTERNAL-UNVERIFIED]` 外部公开基准（数值待人工核对）

| 评测体系 | 官方链接 | 提供的指标 | 核对要求 |
| :--- | :--- | :--- | :--- |
| **Artificial Analysis (AA)** | [https://artificialanalysis.ai/](https://artificialanalysis.ai/) | 综合推理质量与性价比 Index | 人工打开对应模型页读当前 Index |
| **LMSYS Chatbot Arena** | [https://lmarena.ai/](https://lmarena.ai/) | 盲测人类偏好 Elo | 人工在浏览器榜单页读取当前 Elo |
| **Terminal-Bench (T-Bench)** | [https://www.tbench.ai/](https://www.tbench.ai/) | 真实终端环境任务解决率 | 人工读对应模型结果页 |
| **SWE-bench** | [https://www.swebench.com/](https://www.swebench.com/) <br>[https://github.com/swe-bench/](https://github.com/swe-bench/) | 真实开源软件工程缺陷修复率 | 人工读对应模型结果页 |
| **OpenSpec 规范工具** | [https://github.com/fission-ai/openspec](https://github.com/fission-ai/openspec) | 规范驱动开发工具链版本 | 人工核对或项目按需使用 `npx` |

### 关于「计费倍率」类断言
多数 provider 的本地配置不提供可复算的倍率字段 → 标记为 **`[EXTERNAL-UNVERIFIED]`**；仅当模型标识本身携带编码或 `Manifest` 显式录入 `cost`（`0..5`）时才参与本地静态排序。

---

## 三、本技能的文件索引

### 1. 规范与原则物料（`references/`）
| 文件 | 作用 |
| :--- | :--- |
| `roles_and_triad_cooperation.md` | 四角色职责、`declaredAccess` vs Path H 真实沙箱、三权分立、协作状态机 |
| `app_development_workflow.md` | 轻量依赖哲学 + 规范驱动开发全流程 |
| `revision_and_grillme_protocol.md` | GRILL-ME 十类必问 + 实测证据驱动修订铁律 |
| `static_sorting_principles.md` | 四大铁律、W1/W2 两池降级、NFC/UTF-8 确定性与双层非同源排除 |
| `links_and_benchmarks.md` | 本文件：证据分级与核心物料索引 |
| `dispatch_guide.md` | Path P / Path H 派发流程与四角色标准 Prompt 模板 |

### 2. 可执行工具与模块化库（`scripts/` & `tests/`）
| 文件 | 模块 | 作用 |
| :--- | :---: | :--- |
| `scripts/lib/routing_contract.mjs` | A | 冻结 Schema（`schemaVersion: 1`）、重复键拒绝、`canonicalBytes()` |
| `scripts/lib/discovery.mjs`, `adapters/{zcode,manifest}.mjs` | B | 有界只读 ZCode 扫描（`FZ1`/`FZ2a-c`）与 `generic-manifest` 补缺 |
| `scripts/lib/static_ranking.mjs` | C | 确定性静态排序、W1/W2 两池降级、静态非同源排除 |
| `scripts/lib/reviewer_guard.mjs`, `host_router.mjs` | D | Path H 全 `Actual` 非同源守卫与 `createHostRouter(hostPort)` |
| `scripts/local_routing.mjs` | E | Path P 公开 CLI（`discover` / `generate` / `validate` / `resolve`） |
| `scripts/resolve_role.{sh,mjs}` | E | 兼容包装器（统一 `roleTiers`，旧裸名字模式退出 `2`） |
| `scripts/lib/{host,families,probe,identity}.mjs` | E | 受控三参数 probe 与剥前缀族系判定（无作者回落表） |
| `scripts/materialize_agents.mjs`, `install.sh`, `verify_benchmarks.sh` | E | 仅草案物化、默认 `dry-run` 零 `mkdir` 安装、默认离线基准核验 |
| `tests/routing-{contract,discovery,ranking,host,cli,e2e}.test.mjs` | A–F | 全离线标准化 `node:test` 验证套件 |
| `scripts/test_standalone.mjs`, `test_identity_backfill.mjs`, `test_resolve_role.sh` | E | 离线回归测试套件（shell 支持 `--offline`） |

### 3. 宿主隔离状态说明
- 公开 CLI（Path P）可单独离线或按显式 `--probe` 参数运行；
- Path H（`host_router.mjs`）需要真实宿主提供工蜂不可读/不可调用的独立控制面隔离；**当前真实 ZCode 宿主尚未接入该隔离能力**，缺少隔离时返回 `HOST_CONTROL_UNAVAILABLE`，仅交付 Path P 与假宿主参考测试。详见 [../docs/HOST-INTEGRATION.md](../docs/HOST-INTEGRATION.md)。
