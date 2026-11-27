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
| commit / treeHash | `452cfe0c817f606af0a766f6ea009928ac2c9cf0` / `21d0fa015e26bb5b4b002c072b0c84eb58e334c8` |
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
