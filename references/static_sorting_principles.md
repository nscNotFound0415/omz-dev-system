# 静态排序选择原则与两池降级铁律

本文档定义多角色智能体选型、优先级排序、账号池隔离与 W1/W2 两池降级的全局设计标准与底层铁律。

> 零链起步模式下，排序不再依赖预置手工配置：由 `local_routing.mjs discover` 只读盘点本机库存（配合脱敏 `generic-manifest` 补缺），再由 `scripts/lib/static_ranking.mjs`（`generate`）产出跨 OS 逐字节一致的 `Plan`。

---

## 一、静态选模四大铁律

### 1. 账号池隔离优先原则（Pool-First Rule · `provider !== pool`）
* **“额度是账号池级的，不是模型级的”**：
  * 首选四角色（`planner`, `executor`, `deep`, `reviewer`）在生成 `Plan` 时，**先最大化独立 `poolRef` 数量（`distinctPrimaryPools`）**，再按 **`Planner -> Executor -> Deep -> Reviewer`** 优先级决胜。
  * **同角色全链按 `poolRef` 去重**：每角色每池只保留排名最优的一个模型；未知 `poolRef`（`null`）绝不计为独立账号池。
  * **`provider !== pool`**：已移除把 `PROVIDER_TO_GATEWAY` 映射当作账号池依据的旧逻辑。同一 `provider` 的不同模型可能属于不同池，不同 `provider` 也可能共用同一池。
* **`Pool` 授权语义**：
  * `deny` 优先于 `allow`；
  * 空范围数组（`roles: []` 或 `modelRefs: []`）**不匹配任何角色或模型**；
  * 未匹配任何规则的授权评估为 `unknown`。
* **两池降级标准场景（`W1` / `W2`）**：
  * **`W1`（未授权企业池拒绝）**：个人池 `P` 授权而企业池 `E` 未授权（或仅对单个 `executor × model-x` 窄授权）时，仅 `P` 对通用角色有效（`missingPools: 3`），`E` 的窄授权绝不外溢到其他角色或模型。
  * **`W2`（两池合规共享正向可用）**：当个人池 `P` 承载异族 `Planner` 与 `Reviewer`、企业池 `E` 承载第三族 `Executor` 与 `Deep`，且两池均已授权并在 `Policy.poolExceptions` 中以**精确 `role × modelRef`** 声明例外时，`Plan` 标记：
    `degraded: true`、`poolCompliant: false`、`distinctPrimaryPools: 2`、`missingPools: 2`、`staticEligible: true`（**绝不伪标四池合规**）。
  * **实权边界**：`Policy.poolExceptions` 仅调整静态排序与候选过滤元数据，Path H 运行时仍需可信宿主 `Authority` 独立核准真实授权与共享范围。

---

### 2. 控耗与能力双优原则（Capacity & Cost-Conscious）
* **评分与排序元组**：分值均为整数 `0..5`（`capability` 越高越好，`cost` 越低越好，`capacity` 越高越好）。
  * **Planner / Deep / Reviewer**：`(capability desc, cost asc, capacity desc)`
  * **Executor**：`(capacity desc, cost asc, capability desc)`
* **`Planner` 控耗硬门槛**：`Planner` 候选若 `cost === null`（未知）或 `cost > plannerCostLimit`（默认 `3`），直接判为不符合控耗要求；非 `Planner` 角色的未知 `cost`/`capacity` 排在已知值之后。
* **⚠️ 倍率类断言的证据边界**：具体扣费倍率多数 provider 没有可复算本地字段，属 **`[EXTERNAL-UNVERIFIED]`**，须人工核对后引用；编码进模型 ID 的倍率标识才属本机可见信息。

---

### 3. 能力梯次匹配原则（Role-to-Capability Matching）
* **Executor**：优先高吞吐与低成本（`capacity` 优先）。
* **Deep**：优先能力与推理深度（`capability` 优先）。
* **Reviewer**：优先推理能力与稳定性，且必须与执行侧严格非同源。
* **缺失字段与身份歧义处理**：
  * 自动发现库存缺少 `pool`/`authorization`/`capability`/`family` 时，**保留候选并逐项发出缺失诊断**（`POOL_UNKNOWN`, `AUTH_UNKNOWN`, `CAPABILITY_UNKNOWN`, `FAMILY_UNKNOWN`, `METADATA_MISSING`）且标 `staticEligible: false`，绝不凭模型名称猜测补全；
  * 同角色/模型匹配多 Agent 而无唯一绑定时报错 `AMBIGUOUS_IDENTITY`；矛盾/重复/错误 `modelRef` 绑定报错 `BINDING_CONFLICT`（拒绝“默认选第一个”伪兜底）。

---

### 4. 双层非同源对抗审查原则（Non-Homologous Review）
* **静态生成排除（Module C）**：`generate()` 计算 `Reviewer` 候选时，必须排除 `Planner`、`Executor`、`Deep` 全部可达档位的族系并集；差集为空时标记 `staticEligible: false` 与 `NO_INDEPENDENT_REVIEWER`。
* **运行时全实际集合排除（Module D Path H）**：`reviewer_guard.mjs` 排除 `HostSnapshot.executions` 中**所有实际调用记录（`Actual`）**的族系并集——包括辅助 Agent、自定义 `roleLabel`、Planner、子调用、回退、失败与取消记录；绝不用静态四角色集合替代实际执行集合。
* **族系判定铁律**：必须**先剥离 provider 前缀**再匹配模型名，且**仅排除同族具体模型，绝不整块屏蔽 provider**。

---

## 二、确定性与旧链导入规则

1. **跨 OS 字节确定性**：
   - ID 为大小写敏感的 NFC 字符串，NFC 碰撞直接拒绝；
   - 同分决胜强制使用 **NFC 规范化 + 无符号 UTF-8 字节序**，严禁使用 `localeCompare` 或目录遍历顺序；
   - `Plan` 不含绝对路径、时间戳或探活结果，`canonicalBytes(plan)` 在 Ubuntu 与 Windows 上逐字节一致。
2. **显式导入旧静态链（`--existing-chain`）**：
   - 仅在显式传入 `--existing-chain` 时生效，统一按 `ROLE_KEYS` / `roleTiers`（`planner`, `executor_pool`, `deep_pool`, `reviewer`）规范化，并与已发现库存取交集（保留原档序），**绝不扩展库存或授权**；
   - 运行期间禁止中途重排静态链或后台偷换载体账号。
