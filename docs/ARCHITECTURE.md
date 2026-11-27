# 架构说明

本技能分两层：**规范层**（`SKILL.md` + `references/`）与**工具层**（`scripts/`）。
前者完全自包含、可单独阅读；后者是把规范里的关键铁律变成可执行、可测试的代码。

---

## 一、规范层：知识分层与渐进披露

`SKILL.md` 只保留**路由信息**与**高频速查**；细则按主题下沉到 `references/`。
智能体按需加载，不必每次都吃进全量规则。

| 层级 | 内容 | 加载时机 |
| :--- | :--- | :--- |
| `SKILL.md` | 四角色权能矩阵、五阶段闭环图、四大铁律速查、派发命令 | 技能被触发时 |
| `references/*.md` | 细则、协议、模板、证据索引 | 当前任务确实需要时 |

**为什么不做成单文件**：智能体每次触发技能都要读入口。单文件会让无关内容反复占用上下文，
且把「规范」与「教程」混在一起，读者分不清哪条是铁律、哪条是示例。

---

## 二、工具层：四角色协作状态机

```
       [用户需求]
            │
            ▼
   ┌─────────────────┐
   │ 1. 探活派发     │  resolve_role.sh planner
   │    Planner 规划 │  实探 HTTP 200 才算可用
   └────────┬────────┘
            │ proposal / design / specs / tasks
            ▼
   ┌─────────────────┐
   │ 2. GRILL-ME 审问│  十类必问，未答项=停报
   │    与方案修订   │  实测证据闭环，消除伪兜底
   └────────┬────────┘
            │ 审问清零
            ▼
   ┌─────────────────┐
   │ 3. 探活派发     │  resolve_role.sh executor
   │    工蜂编码实现 │  常规→Executor，疑难→Deep
   └────────┬────────┘
            │ Git Diff + 测试退出码
            ▼
   ┌─────────────────┐
   │ 4. 探活派发     │  resolve_role.sh reviewer --against <executor>
   │    法官独立验收 │  强制非同源 + 逐档实探
   └────────┬────────┘
            ├── [通过] ── 合并交付
            └── [打回] ── 工蜂返工（连续 3 次打回熔断 BLOCKED）
```

---

## 三、派发工具的内部结构

```
scripts/
├── resolve_role.sh              # 薄包装，转交给 .mjs
├── resolve_role.mjs             # 主入口：参数解析 → 过滤 → 实探 → 回填 → 输出
├── lib/
│   ├── host.mjs                 # 宿主发现、静态链读取、生效链口径（唯一实现）
│   ├── families.mjs             # 模型族系判定 + provider→网关映射
│   ├── probe.mjs                # 独立探活实现（OpenAI Chat Completions）
│   └── identity.mjs             # 身份回填 + agent 解析
└── materialize_agents.mjs       # 按静态链物化派生 agent
```

### 3.1 三条不可动摇的规则

**R1 · 生效链口径必须唯一。**
`--chain` > `$OMZ_CHAIN` > `config.activeChain`。
过滤名单构建、实探执行、身份回填三者必须用**同一套**链 ——
若包装层自行实现生效链判断，在 `$OMZ_CHAIN` 覆盖时会出现「过滤用 A 链、实探用 B 链」的
分叉，非同源过滤直接失效。所以生效链判定只写在 `lib/host.mjs` 一处。

**R2 · 族系判定必须先剥 provider 前缀。**
`antigravity-gemini/claude-sonnet-4-6` 的 provider 名里含 `gemini`。
按整串做关键词匹配会把它误判成 Gemini 家族 → 同源 Claude 候选没被排除 → 同源自审发生。

**R3 · 排除发生在实探之前，且只排同族具体模型。**
- 先探活再改选，会选出「静态链看着可用、实际返回 429」的假健康法官；
- 按 provider 整块屏蔽会误杀同 provider 的其它族系候选（Antigravity 同时承载 Claude 与 Gemini）。

### 3.2 身份回填为什么必须存在

底层解析器在实探顺延时只更新 `agent / model / tier / probe / probes`，
**不更新** `gateway` 与 `desc`。不补这一步，最终 JSON 会变成这样：

```json
{
  "agent": "omz-reviewer-ds",      // ← 顺延后的档位
  "model": "deepseek-flash",        // ← 顺延后的档位
  "gateway": "cpa",                 // ← 初始档位（错）
  "desc": "备选 1：Codex Plus 池…"  // ← 初始档位（错）
}
```

调用方无法据此派发或审计。因此 `backfillIdentity()` 按最终 `tier` 索引回配置原始定义，
重建 `provider / model / gateway / desc / pool / thoughtLevel`。

**这里还有一个更隐蔽的坑**：配置里 `executor` 的键是 `executor_pool`、`deep` 的键是 `deep_pool`。
用 `models[role]` 取档位会静默返回空数组，回填被跳过 —— 缺陷不报错，只是悄悄生效。
所以档位读取必须走 `ROLE_KEYS` 映射。

---

## 四、测试策略

三层测试，覆盖面从「确定性强」到「依赖线上状态」：

| 层 | 文件 | 覆盖 | 是否联网 | 是否需要密钥 |
| :--- | :--- | :--- | :--- | :--- |
| 离线确定性 | `test_standalone.mjs` | 逐档实探顺延、非同源过滤、身份回填、失败语义、参数拒绝 | 否（本地假上游） | 否 |
| 离线单元 | `test_identity_backfill.mjs` | 角色键映射、跨 provider 顺延后的身份重建 | 否 | 否 |
| 集成 | `test_resolve_role.sh` | 汇总上面两组 + 真实四角色探活 | 部分 | 部分 |

**为什么核心测试要离线**：如果非同源过滤的测试依赖真实额度和真实冷却状态，
它就只能在「恰好某个模型额度耗尽」时才跑到那条路径 —— 覆盖率不可控，CI 里也不稳定。
用本地假上游可以**确定性地**构造「第 0 档 429、第 1 档 200」的场景。

假上游有个坑值得记下来：server 与被测代码**同进程**时，测试必须用异步 spawn。
同步 `execFileSync` 会阻塞事件循环，HTTP 连接根本进不来，表现为「探活超时」——
那是测试写法的问题，不是被测代码的缺陷。

---

## 五、依赖策略

**零打包**：技能目录不含 `node_modules` 或虚拟环境，只有声明文件。

- CLI 工具优先用 `npx` 免安装调用（`npx @fission-ai/openspec ...`）；
- 项目级依赖由执行工蜂在项目根目录按需自装；
- 技能目录体积维持在百 KB 量级。

**零密钥入库**：`provider_config.json` 含 API 密钥，只在运行时从用户目录读取，
本仓库不含、也不接受任何密钥。
