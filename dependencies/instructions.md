# 依赖轻量声明与按需安装规范（On-Demand Dependency Guide）

## 核心设计哲学
**“轻量声明，按需自装，杜绝臃肿打包”**：
- 技能本身**不预打包**体积庞大的 `node_modules/` 或 Python `.venv/` 二进制包；
- 技能仅提供标准的依赖元数据声明文件（`package.json` 与 `requirements.txt`）；
- 派发的各角色智能体（Planner / Executor / Reviewer）在执行具体命令时，通过轻量指令**自安装**或**直接免安装运行（npx）**。

---

## 本技能的运行时依赖

**核心工具只用 Node 标准库**（`node:fs` / `node:path` / `node:http` / `node:crypto` / `node:test` / `fetch`），无第三方运行时依赖，且**绝不自动安装**任何包。
Node 版本要求：≥ 20（使用内置 `node --test` 运行全部路由合约与 E2E 测试）。

离线回归快捷命令（在 `dependencies/` 目录下执行）：
```bash
npm run test:offline
```
或在仓库根目录直接运行：
```bash
node --test tests/routing-*.test.mjs
node scripts/test_standalone.mjs
node scripts/test_identity_backfill.mjs
```

下面的依赖是给**使用本技能的项目**准备的，不是本技能自身的依赖。

---

## 常用工具按需调用指引

### 1. OpenSpec 规范驱动工具链
执行规范脚手架生成或校验时，优先采用 `npx` 免预安装调用：
```bash
# 1. 直接免安装运行脚手架生成变更
npx @fission-ai/openspec new change <kebab-case-change-name>

# 2. 直接免安装运行规范合规校验
npx @fission-ai/openspec validate <kebab-case-change-name>
```

若在具体项目仓库内长期使用，可在项目根目录下作为 devDependencies 安装：
```bash
npm install -D @fission-ai/openspec
# 后续直接使用 npx openspec validate ...
```

### 2. 测试与验证依赖（Python / Pytest）
在执行工蜂（Executor）或深度工蜂（Deep）编写并运行单测时：
```bash
# 若环境缺少 pytest，按需执行最小安装
pip install pytest pytest-subtests
```
