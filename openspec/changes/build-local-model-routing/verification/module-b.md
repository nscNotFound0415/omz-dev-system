# Module B 独立对抗审查记录（Local ZCode Discovery & Manifest Adapter）

## 0. 执行模型与降级链自证

- **本次法官模型**：`deepseek/deepseek-flash`（`omz-reviewer-ds`，DeepSeek 官方直连）
- **被审实现者**：`antigravity-gemini/gemini-4-hydrogen`（Google 族系）
- **非同源依据**：不同厂商、不同模型族系、无共享权重/代理，满足强制非同源要求。
- **执行载体**：本地 `node`（Node v24.14.0）；全部独立用例于 `/tmp/omz-qa/module-b/` 执行，仓库零写入。

## 1. 审查对象与基线

| 项 | 值 |
|---|---|
| Module | B — Local ZCode Discovery & Manifest Adapter |
| 实现文件 | `scripts/lib/adapters/zcode.mjs` (`4e329134…`)、`scripts/lib/adapters/manifest.mjs` (`06dc3e24…`)、`scripts/lib/discovery.mjs` (`a592d5fb…`) |
| 测试文件 | `tests/routing-discovery.test.mjs` (`a51506ea…`) |
| 规范真值 | `openspec/changes/build-local-model-routing/specs/local-model-routing/spec.md`（B1–B4）、`construction-plan.md` §2/§7/§8 |
| 被审代码基线 commit / treeHash | `3b4b2ed88279d6053e52778c6b2aeab4f4a3695b` / `26390e929ceebfc32079102c01900f1860a91adc` |
| 平台 / Node | Linux VM-0-6-ubuntu 7.0.0-30-generic x64 / Node v24.14.0 |
| Scenario ID | `B1`, `B2`, `B3`, `B4` |

## 2. 门禁命令实跑

```bash
cd /home/ubuntu/workspace/omz-dev-system && node --test tests/routing-discovery.test.mjs
```

- 退出码：**0**
- TAP 计数：`tests 22 / pass 22 / fail 0 / cancelled 0 / skipped 0 / todo 0`

## 3. 独立黑盒对抗核验摘要

- `/tmp/omz-qa/module-b/blackbox.test.mjs`：**33/33 pass, 0 fail**（Exit 0）
- `/tmp/omz-qa/module-b/edge.mjs`：**6/6 pass**（Exit 0）
- 核心验证项：
  - `FZ1` frontmatter 解析、缺 `name` 回退文件名、缺/坏 `model` 保留 Agent 且零虚构模型、body 伪造字段忽略；
  - `FZ2a`/`FZ2b`/`FZ2c` 仅投影 `providerId`/`id`、双字段矛盾拒绝（Exit 2）、递归键与序列化 `access/api/baseUrl/apiKey/Authorization/credential` 零泄漏；
  - `B2` 全部边界：1 MiB/64 KiB/10000 精确边界、symlink 越界 `PATH_OUTSIDE_ROOT`、显式 root 完全替换（io 审计零访问真实 `~/.zcode`）、坏单 Agent 隔离、重复 name/alias/NFC 冲突拒绝、大小写模型 ID 不合并；
  - `B3` `tools` 解析（`Bash`-only → `shell-capable`，绝不 `read-declared`）及 `host-convention` 前缀边界建议；
  - `B4` `importManifest` 强制 `generic-manifest`/`declared`、拒绝高权字段、合并不升级、`SYNTHETIC_SECRET` 哨兵与零写入/零执行审计。

## 4. Advisory Note（非阻断）

1. 文件名级 NFC/NFD 同 inode 外路径别名冲突当前静默去重；显式 `name` NFC/NFD 冲突已确定性拒绝（Exit 2）。
2. 全局扫描上限 `>10000` 在扩展名过滤前计数。
3. 本环境为 Node v24.14.0，Node 20 双平台矩阵由 Module F CI 举证。

## 5. 结论

**最终裁决：【PASS 通过】**（阻断性缺陷：0 个；文件边界洁净）。

## 基线说明（Baseline）

被审代码基线为提交 **`3b4b2ed88279d6053e52778c6b2aeab4f4a3695b`**（tree `26390e929ceebfc32079102c01900f1860a91adc`）。该提交树中已包含本文 §1 列出的全部被审文件，
其内容 sha256 与 §1 记录一致，可用 `git cat-file -e 3b4b2ed:<path>` 逐条复核。

本验收记录本身在同一基线之后入库，因此**不引用记录自身所在提交的哈希**——那会构成自指（一旦提交，
tree 即改变，指针随即失效）。代码基线固定为上述提交，是这类记录唯一可稳定锚定的对象。

此后任何代码改动都会使本文记录失效，须重新走独立验收。
## Windows 兼容补丁 delta（裁决后改动，诚实记录）

本文的法官裁决是在代码基线 **`3b4b2ed`** 上做出的。此后为修复 windows-latest 失败，做了一处
**向后兼容**改动（提交 `84f9705`）：


- `scripts/lib/adapters/zcode.mjs`：`resolveIo` 新增显式 `pathStyle`（`"win32"` | `"posix"`）开关。
  未提供时行为与原来完全一致（按根路径形态 + 运行平台推断）；只有显式提供时才改变路径拼接语义。
- `tests/routing-discovery.test.mjs`：虚拟根用例（B2.7 / B2.5）显式声明 `pathStyle: "posix"`；
  B2.13 的裸 `fs.symlinkSync` 增加 win32 守卫与 `EPERM`/`EACCES` 能力降级（跳过并记录原因，
  Windows 重解析点语义仍由同一用例的虚拟分支覆盖）。

原因：虚拟根 `"/nfc-test-root"` 在 Windows 上被判为 win32 语义，`path.win32.join` 生成
`"\nfc-test-root\agents"` 与 stub 的 `"/"` 键不匹配，导致确定性失败（断言期望
`AMBIGUOUS_IDENTITY exit 2`，实际抛 `IO_FAILED exit 5`）。这是测试与库的路径语义耦合缺陷，
不是产品逻辑缺陷。


**诚实边界**：
- 该 delta **没有**重新走独立法官验收。不声称法官二次批准。
- 它的正确性由真实双平台 CI 举证：run `46018663682` 在 ubuntu-latest 与 windows-latest / Node 20 上全部 `success`；
  同时 Linux 侧全量门禁仍为 60/60，证明未回归。
- 当前代码基线为 **`84f970569345618f1ed7577fadb6b32c30583f38`**（`84f9705`）。本文 §1 的 sha256 只对 `3b4b2ed` 有效。
