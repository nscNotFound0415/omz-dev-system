# 架构说明

本技能分两层：**规范层**（`SKILL.md` + `references/`）与**工具层**（`scripts/` + `tests/`）。
工具层采用严格的两路径架构与模块化分层（Module A–F），将「公开只读建议（Path P）」与「可信宿主隔离派发（Path H）」在代码与契约层面彻底分离。

---

## 一、规范层：知识分层与渐进披露

`SKILL.md` 只保留**核心闭环**、**四角色权能速查**与**CLI 入口**；细则按主题下沉到 `references/`，按需加载。

| 层级 | 内容 | 加载时机 |
| :--- | :--- | :--- |
| `SKILL.md` | 四角色权能矩阵、两路径边界、四大铁律速查、CLI 命令 | 技能被触发时 |
| `references/*.md` | 职责细则、开发流、GRILL-ME 协议、静态排序铁律、证据索引、派发模板 | 当前任务确实需要时 |

---

## 二、核心架构边界：Path P 与 Path H 分离

```text
  [本地 ~/.zcode / --root] ──(只读有界扫描)──▶ Module B (discovery / adapters)
                                                       │ Inventory
                                                       ▼
  [Policy / Manifest 补缺] ─────────────────▶ Module C (static_ranking)
                                                       │ Plan (NFC + UTF-8 字节确定)
                         ┌─────────────────────────────┴─────────────────────────────┐
                         ▼                                                           ▼
      Path P：公开 CLI (Module E: local_routing.mjs)              Path H：可信宿主控制面 (Module D: host_router.mjs)
      - 永远 advisory-only                                         - 仅在受保护宿主进程内通过 hostPort 闭包运行
      - dispatchable = false                                       - 读取宿主受保护批准副本与全量 Actual 调度记录
      - reviewerAcceptance = "unavailable"                         - 缺少隔离时返回 HOST_CONTROL_UNAVAILABLE
      - 伪造 --context / 高权参数直接退出 2                        - 门禁全通 + 宿主实探 passed 后才原子 spawn
```

### 真实宿主隔离状态披露
- 截至当前版本，真实 ZCode（以及 WorkBuddy）宿主尚未接入或提供工蜂不可读/不可调用的独立控制面隔离证据；
- 因此当前交付的真实可独立验收能力仅限 **Path P（公开建议 CLI）** 与 **假宿主参考验收套件（验证 Path H 接口契约，不代表真实 ZCode 控制面已完成隔离）**。

---

## 三、模块化代码结构（Module A–F）

```text
scripts/
├── local_routing.mjs                  # Module E: Path P 公开 CLI（discover / generate / validate / resolve）
├── resolve_role.sh / .mjs             # Module E: 兼容包装器（统一 roleTiers，裸名字模式退出 2）
├── materialize_agents.mjs             # Module E: 仅输出草案（零默认落盘）
├── install.sh                         # Module E: 默认 dry-run（零 mkdir），--apply 才写入
├── verify_benchmarks.sh               # Module E: 默认离线，外网检查需显式授权
└── lib/
    ├── routing_contract.mjs           # Module A: 冻结契约 schemaVersion=1、重复键拒绝、NFC/UTF-8 规范序列化
    ├── discovery.mjs                  # Module B: 有界只读发现协调器与模型去重
    ├── adapters/
    │   ├── zcode.mjs                  # Module B: ZCode agents/*.md 与 opt-in 三形态 provider_config.json 投影
    │   └── manifest.mjs               # Module B: generic-manifest / declared 补缺适配器
    ├── static_ranking.mjs             # Module C: 确定性静态排序、W1/W2 两池降级、静态非同源排除
    ├── reviewer_guard.mjs             # Module D: 全 Actual 集合非同源排除、完备性/静止态/沙箱守卫
    ├── host_router.mjs                # Module D: createHostRouter(hostPort) 受控派发状态机
    ├── probe.mjs                      # Module E: 显式 --probe --allow-network 受控探活
    └── {host,families,identity}.mjs   # Module E: 共享 ROLE_KEYS/roleTiers、剥前缀族系判定、身份解析
```

---

## 四、关键设计原则与边界防护

### R1 · 冻结契约与规范字节确定性（Module A）
- `routing_contract.mjs` 对全部 13 类文档强制 `schemaVersion: 1`、严格字段白名单、小写 SHA-256 哈希、NFC 非空 ID 与重复 JSON 键拒绝。
- `canonicalBytes` 输出 UTF-8/LF、NFC 规范化、整数分数 `0..5`、UTF-8 字节序键排序（严禁 `localeCompare` 或目录遍历序），保证跨 Linux/Windows `Plan` 逐字节一致，且 `Plan` 不含路径、时钟或探活结果。

### R2 · 有界只读投影与凭据隔离（Module B）
- ZCode 默认根 `os.homedir()/.zcode`，显式 `--root` 完全替换（绝不叠加 `HOME`/`cwd`/环境变量路径），限制单文件 `≤ 1 MiB`、frontmatter `≤ 64 KiB`、总文件 `≤ 10000`，并以 `realpath` 拦截 symlink/Windows 重解析点越界（退出 `5` / `PATH_OUTSIDE_ROOT`）。
- `<root>/v2/provider_config.json` 默认**不读取**；仅在显式 `--allow-metadata-projection` 时内存解析并立即白名单投影 `providerId`（兼容 `FZ2a`/`FZ2b`/`FZ2c` 三形态），绝不复制/日志输出凭据或原始异常（明确披露 GC 不保证清零，非流式）。
- `declaredAccess` 仅反映 `tools` 声明（`Write`/`Edit` → `write-capable`；仅 `Bash` → `shell-capable`，绝不误判为只读；仅 `Read` → `read-declared`），绝不作为真实宿主沙箱证明。

### R3 · 四池优先、两池降级与静态非同源（Module C）
- 排序元组：Planner/Deep/Reviewer `(capability desc, cost asc, capacity desc)`；Executor `(capacity desc, cost asc, capability desc)`；Planner 成本未知或超 `plannerCostLimit`（默认 `3`）判不合格；同分按 NFC + 无符号 UTF-8 字节序决胜。
- `Pool` 授权遵循 `deny` 优先、空范围不匹配任何对象、未匹配为 `unknown`；`provider !== pool`；支持 W1（未授权企业池拒绝，`missingPools: 3`）与 W2（两池合规共享，需精确 `role × modelRef` `poolExceptions`，标 `degraded: true, poolCompliant: false, staticEligible: true`）。
- 静态生成时 Reviewer 排除 `Planner`/`Executor`/`Deep` 可达档族系并集；空差集标记 `staticEligible: false`（`NO_INDEPENDENT_REVIEWER`）。

### R4 · 全实际集合守卫与冻结链（Module D）
- `reviewer_guard.mjs` 检查 `HostSnapshot.executions` 的**全部** `Actual` 记录（含辅助 Agent、自定义 `roleLabel`、失败、取消、子调用），出现未知身份/族系、断链 `parentId`、`coverage !== "complete"`、`quiescent !== true` 或 `started`/`unknown` 状态立即阻断派发。
- `host_router.mjs` 强制角色专属前提：Planner 初始允许空执行与空 `specApproval`；Executor/Deep 需当前任务宿主批准的 `specApproval` 与 `workspace-scoped` 写权限；Reviewer 需绑定 `artifactHash`、`specApproval` 与真实 `read-only` 沙箱。每轮运行冻结 `frozenHashes` 与 `chainId`，`revision` 变更或配置哈希不匹配立即阻断不派发，Reviewer 末档耗尽返回 `CHAIN_EXHAUSTED`（绝不找链外法官）。

---

## 五、六层离线测试与两平台 CI

| 测试套件 | 模块 | 覆盖内容 | 网络/密钥 |
| :--- | :---: | :--- | :---: |
| `tests/routing-contract.test.mjs` | A | 13 类 Schema 校验、重复键/伪造源拒绝、golden 字节摘要 | 否 |
| `tests/routing-discovery.test.mjs` | B | `FZ1`/`FZ2a-c`、全部边界 fixture、`tools` 映射、凭据哨兵审计 | 否 |
| `tests/routing-ranking.test.mjs` | C | 四池排序、W1/W2、绑定冲突/歧义、NFC/UTF-8 跨 OS 确定性、C6 | 否 |
| `tests/routing-host.test.mjs` | D | 假宿主 D1–D6：工蜂伪造隔离、全 `Actual` 守卫、沙箱、冻结链 | 否（假探针） |
| `tests/routing-cli.test.mjs` | E | `local_routing.mjs` E1–E3、loopback 实探、秘密脱敏、旧包装器兼容 | 否（loopback） |
| `tests/routing-e2e.test.mjs` | F | F1–F3 跨进程发现→假宿主派发、跨进程伪造攻击、W1/W2、零副作用 | 否（loopback） |
| `scripts/test_standalone.mjs` / `test_identity_backfill.mjs` / `test_resolve_role.sh --offline` | E | 旧接口离线确定性回归 | 否 |

CI（`.github/workflows/ci.yml`）在 **Ubuntu 与 Windows（Node 20）** 上强制离线运行全部 JS 测试，并在 Ubuntu 运行 `bash scripts/test_resolve_role.sh --offline` 与仓库自检。
