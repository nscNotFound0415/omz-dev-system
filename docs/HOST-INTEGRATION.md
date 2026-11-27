# 宿主接入指南（Host Integration）

本技能**不绑定任何私有仓库**。规范与原则部分完全自包含；工具部分有两种运行模式，会自动选择。

---

## 一、两种运行模式

| 模式 | 触发条件 | 行为 | 适合谁 |
| :--- | :--- | :--- | :--- |
| **host** | 找到 `$OMZ_HOST_ROOT/scripts/resolve_role_model.mjs` | 委托宿主解析器逐档实探（自带额度探针与熔断感知） | 已有完整多模型调度体系的用户 |
| **standalone** | 没有宿主运行时 | 用技能自带的探活实现直接探 | 只想要一套好用的选型/派发规范与工具的用户 |

两种模式**共用**同一套：生效链口径、族系判定、排除逻辑、身份回填。
差异只在「谁来发探活请求」。

---

## 二、静态链配置

### 2.1 位置

按以下顺序自动发现，先命中先用：

1. `$OMZ_CONFIG` —— 直接指向 `config.json` 文件
2. `$OMZ_HOST_ROOT/.omz/config.json`
3. `./.omz/config.json`（当前工作目录）
4. `~/.omz/config.json`
5. `~/agent-new/.omz/config.json`

### 2.2 结构

完整示例见 [`SAMPLE-OMZ-CONFIG.json`](SAMPLE-OMZ-CONFIG.json)。最小骨架：

```jsonc
{
  "schemaVersion": 2,
  "activeChain": "primary",
  "chains": {
    "primary": {
      "label": "默认链",
      "poolException": {
        "roles": ["executor", "deep"],
        "reason": "主账号额度最厚，用户决定两角色共用该池"
      },
      "models": {
        "planner":   { "primary": { "provider": "...", "model": "...", "pool": "..." }, "fallbacks": [] },
        "reviewer":  { "primary": { "provider": "...", "model": "...", "pool": "..." }, "fallbacks": [] },
        "executor_pool": [ { "provider": "...", "model": "...", "pool": "..." } ],
        "deep_pool":     [ { "provider": "...", "model": "...", "pool": "..." } ]
      }
    }
  }
}
```

> **⚠️ 键名陷阱**：`executor` 与 `deep` 在配置里的键是 **`executor_pool` 与 `deep_pool`**，
> 与角色名不一致。读档位必须走角色名→配置键的映射，否则会静默取到空数组
> （这曾经是一个真实的缺陷：身份回填被跳过，最终 JSON 混着两个档位的信息）。

### 2.3 每档必填字段

| 字段 | 作用 |
| :--- | :--- |
| `provider` | provider id，必须能在 provider 端点配置里查到 |
| `model` | 模型标识（可带计费倍率后缀，如 `glm-5.3 ×0.69`） |
| `pool` | 账号池标识，用于四池隔离校验 |
| `thoughtLevel` | 思考档位（宿主运行时用；standalone 模式忽略） |
| `desc` | 该档的说明，回填到输出里供审计 |

---

## 三、provider 端点配置（standalone 模式需要）

standalone 模式要自己发探活请求，需要知道每个 provider 的 `baseUrl` 与 `apiKey`。

### 3.1 位置

- `$OMZ_PROVIDER_CONFIG`
- 默认 `~/.zcode/v2/provider_config.json`

### 3.2 结构

```jsonc
{
  "schemaVersion": 1,
  "config": {
    "providerConfigRules": {
      "providerRules": [
        {
          "providerId": "my-provider",
          "providerName": "My Provider",
          "config": {
            "access": { "type": "api-key", "apiKey": "sk-..." },
            "api":    { "type": "openai-chat-completions", "baseUrl": "https://api.example.com/v1" }
          }
        }
      ]
    }
  }
}
```

也兼容把 `providerConfigRules` 直接写成数组的旧形态。

> **🔒 安全**：该文件含 API 密钥。**永远不要**把它提交进本仓库或任何公开仓库。
> 本技能只在运行时读取，不会复制、不会打印密钥。

### 3.3 探活请求

向 `{baseUrl}/chat/completions` 发一条最小请求：

```json
{ "model": "<model>", "messages": [{"role": "user", "content": "ok"}], "max_tokens": 128, "stream": false }
```

- 对推理族模型额外带 `reasoning_effort: "low"`，把探活压到最快；
  网关不认这个参数时会自动退回不带参数再试一次；
- 探活统一 20 秒超时；
- 对要求会话头的网关（如 OpenCode Go）会补 `x-opencode-session` 与自定义 UA。

---

## 四、agent 定义

解析器返回的是**应 spawn 的 agent 名**。agent 定义放在：

- `~/.zcode/agents/*.md`（用户级）
- `$OMZ_HOST_ROOT/.zcode/agents/*.md`（项目级）

frontmatter 需要 `model:` 字段：

```markdown
---
name: my-reviewer
model: my-provider/claude-sonnet-4-6
tools: [Read, Bash]
---
```

`tools` 决定该 agent 是否可写：**法官必须只读，工蜂必须可写**。
解析器会据此在同名模型的多个 agent 里挑最贴合角色的那个。

### 4.1 物化派生件

静态链的每一档都对应一个可 spawn 的 agent。宿主若没有自动派生，用本脚本生成：

```bash
node scripts/materialize_agents.mjs                 # 按当前生效链物化全部四角色
node scripts/materialize_agents.mjs --chain primary # 指定套链
node scripts/materialize_agents.mjs --dry-run       # 只看不写
node scripts/materialize_agents.mjs --prune          # 清掉不再属于生效链的派生件
```

派生件命名规则：`<role>-<provider-slug>-<model-slug>`，例如
`reviewer-codex-plus-gpt-6-2-sol`。

---

## 五、安装

```bash
bash scripts/install.sh
```

会建立：

- `~/.zcode/skills/omz-dev-system` → 本仓库
- `~/.zcode/skills/omz-planner`、`~/.zcode/skills/omz-team`、`~/.zcode/skills/omz-dev` → 同一份真身（兼容别名）

---

## 六、常见问题

**Q：报「未找到静态链配置」怎么办？**
A：设置 `$OMZ_CONFIG` 指向你的 `config.json`，或 `$OMZ_HOST_ROOT` 指向仓库根。

**Q：standalone 模式探活全部失败？**
A：先跑 `node scripts/resolve_role.sh <role> --json`，看 `probes` 里每档的 `reason`：
`未登记的 provider` 说明 provider 端点配置没读到；`探活失败：HTTP 4xx/5xx` 说明是上游问题。

**Q：法官和执行方被判成同族了？**
A：跑 `node scripts/resolve_role.sh reviewer --against <executor> --print-exclusions`
看排除清单。若执行侧模型名含新族系关键词，需要在 `scripts/lib/families.mjs` 的
`getFamily()` 里补一条判定规则。

**Q：能只装规范文档、不装工具吗？**
A：可以。`SKILL.md` 与 `references/` 就是完整的规范与原则，独立可读；
工具是可选增强。
