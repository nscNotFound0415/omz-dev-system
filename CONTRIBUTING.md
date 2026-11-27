# 贡献指南

感谢参与。这个技能的价值在于**规则可执行、行为可验证**，所以贡献也有同样的标准。

---

## 开发与验证

```bash
# 主测试套件（含离线确定性测试 + 真实探活）
bash scripts/test_resolve_role.sh

# 只跑离线测试（不联网、不需要密钥，CI 跑的就是这两个）
node scripts/test_standalone.mjs
node scripts/test_identity_backfill.mjs
```

**提交前必须**至少跑通 `node scripts/test_standalone.mjs` 与
`node scripts/test_identity_backfill.mjs` —— 它们完全离线，几秒出结果。

---

## 硬性约束

这几条不是风格偏好，是这套技能赖以成立的地基：

1. **不提交任何密钥**。`provider_config.json` 含 API 密钥，只能在运行时从用户目录读取。
   CI 与测试一律用本地假上游。
2. **不打包 `node_modules` 或虚拟环境**。依赖以声明文件形式给出，CLI 优先 `npx` 免安装调用。
3. **不引入新的运行时依赖**。核心工具只用 Node 标准库（`node:fs` / `node:path` / `node:http` / `fetch`）。
4. **不写死任何人的绝对路径**。路径一律经 `lib/host.mjs` 解析，或用 `$OMZ_*` 环境变量。
5. **族系判定必须先剥 provider 前缀**。这是安全相关的判定，不是风格问题。
6. **排除只排同族具体模型**，不得整块屏蔽 provider。
7. **排除必须发生在实探之前**。

---

## 改动流程

1. **先写失败测试**。核心行为（族系判定、排除口径、身份回填、失败语义）都必须有对应的离线测试。
2. **跑通离线测试**再跑集成测试。
3. **同步文档**：改了行为就改 `references/` 与 `SKILL.md`；
   改了选型依据就改 `references/links_and_benchmarks.md` 的证据级别标注。
4. **更新 CHANGELOG.md**。
5. 提交信息用 Conventional Commits（`feat:` / `fix:` / `docs:` / `test:` / `refactor:` / `chore:`）。

---

## 新增模型族系

族系判定集中在 `scripts/lib/families.mjs` 的 `getFamily()`。加一条规则时：

- 规则顺序**敏感**：`claude` 必须排在 `gemini` 之前，因为 provider 名里常含别的族系关键词；
- 必须补一条测试，构造「provider 名含 A 族系、模型名是 B 族系」的身份，
  断言被判为 B；
- 若新族系需要不同的 provider→网关映射，同步更新 `PROVIDER_TO_GATEWAY`。

---

## 报告缺陷

请附上：

- 复现命令与实际输出；
- 你期望的输出；
- 涉及的角色（planner / executor / deep / reviewer）与生效套链名；
- 若与额度/冷却相关，请附宿主额度探针的输出。

涉及安全契约（族系判定、排除口径、身份一致性）的缺陷请标 `security`。

---

## 许可

贡献即表示同意你的作品按 [MIT 协议](LICENSE) 发布。
