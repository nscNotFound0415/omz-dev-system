# 贡献指南

感谢参与。这个技能的价值在于**规则可执行、行为可验证**，所以贡献也有同样的标准。

---

## 开发与验证

```bash
# 运行全部六组路由规范与跨进程 E2E 测试（Node 20 内置 node:test，全离线）
node --test tests/routing-contract.test.mjs tests/routing-discovery.test.mjs tests/routing-ranking.test.mjs tests/routing-host.test.mjs tests/routing-cli.test.mjs tests/routing-e2e.test.mjs

# 离线回归与旧包装器测试（Ubuntu）
node scripts/test_standalone.mjs
node scripts/test_identity_backfill.mjs
bash scripts/test_resolve_role.sh --offline
```

**提交前必须**跑通上述全部离线测试（Node 20，零外网访问、零 `skip`/`todo`/`cancel`）。

---

## 硬性约束

这几条不是风格偏好，是这套技能赖以成立的地基：

1. **不提交且不读取真实凭据**。`provider_config.json` 默认**不打开**；仅在显式传入 `--allow-metadata-projection` 时在内存中做白名单投影（只提取 `providerId`，绝不读取、复制、落盘或输出 `access`/`api`/`baseUrl`/密钥字段，同时明确声明 GC 无法保证内存清零）。公开探活 `--probe --allow-network --probe-config <json>` 仅从 `ProbeConfig.targets[].credentialEnv` 指定的进程环境变量读取 `Authorization` 头，绝不读取 `provider_config.json` 凭据。CI 与测试一律使用合成 fixture 与本地 loopback 假上游。
2. **严格区分 Path P 与 Path H**。公开 CLI（`scripts/local_routing.mjs`）永远只输出 advisory（`dispatchable: false`, `reviewerAcceptance: "unavailable"`），不得接收 `--context`、`--confirm-host-context` 或任何伪造授权参数；可信派发与独立法官验收门禁（Path H `scripts/lib/host_router.mjs`）只能在拥有真实隔离控制面的宿主进程内通过 `hostPort` 闭包运行，缺少真实隔离时必须返回 `HOST_CONTROL_UNAVAILABLE`。
3. **不打包 `node_modules` 或虚拟环境**。依赖以声明文件形式给出，CLI 优先 `npx` 免安装调用。
4. **不引入新的运行时依赖**。核心工具只用 Node 20 标准库（`node:fs` / `node:path` / `node:http` / `node:crypto` / `node:test` / `fetch`）。
5. **不写死任何人的绝对路径，不保留作者回落路径**。已移除 `~/agent-new` 回落与作者网关表伪池依据；`discover --root` 显式路径必须完全替换默认根（不叠加 `HOME`/`cwd`/环境路径），并强制 `realpath` 防越界。
6. **族系判定与全实际集合排除**。静态生成排除 `Planner`/`Executor`/`Deep` 可达档族系并集；Path H 运行时排除**全部** `Actual` 记录（含非四角色、辅助、失败/取消调用）的族系并集。排除只排同族具体模型，不得整块屏蔽 provider，且必须在探活之前生效。
7. **声明工具不等于沙箱权限**。`tools` 仅映射 `declaredAccess`（`Bash` 为 `shell-capable`，绝不判为 `read-declared`），不能替代宿主真实 `sandbox` 与 `effectivePermissions`。

---

## 改动流程

1. **先写失败测试**。核心行为（冻结契约、本地发现边界、静态排序与两池降级、Path P/H 边界、跨进程防伪造）都必须有对应的 `node:test` 离线测试。
2. **跑通全部离线测试**（包括 `tests/routing-*.test.mjs`、`test_standalone.mjs`、`test_identity_backfill.mjs`、`test_resolve_role.sh --offline`）。
3. **同步文档**：改了行为就改 `README.md`、`SKILL.md`、`docs/` 与 `references/`；
   改了选型依据就改 `references/links_and_benchmarks.md` 的证据级别标注；破坏性变更与 Path H 真实接入状态必须诚实披露。
4. **更新 CHANGELOG.md**。
5. 提交信息用 Conventional Commits（`feat:` / `fix:` / `docs:` / `test:` / `refactor:` / `chore:`）。

---

## 新增模型族系

族系判定集中在 `scripts/lib/families.mjs` 的 `getFamily()`（并需与 `routing_contract.mjs` / `static_ranking.mjs` / `reviewer_guard.mjs` 口径一致）。加一条规则时：

- 规则顺序**敏感**：必须先剥离 provider 前缀（如 `antigravity-gemini/claude-sonnet-4-6` 应判定为 `claude` 而非 `gemini`）；
- 必须补一条测试，构造「provider 名含 A 族系、模型名是 B 族系」的身份，断言被判为 B；
- 不得把网关/provider 映射表当作账号池隔离证据（`provider !== pool`）。

---

## 报告缺陷

请附上：

- 复现命令与实际输出（注意脱敏，禁止粘贴密钥或完整 `provider_config.json`）；
- 你期望的输出与退出码；
- 涉及的模块（A–F）、角色（planner / executor / deep / reviewer）与生效输入文档（不含敏感信息）。

涉及安全契约（Path P/H 隔离边界、凭据投影边界、族系判定、排除口径、身份一致性）的缺陷请标 `security`。

---

## 许可

贡献即表示同意你的作品按 [MIT 协议](LICENSE) 发布。
