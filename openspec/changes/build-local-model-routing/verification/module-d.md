# Module D 独立对抗审查记录（Trusted Host Router & Reviewer Independence Guard）

## 0. 执行模型与降级链自证

- **本次法官模型**：`deepseek/deepseek-flash`（`omz-reviewer-ds`，DeepSeek 官方直连）
- **被审实现者**：`antigravity-gemini/gemini-4-hydrogen`（Google 族系）
- **非同源依据**：不同厂商、不同模型族系、无共享权重/代理，满足强制非同源要求。
- **执行载体**：本地 `node`（Node v24.14.0）；全部独立用例于 `/tmp/omz-qa/module-d/` 执行，仓库零写入。

## 1. 审查对象与基线

| 项 | 值 |
|---|---|
| Module | D — Trusted Host Router & Reviewer Independence Guard |
| 实现文件 | `scripts/lib/reviewer_guard.mjs` (`9e6510fb…`)、`scripts/lib/host_router.mjs` (`72cda6fa…`) |
| 测试文件 | `tests/routing-host.test.mjs` (`7617b58d…`) |
| 规范真值 | `openspec/changes/build-local-model-routing/specs/local-model-routing/spec.md`（D1–D6）、`construction-plan.md` §6/§7/§8 |
| 被审代码基线 commit / treeHash | `3b4b2ed88279d6053e52778c6b2aeab4f4a3695b` / `26390e929ceebfc32079102c01900f1860a91adc` |
| 平台 / Node | Linux 7.0.0-30-generic x86_64 / Node v24.14.0 |
| Scenario ID | `D1`, `D2`, `D3`, `D4`, `D5`, `D6` |

## 2. 门禁命令实跑

```bash
cd /home/ubuntu/workspace/omz-dev-system && node --test --test-reporter=tap tests/routing-host.test.mjs
```

- 退出码：**0**
- TAP 计数：`tests 15 / pass 15 / fail 0 / cancelled 0 / skipped 0 / todo 0`

## 3. 独立黑盒对抗核验摘要

- `/tmp/omz-qa/module-d/qa_module_d.mjs`：**154/154 passed, 0 failed**（两次运行逐行 diff 完全一致 `DETERMINISTIC_IDENTICAL`，Exit 0）。
- 核心验证项：
  - `D1`（52 断言）：非法 `hostPort` 与 `controlPlaneIsolated !== true` fail-closed（`HOST_CONTROL_UNAVAILABLE`，`spawn=0`）；跨进程 worker 自行导入 Module D 构造 fakePort 与伪造数据，受保护父宿主 `spawn=0`。
  - `D2`（7 断言）：假宿主父夹具依次 `Planner` 初始 → 宿主 `specApproval` → `Executor` → `Deep` → quiescent + `artifactHash` → 非同源 `Reviewer`（4 次真实 `spawn` 回执，`expectedRevision === snapshot.revision`）。**接口边界显式披露**：假宿主夹具仅验证 Path H 接口契约，**不证明**真实 ZCode 控制面已完成 worker 不可访问隔离。
  - `D3`（30 断言）：全量 `Actual`（含辅助 Agent、自定义 `roleLabel`、`roleLabel:null`、failed、cancelled、子调用）族系并集排除；`coverage !== "complete"`、`quiescent !== true`、`started`/`unknown`、悬空/成环 `parentId`、未知身份/family、缺 `artifactHash`/`specApproval` 均严格阻断且 `spawn=0`。
  - `D4`（16 断言）：`tools` 声明永不替代真实 `Registration.sandbox`/`effectivePermissions`；`Executor`/`Deep` 任务绑定 `specApproval` 与路径范围校验；`Authority` `deny` 优先。
  - `D5`（15 断言）：`probe` 返回 `failed`/`unverified`/异常/预算 0 时 `spawn=0`；通过后 `spawn` 接收 `expectedRevision` 并执行严格 `probe,spawn` 序与原子重核。
  - `D6`（19 断言）：`frozenHashes` 校验（`HOST_PLAN_MISMATCH`）、`attempts` 重放禁止回跳及非法跳跃、`pool-failed`/`auth-failed` 跳池、`revision` 变更返回 `HOST_REVISION_CHANGED` 且 `spawn=0`、Reviewer 末档耗尽返回 `exhausted` / `CHAIN_EXHAUSTED` 不找链外法官。
  - 边界检查（15 断言）：非法角色/非数组 executions/无 `node:fs`/`http`/`net`/持久化账本。`scripts/lib/probe.mjs` 未被触碰（blob sha 与 HEAD 一致）。

## 4. Advisory Note（非阻断）

1. 非法 `hostPort` 构造期抛 `ContractError(HOST_CONTROL_UNAVAILABLE)`，宿主接线须做 `try/catch`（应在接入文档注明）。
2. `Authority`/`Registration` 全缺 `allowedPaths` 时，宿主若需硬限制路径须提供至少一条显式 allowlist。
3. 本环境为 Node v24.14.0，Node 20 双平台矩阵由 Module F CI 举证。

## 5. 结论

**最终裁决：【PASS 通过】**（阻断性缺陷：0 个；`probe.mjs` 及其他模块文件零改动）。

## 基线说明（Baseline）

被审代码基线为提交 **`3b4b2ed88279d6053e52778c6b2aeab4f4a3695b`**（tree `26390e929ceebfc32079102c01900f1860a91adc`）。该提交树中已包含本文 §1 列出的全部被审文件，
其内容 sha256 与 §1 记录一致，可用 `git cat-file -e 3b4b2ed:<path>` 逐条复核。

本验收记录本身在同一基线之后入库，因此**不引用记录自身所在提交的哈希**——那会构成自指（一旦提交，
tree 即改变，指针随即失效）。代码基线固定为上述提交，是这类记录唯一可稳定锚定的对象。

此后任何代码改动都会使本文记录失效，须重新走独立验收。
## Windows 兼容补丁 delta（裁决后改动，诚实记录）

本文的法官裁决是在代码基线 **`3b4b2ed`** 上做出的。此后为修复 windows-latest 失败，做了一处
**向后兼容**改动（提交 `84f9705`）：


- `tests/routing-host.test.mjs`（D2 worker 子进程用例）：`spawnSync` 的 env 由
  `{ PATH, HOME }` 改为 `{ ...process.env, HOME, USERPROFILE }`。
  原因：完全替换 env 会让 Windows 子进程丢掉 `SystemRoot`/`COMSPEC`/`TEMP`，且
  Windows 的 `homedir()` 读 `USERPROFILE` 而非 `HOME`。属测试环境隔离写法修正，未改产品代码。


**诚实边界**：
- 该 delta **没有**重新走独立法官验收。不声称法官二次批准。
- 它的正确性由真实双平台 CI 举证：run `46018663682` 在 ubuntu-latest 与 windows-latest / Node 20 上全部 `success`；
  同时 Linux 侧全量门禁仍为 60/60，证明未回归。
- 当前代码基线为 **`84f970569345618f1ed7577fadb6b32c30583f38`**（`84f9705`）。本文 §1 的 sha256 只对 `3b4b2ed` 有效。
