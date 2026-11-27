# 宿主接入指南（Host Integration）

本技能严格区分两条边界清晰的运行路径：
- **Path P（公开 CLI `scripts/local_routing.mjs`）**：**永久仅作建议（advisory-only）**，任何返回值恒定满足 `dispatchable: false`、`reviewerAcceptance: "unavailable"`，绝不授出派发权、OS 权限或独立验收结论。
- **Path H（可信宿主控制面 `scripts/lib/host_router.mjs` `createHostRouter(hostPort)`）**：只能在**拥有独立权限控制面隔离的可信宿主编排器进程**内加载，通过进程内闭包 `hostPort` 读取受保护批准副本与全量真实调度记录（`HostSnapshot`）并直接派发。

> **⚠️ 真实宿主控制面接入状态诚实披露**：
> 截至当前版本，真实 ZCode 宿主的 Path H 隔离控制面**尚未接入或提供实机隔离证据**（也不支持 WorkBuddy 原生隔离控制面，且技能脚本不承诺拦截宿主的原生子智能体调用）。
> 当缺少真实控制面隔离（`authority.controlPlaneIsolated !== true` 或 `coverage !== "complete"`）时，Path H 必须闭路拒绝并返回 `HOST_CONTROL_UNAVAILABLE`，系统自动收敛为 **仅 Path P 建议模式**（附带假宿主参考测试以验证 Path H 接口契约，但假宿主测试**不能**证明真实 ZCode 控制面已完成隔离）。

---

## 一、零链起步：Path P 公开 CLI 工作流

无需预置静态链，即可从本地只读发现起步：

### 1. 本地只读发现（ZCode 适配器）
```bash
# 默认只读扫描 <root>/agents/*.md（默认 root = ~/.zcode；显式 --root 完全替换，不叠加 HOME/cwd/环境变量）
node scripts/local_routing.mjs discover --adapter zcode [--root <dir>]

# 仅在显式开启 --allow-metadata-projection 时，才在内存中读取 <root>/v2/provider_config.json（三形态 FZ2a/FZ2b/FZ2c）
# 只投影 providerId 白名单，绝不复制/落盘/输出 access/api/baseUrl/凭据（明确声明 V8 堆 GC 无法保证内存清零，非流式）
node scripts/local_routing.mjs discover --adapter zcode --root <dir> --allow-metadata-projection
```

### 2. 通用脱敏清单补缺（Manifest 适配器）
自动发现只从 `agents/*.md` 提取 `provider/model` 引用；缺失的 `poolRef`、`family`、`capability`、`cost`、`capacity` 或动态未落盘模型，可通过 `generic-manifest` 仅补充差异字段（无需重复抄写已发现的整库）：
```bash
node scripts/local_routing.mjs discover --adapter manifest --input <manifest.json>
```
- `manifest` 来源强制 `adapter: "generic-manifest"`、`assurance: "declared"`；
- 拒绝 `zcode`、`local-metadata`、`host-attested` 及任何高权限运行字段；转成 `Inventory` 后也不会升级来源保障级别。

### 3. 生成、校验与建议解析
```bash
# 生成静态排序方案 Plan（可选 --policy 与显式 --existing-chain）
node scripts/local_routing.mjs generate --inventory <inventory.json> [--policy <policy.json>] [--existing-chain <legacy.json>]

# 校验契约与静态完备性（不合格时 --require-static-eligible 退出 3）
node scripts/local_routing.mjs validate --inventory <inventory.json> --policy <policy.json> --plan <plan.json> [--require-static-eligible]

# 输出当前角色的候选建议（永远 dispatchable: false, reviewerAcceptance: "unavailable"）
node scripts/local_routing.mjs resolve --role <planner|executor|deep|reviewer> --inventory <inventory.json> --policy <policy.json> --plan <plan.json>
```

### 4. 显式受控公网/回环探活（默认零网络）
公开 CLI 默认**零外网连接**、**零写用户配置**。仅当同时传入以下三个参数时，才按 `ProbeConfig` 发送 OpenAI `chat/completions` 最小探活：
```bash
node scripts/local_routing.mjs resolve \
  --role planner \
  --inventory <inventory.json> \
  --policy <policy.json> \
  --plan <plan.json> \
  --probe --allow-network --probe-config <probe-config.json>
```
- `ProbeConfig` 仅允许 HTTPS 或 loopback 测试 HTTP（拒绝 userinfo、query、fragment、redirect）；
- 凭据严格从 `targets[].credentialEnv` 指定的**进程环境变量**读取到 `Authorization` 头，绝不读取 `provider_config.json` 里的凭据，绝不落盘或打印到日志；
- 单次响应上限 64 KiB、`timeoutMs` 1..20000、`maxOutputTokens` 1..128；`429`/超时/`5xx`/无效 `2xx` 沿 `Plan` 顺延，`401`/`403` 整池跳过，耗尽退出 `4`；
- 即使探活 `health: "passed"`，返回值仍恒定 `dispatchable: false`，且**不得**导入 Path H 作为宿主健康证明。

### 5. CLI 退出码与伪造高权参数拦截
| 退出码 | 含义 |
| :---: | :--- |
| `0` | 成功产出 `Inventory` / `Plan` / `Advisory` 或静态校验通过 |
| `2` | `INVALID_ARGUMENT` / `INVALID_SCHEMA` / `UNSUPPORTED_VERSION` / `AMBIGUOUS_IDENTITY` / `BINDING_CONFLICT`（含 `--context`、`--confirm-host-context` 等伪造授权参数，以及旧包装器裸名字模式） |
| `3` | `STATIC_REQUIREMENT_FAILED` / `INDEPENDENT_REVIEW_UNAVAILABLE`（含 `--require-reviewer-check`） |
| `4` | `CHAIN_EXHAUSTED` / `PROBE_BUDGET_EXHAUSTED` |
| `5` | `IO_FAILED` / `UNSUPPORTED_SOURCE_VERSION` / `PATH_OUTSIDE_ROOT` / `DISCOVERY_LIMIT_EXCEEDED` |

---

## 二、可信宿主控制面：Path H 接入契约（供真实宿主或假宿主参考测试）

真实可信宿主若具备工蜂不可读/不可调用的独立隔离控制面，可在宿主受保护进程内导入 `scripts/lib/host_router.mjs`：

```js
import { createHostRouter } from "./scripts/lib/host_router.mjs";

const router = createHostRouter(hostPort);
const outcome = await router.dispatchNext("planner"); // planner | executor | deep | reviewer
```

- `hostPort` 必须是宿主进程原有权限下持有的内存对象/闭包，包含：
  1. `readSnapshot(role) -> HostSnapshot`：从宿主受保护批准副本、原生全量调度记录、实际 OS 注册与沙箱系统实时装配，**严禁接收工蜂上传的 JSON**；
  2. `probe(candidate, limits) -> { health, outcome }`：宿主侧实探；
  3. `spawn(candidate, scope, expectedRevision) -> { invocationId }`：原子重核 `revision`、批准范围、实探健康与真实角色沙箱后执行派发。
- **全实际集合非同源排除（`scripts/lib/reviewer_guard.mjs`）**：
  - `HostSnapshot.executions` 必须纳入**所有实际调用**（含辅助 Agent、自定义 `roleLabel`、Planner、子调用、回退、失败与取消记录）；
  - 任何身份/族系未知、`parentId` 闭包不完整、`coverage !== "complete"`、`quiescent !== true`、`started`/`unknown` 状态或缺失绑定 `artifactHash`/`specApproval` 均直接阻断派发；
  - 派发前必须在宿主侧 `probe` 返回 `passed` 且真实 `sandbox` 符合角色要求（`planner-scoped` / `workspace-scoped` + `allowedPaths` / `read-only`）。
- **无真实隔离时闭路降级**：
  `authority.controlPlaneIsolated !== true` 或 `coverage !== "complete"` 时，`dispatchNext()` 必返回 `{ schemaVersion: 1, status: "blocked", invocationId: null, role, tier: null, reason: "HOST_CONTROL_UNAVAILABLE" }`，`spawn` 调用次数为 `0`。

---

## 三、Agent Frontmatter 与 `declaredAccess` 映射规则

本地发现扫描 `<root>/agents/*.md` 的 YAML frontmatter（单文件上限 1 MiB、frontmatter 上限 64 KiB、总文件上限 10000、`realpath` 严禁越出 root）：

```markdown
---
name: openspec-executor-local
model: local-provider/model-a
tools: [Read, Bash, Write, Edit]
---
```

- `tools` 仅映射为 `declaredAccess` 声明提示：**不等于真实宿主沙箱**。
  - 含 `Write` 或 `Edit` → `write-capable`
  - 否则含 `Bash` → `shell-capable`（**注意：仅有 `Bash` 时仍可执行 shell 写入，绝不判为 `read-declared`**）
  - 仅 `Read`/只读工具 → `read-declared`
  - 缺失/空/未知工具 → `unknown`
- 缺失 `roles` 时按宿主管线命名约定（完整词或 `<prefix>-`）给出 `roleSource: "host-convention"` 候选建议：
  - `omz-planner` / `openspec-planner` → `planner`
  - `omz-reviewer` / `openspec-reviewer` → `reviewer`
  - `omz-executor` / `openspec-executor` → `executor`（`openspec-executor` 另建议 `deep`）
  - `omz-deep` → `deep`
  - `omz-junior` → `executor`, `deep`

---

## 四、破坏性迁移与兼容说明（相对于 v1.0.0）

1. **移除作者专属回落路径**：已彻底删除指向作者宿主机仓库目录的隐式配置回落，以及把 `PROVIDER_TO_GATEWAY` 当作账号池证据的假设（`provider !== pool`）。静态链配置只能由 `$OMZ_CONFIG`、`$OMZ_HOST_ROOT`、当前目录或 `$HOME/.omz` 显式定位。
2. **旧 `resolve_role.{mjs,sh}` 裸名字模式退出 `2`**：不传 `--json`（或 `--print-exclusions`）的旧裸名字调用现已退出 `2`；不再虚构不存在的派生 Agent 名称；统一走 `ROLE_KEYS` / `roleTiers`。
3. **旧 `--existing-chain` 显式导入**：见 [`SAMPLE-OMZ-CONFIG.json`](SAMPLE-OMZ-CONFIG.json)。仅支持显式 `--existing-chain` 与已发现库存取交集，不再自动发现或作为默认起步条件。
4. **`install.sh` 默认 `dry-run`（零 `mkdir`）**：不传 `--apply` 时只打印动作而不创建目录或软链。
5. **`materialize_agents.mjs` 仅输出草案**：不再默认改写 `~/.zcode/agents/`。
6. **`verify_benchmarks.sh` 默认离线**：不再默认发起外网 `curl` 请求，外链可达性检查需显式授权，且永不进入排序或 CI。

---

## 五、离线安装与验证

```bash
# 默认 dry-run（零副作用、零 mkdir）
bash scripts/install.sh

# 显式传入 --apply 才写入软链到 ~/.zcode/skills/
bash scripts/install.sh --apply

# 运行全部离线规范与 E2E 测试（Node 20，无需网络与密钥）
node --test tests/routing-*.test.mjs
node scripts/test_standalone.mjs
node scripts/test_identity_backfill.mjs
bash scripts/test_resolve_role.sh --offline
```
