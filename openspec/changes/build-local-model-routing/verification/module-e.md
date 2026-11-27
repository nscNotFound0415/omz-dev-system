# Module E 独立对抗审查记录（Advisory Public CLI, Controlled Probe & Legacy Tooling Refactor）

## 0. 执行模型与身份披露（诚实记录）

- **本次法官模型**：`deepseek/deepseek-flash`（`omz-reviewer-ds`，DeepSeek 官方直连，静态链末位保底档）
- **实现者身份**：仓库元数据仅有 commit author `nscNotFound0415`，**无法从 git 元数据证明实现者所用模型**；派发记录指向 MiniMax 执行通道，但该次派发最终返回配额错误。因此**不能自证与实现者非同源**。
- **本轮裁决依据**：不以族系背书，只以可被任意第三方复现的命令、退出码与毫秒级实测为准。
- **只读纪律**：法官无 `Write`/`Edit`；全部独立脚本与日志位于 `/tmp/omz-qa/module-e-r2/`；仓库零写入。

## 1. 审查对象与基线

| 项 | 值 |
|---|---|
| Module | E — Advisory Public CLI, Controlled Probe & Legacy Tooling Refactor |
| 被审实现 | `scripts/local_routing.mjs`（`75b64899…`）、`scripts/lib/probe.mjs`（`49a87d14…`）、`resolve_role.{mjs,sh}`、`lib/{host,families,identity}.mjs`、`materialize_agents.mjs`、`install.sh`、`verify_benchmarks.sh`、`test_{standalone,identity_backfill}.mjs`、`test_resolve_role.sh` |
| 被审测试 | `tests/routing-cli.test.mjs`（`7da99e6c…`） |
| 规范真值 | `specs/local-model-routing/spec.md`（E1/E2/E3）、`construction-plan.md` §5/§7/§8 |
| 被审代码基线 commit / treeHash | `3b4b2ed88279d6053e52778c6b2aeab4f4a3695b` / `26390e929ceebfc32079102c01900f1860a91adc` |
| 平台 / Node | Linux 7.0.0-30-generic x86_64（2 vCPU）/ Node v24.14.0 |

## 2. 第一轮 REJECT 与阻断项

第一轮判定 REJECT，唯一阻断项：`tests/routing-cli.test.mjs:807` 的 E2 超时断言
`assert.equal(server.requests.length, 1)` 依赖「服务端是否在 40ms 内读完请求体」，
在进程启动抖动（实测 130–190ms）下约 60% 概率失败（15 次执行 9 次退出 1）。
**产品行为本身正确**（exit 4、`PROBE_BUDGET_EXHAUSTED`、`attempts=[{outcome:"timeout"}]`），属测试过度断言。

## 3. 整改内容

- 服务端新增 `requestStarts`，在 `http.createServer` 回调首行（HTTP 请求头到达时）自增，
  与「请求体是否读完 / 客户端是否提前中止」彻底解耦；通过 `getRequestStarts()` 暴露。
- 超时子场景 `timeoutMs` 40ms → **800ms**，服务端响应延迟 300ms → **2000ms**。
- 断言改为 `server.getRequestStarts() - startsBefore === 1`。

## 4. 复审实证

### 4.1 门禁稳定性（核心）

| 命令 | 轮次 | 结果 |
|---|---|---|
| `node --test tests/routing-cli.test.mjs` | 12 | **12/12 退出 0**，每轮 `tests 3 / pass 3 / fail 0` |
| 六套联合终审命令 | 8 | **8/8 退出 0**，每轮 `tests 60 / pass 60 / fail 0` |

### 4.2 修复性质（非「调大一点碰运气」）

- `requestStarts` 在 headers 到达即计数；旧 `server.requests` 只在 body `end` 后 push，故旧断言必然受中止时序影响。
- 真实 CLI 从 spawn 到请求头到达服务端：min 85ms / avg 99ms / max 136ms，相对 800ms 预算余量约 **5.9 倍**。
- 客户端 800ms 中止 vs 服务端 2000ms 应答，相差约 1200ms，不可能误判为 success。

### 4.3 其余门禁

| 命令 | 结果 |
|---|---|
| `node scripts/test_standalone.mjs` | 17 passed / 0 failed |
| `node scripts/test_identity_backfill.mjs` | 11 passed / 0 failed |
| `bash scripts/test_resolve_role.sh --offline` | 19 passed / 0 failed |

### 4.4 E1/E2/E3 关键安全命题抽查（独立夹具，26/26 通过）

- `--out` 不跟随 symlink（悬空/有效 symlink 与已存在普通文件均 exit 5，目标内容未被改写）；
- 伪造高权参数 `--context` / `--confirm-host-context` / `--dispatch` / `--approve-reviewer` / `--authority` 全部 exit 2；
- `--require-reviewer-check` exit 3 且 `reviewerAcceptance:"unavailable"`、`dispatchable:false`；
- 401/403 整池跳过（同池 tier1 零请求）；
- 探活 `passed` 时仍 `dispatchable:false`；
- 默认零外连（代理陷阱命中 0）、零写 `$HOME`。

## 5. Advisory Note（非阻断）

1. 800ms 余量未经 Windows / Node 20 实测；若首次 Windows CI 出现抖动，可提升至 1200–1500ms（服务端 2000ms 仍有解耦空间）。
2. 本轮与第一轮法官同族（DeepSeek），属同族复审；若治理要求复审跨族系，应另行安排。就本阻断项而言证据为可复现的 12+8 轮退出码。
3. 本机仅 Node v24.14.0，Node 20 复核以 CI 为准。

## 6. 结论

上一轮唯一阻断项已结构性修复并实测闭环：门禁 12/12、联合 8/8 全绿，E1/E2/E3 关键命题 26/26 通过，仓库零改动。

**最终裁决：【PASS 通过】**（阻断性缺陷：0 个）。

## 基线说明（Baseline）

被审代码基线为提交 **`3b4b2ed88279d6053e52778c6b2aeab4f4a3695b`**（tree `26390e929ceebfc32079102c01900f1860a91adc`）。
本记录在同一基线之后入库，故不引用记录自身所在提交的哈希——那会构成自指（提交后 tree 即改变，指针随即失效）。
此后任何代码改动都会使本记录失效，须重新验收。
