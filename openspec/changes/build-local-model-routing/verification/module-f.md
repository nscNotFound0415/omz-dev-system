# Module F 与整体终审 独立对抗审查记录

## 0. 执行模型与身份披露（诚实记录）

- **本次法官模型**：`deepseek/deepseek-flash`（`omz-reviewer-ds`，DeepSeek 官方直连）
- **实现者身份**：仓库元数据（commit author）**无法证明**实现者所用模型；派发记录指向 MiniMax 执行通道但该次派发最终返回配额错误。故**不能自证与实现者非同源**。
- **与前序记录的独立性局限（必须披露）**：Module A–D 的验收法官同为 `deepseek/deepseek-flash`，因此本次终审**与 A–D 法官同模型**，不构成「法官轮换」。对实现者的非同源性成立与否不可验证，本轮只以可复现行为证据为准。
- **本机限制**：审查机器仅 Node **v24.14.0**（Linux），Node 20 与 Windows 无法在审查机实测。
- **双平台证据（后续取得，见 §7）**：GitHub Actions run `46018663682` 在 ubuntu-latest 与 windows-latest、Node 20 上全部 job `success`。该证据在法官裁决之后取得，属事后补充，不改变法官当时的裁决范围。
- **仍不存在的**：真实 ZCode / WorkBuddy 控制面隔离（本就不在交付范围）。
- **只读纪律**：全部脚本与日志位于 `/tmp/omz-qa/final-r2/`；仓库零写入。

## 1. 审查对象与基线

| 项 | 值 |
|---|---|
| Module | F（Cross-Process E2E / CI / Dependencies / Docs）+ 整体终审 |
| 被审实现 | `tests/routing-e2e.test.mjs`、`.github/workflows/ci.yml`、`dependencies/*`、`README.md`、`SKILL.md`、`CHANGELOG.md`、`CONTRIBUTING.md`、`docs/*`、`references/*` |
| 规范真值 | `specs/local-model-routing/spec.md`（F1/F2/F3、E1–E3）、`construction-plan.md` §7/§8 |
| 被审代码基线 commit / treeHash | `3b4b2ed88279d6053e52778c6b2aeab4f4a3695b` / `26390e929ceebfc32079102c01900f1860a91adc` |
| 平台 / Node | Linux 7.0.0-30-generic x86_64 / Node v24.14.0 |

### 1.1 代码基线可溯源性（逐文件实证）

对被审的 15 个文件逐个执行 `git cat-file -e 3b4b2ed:<path>`，**15/15 全部命中**：
`scripts/lib/{routing_contract,discovery,static_ranking,reviewer_guard,host_router,probe}.mjs`、
`scripts/lib/adapters/{zcode,manifest}.mjs`、`scripts/local_routing.mjs`、
`tests/routing-{contract,discovery,ranking,host,cli,e2e}.test.mjs`。

反证旧基线不可用：`git cat-file -e 452cfe0:scripts/lib/routing_contract.mjs` → **退出 128**
（`path exists on disk, but not in '452cfe0'`），证实首轮记录引用的 `452cfe0` 无法标识被审代码。
sha256 交叉复算与各记录 §1 一致。

## 2. 第一轮 REJECT 与阻断项

| 编号 | 阻断项 | 性质 |
|---|---|---|
| D1 | `tests/routing-cli.test.mjs:807` E2 超时断言时序竞态，整体门禁 15 次中 4 次退出 1 | 测试侧过度断言（产品行为正确） |
| D2 | verification 记录引用 `452cfe0` / `21d0fa0`，该树不含被审文件，基线不可追溯 | 交付证据完整性 |

## 3. 复审实证

### 3.1 D1 闭环

整改：服务端 `requestStarts` 在 headers 到达即计数；超时预算 40→800ms、服务端延迟 300→2000ms；断言改为计数差值。

| 命令 | 轮次 | 结果 |
|---|---|---|
| 六套联合终审命令 | 10 次顺序 + 1 次隔离 HOME | **11/11 退出 0**，每轮 `tests 60 / pass 60 / fail 0` |
| `node --test tests/routing-cli.test.mjs`（加压） | 15 | **15/15 退出 0**，每轮 `tests 3 / pass 3 / fail 0` |

E2 累计被执行 26 次，26/26 通过，未复现任何抖动。

### 3.2 D2 闭环

- 15 个被审文件全部存在于 `3b4b2ed` 树中（§1.1 实证）。
- 各 verification 记录的 §1 表头已**就地更正**为「被审代码基线 commit / treeHash = `3b4b2ed` / `26390e92`」，
  并删除此前「追加注记」写法——追加注记会导致记录引用自身所在提交，构成自指（提交后 tree 即改变）。
  现记录明示「不引用自身所在提交的哈希」，只锚定代码基线，可稳定复核。
- `git status --porcelain` 干净。

### 3.3 辅助套件与依赖脚本

| 命令 | 结果 |
|---|---|
| `node scripts/test_standalone.mjs` | 17 passed / 0 failed |
| `node scripts/test_identity_backfill.mjs` | 11 passed / 0 failed |
| `bash scripts/test_resolve_role.sh --offline` | 19 passed / 0 failed |
| `cd dependencies && npm run test:offline` | 17 + 11 全通过（路径已修正为 `../scripts/*`） |

### 3.4 F1/F2/F3 独立抽查（自建夹具，不复制仓库断言，17/17 通过）

| 检查点 | 实证 |
|---|---|
| F1 `spawnCount === 4` 且顺序 `planner→executor→deep→reviewer` | PASS |
| F2 缺隔离闭路 | `blocked / HOST_CONTROL_UNAVAILABLE / invocationId=null`，`spawn=0` |
| F2 子进程伪造（自行 import Module D + 伪造 snapshot） | 子进程 `blocked / HOST_PLAN_MISMATCH`，父控制面 `spawn=0` |
| F3 `W2` 两池正向 | `degraded=true, poolCompliant=false, distinctPrimaryPools=2, missingPools=2, staticEligible=true` |
| F3 `W1` 未授权拒绝 | `missingPools=3`，企业池无 deep tier，宿主 `blocked` 且 `spawn=0` |
| F3 无 H 降级 Path P | `blocked / HOST_CONTROL_UNAVAILABLE`，advisory 仍可用 |
| F3 默认零外连 / 零写 `$HOME` | 陷阱代理命中 0；隔离 HOME 目录条目数 0 |
| F3 Advisory 不变量 | `dispatchable=false`、`reviewerAcceptance="unavailable"` |
| 伪造参数 / `--require-reviewer-check` | 分别 exit 2 / exit 3 |

### 3.5 CI 与文档审阅（静态，未实跑）

- CI 覆盖 `ubuntu-latest` + `windows-latest`、`node-version: '20'`、六套 `tests/routing-*.test.mjs`、
  两个旧 mjs 测试、`dependencies` 的 `npm run test:offline`，Ubuntu 另跑 `bash scripts/test_resolve_role.sh --offline`；
  作业级 `OMZ_OFFLINE=1` 且代理指向 `127.0.0.1:9`。
- 文档如实披露 Path P / Path H 分离、`HOST_CONTROL_UNAVAILABLE` 闭路语义、破坏性迁移
  （裸名字 exit 2、`install.sh` 默认 dry-run 零 mkdir、`verify_benchmarks.sh` 默认离线、移除作者回落与伪池映射）。
- **未发现**「真实 ZCode 控制面隔离已接入」的虚假宣称；多处明示假宿主测试不证明真实隔离。

### 3.6 OpenSpec 物料与勾选核查

`proposal.md`、`design.md`、`specs/local-model-routing/spec.md`、`tasks.md`、`construction-plan.md`、
`REVIEW-LOG.md`、`verification/module-{a..f}.md` 齐备。
`tasks.md` 中 Module E/F 与终审 7.x 在本次复验前全部为 `- [ ]`，**无虚报**。

## 4. Advisory Note（非阻断）

1. 800ms 余量未经 Windows / Node 20 实测；若首次 Windows CI 出现抖动，可提升至 1200–1500ms。
2. README 顶部 CI badge 不等于绿灯；7.4 应以首次双平台真实运行日志为证。
3. 「禁网」目前通过 `HTTP_PROXY/HTTPS_PROXY` 环境变量实现，而 Node 内建 `fetch` 默认不遵守这些变量，属**软隔离**；建议改为网络命名空间/防火墙或诚实降级描述。
4. 本轮与 A–D 法官同族，属同族复验；若治理要求跨族系轮换，应另行安排。

## 5. 结论

D1（时序竞态）与 D2（基线可追溯）均已闭环：整体门禁 11/11、CLI 加压 15/15 全绿，
被审文件 15/15 可在代码基线提交中溯源，工作区干净，F1/F2/F3 独立抽查 17/17 通过，
CI 配置与文档披露如实且无夸大，任务勾选无虚报。

**最终裁决：【PASS 整体通过】**（阻断性缺陷：0 个）。

> 交付边界（不变）：真实 ZCode 控制面隔离未接入，Path H 仅以假宿主接口契约验收；
> Node 20 / Windows 以 CI 为准，本机未实测。

## 基线说明（Baseline）

被审代码基线为提交 **`3b4b2ed88279d6053e52778c6b2aeab4f4a3695b`**（tree `26390e929ceebfc32079102c01900f1860a91adc`）。
本记录在同一基线之后入库，故不引用记录自身所在提交的哈希——那会构成自指。此后任何代码改动都会使本记录失效，须重新验收。

## 7. 双平台 CI 实测证据（裁决后补充）

法官裁决时本机无法实测 Node 20 与 Windows，因此 7.1/7.2/7.4 当时保持未完成。
后续推送至 GitHub 后取得真实双平台绿跑：

| 项 | 值 |
|---|---|
| workflow run | https://github.com/nscNotFound0415/omz-dev-system/actions/runs/46018663682 |
| 被验证提交 | `84f970569345618f1ed7577fadb6b32c30583f38`（`84f9705`） |
| 事件 / 时间 | `push` · 2026-11-27T14:44:46Z → 14:45:24Z |
| job：仓库自检（ubuntu-latest） | **success**（14:44:48Z → 14:44:58Z） |
| job：离线确定性测试（ubuntu-latest / Node 20 / 无外网） | **success**（→ 14:45:03Z） |
| job：离线确定性测试（windows-latest / Node 20 / 无外网） | **success**（→ 14:45:24Z） |
| 整体 conclusion | **success** |

该 run 内 ubuntu 与 windows 两个 job 均执行了：六套 `tests/routing-*.test.mjs`、
`node scripts/test_standalone.mjs`、`node scripts/test_identity_backfill.mjs`、
`dependencies` 的 `npm run test:offline`；Ubuntu 另执行 `bash scripts/test_resolve_role.sh --offline`
与四个 `bash -n`（Windows 按设计不跑 shell 项）。

### 7.1 首次失败的两次 run（记录在案，不隐去）

| run | 提交 | 结果 | 失败原因 |
|---|---|---|---|
| 46014096128 | `dd95b99` | failure | CI 配置缺陷：job 级 `HTTP(S)_PROXY=127.0.0.1:9` 把 `actions/checkout` 的 git 也挡住（`Failed to connect to github.com port 443`） |
| 46014307105 | `06e6bd1f` | failure | ubuntu 全绿；windows 在六套路由测试步 exit 1 |
| 46018663682 | `84f9705` | **success** | 修复 Windows 平台差异后双平台全绿 |

`06e6bd1f` 的 Windows 失败经只读定位为三个平台差异点（不是环境抖动）：
虚拟根路径语义（`path.win32.join` 与 `/` 键不匹配）、裸 `fs.symlinkSync` 缺能力守卫、
`spawnSync` 完全替换 env 丢失 `SystemRoot` 等系统变量。修复见提交 `84f9705`。
