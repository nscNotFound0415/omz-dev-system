# Module A 独立对抗审查记录（Frozen Contracts & Canonical Serialization）

## 0. 执行模型与降级链自证

- **本次法官模型**：`deepseek/deepseek-flash`（`omz-reviewer-ds`，DeepSeek 官方直连）
- **被审实现者**：`antigravity-gemini/gemini-4-hydrogen`（`deep-antigravity-gemini-gemini-4-hydrogen`，Google 族系）
- **非同源依据**：不同厂商、不同模型族系、无共享权重/代理，满足强制非同源要求。
- **执行载体**：本地 `node`（Node v24.14.0）执行门禁与独立黑盒脚本；无第三方执行模型参与。

## 1. 审查对象与基线

| 项 | 值 |
|---|---|
| Module | A — Frozen Contracts & Canonical Serialization |
| 实现文件 | `/home/ubuntu/workspace/omz-dev-system/scripts/lib/routing_contract.mjs`（sha256 `19d3df5aab6662581b3dc29a26f3f251b02483407b1dd5c33a508621aef3ee42`） |
| 测试文件 | `/home/ubuntu/workspace/omz-dev-system/tests/routing-contract.test.mjs`（sha256 `6827a31b3064a2afc6a7c1e521c8160b24313ee4efbfb3d401b1424910244384`） |
| 规范真值 | `openspec/changes/build-local-model-routing/specs/local-model-routing/spec.md`（A1/A2）、`construction-plan.md` §3/§5 |
| 被审代码基线 commit / treeHash | `3b4b2ed88279d6053e52778c6b2aeab4f4a3695b` / `26390e929ceebfc32079102c01900f1860a91adc` |
| 平台 / Node | Linux VM-0-6-ubuntu 7.0.0-30-generic x86_64 / Node v24.14.0 |
| Scenario ID | `A1`（6 个 test）、`A2`（3 个 test） |

## 2. 门禁命令实跑

```bash
cd /home/ubuntu/workspace/omz-dev-system && node --test tests/routing-contract.test.mjs
```

- 退出码：**0**
- TAP 计数：`tests 9 / pass 9 / fail 0 / cancelled 0 / skipped 0 / todo 0`

## 3. 独立黑盒对抗核验摘要

- `/tmp/omz-qa/module-a/adversarial.mjs`：383/383 通过（13 类 schema 必填与未知字段、分数闭区间 0..5、NFC id、重复键及 `\uXXXX`、`__proto__` 防护、20 个悬空引用位点、manifest 来源完整性、19 类高权限注入、Advisory 锁定、Diagnostic 净化）。
- `/tmp/omz-qa/module-a/keysort.mjs`：UTF-8 vs UTF-16 键序独立对照（`MATCH: true`、`UTF16-order differs: true`、Exit 0）。
- `/tmp/omz-qa/module-a/adversarial2.mjs`：118/118 通过（Exit 0）。
- `/tmp/omz-qa/module-a/fuzz.mjs`：5,200 次 validate 变异 + 3,000 次 canonical 变异，非 `ContractError` 内部崩溃 **0**（Exit 0）。
- 独立 `sha256sum` 复算 golden 向量：plan `de09673ef84f2a59406277bdaf157d31b403f70063b37dd77a788753c4b8e169`、policy `8403a56dfaf432943d6aeb90e061b7f3b4dc1f6759f600d3c274e22d5c8a5647`，与测试字面量一致。
- 对照 `construction-plan.md` §5 全部 26 个错误码，缺失 0。

## 4. Advisory Note（供后续模块参考）

1. `Plan` 附加 `distinctPrimaryPools + missingPools === 4` 交叉不变量，Module C 需保证该不变量。
2. `Policy.minimum` 在 `validate` 时要求四个角色键齐全（默认值在 `createDefaultPolicy()/DEFAULT_POLICY` 提供），Module E 校验用户 JSON 时需先合并默认值。
3. `parseDocument` 拒绝 UTF-8 BOM 前缀，Module E 若读带 BOM 文件需先剥 BOM。
4. A2 中「manifest 转 Inventory 不得升级 assurance」「local-metadata 仅由 Module B 产生」归 Module B 门禁实证。
5. 本环境为 Node v24.14.0，两平台 Node 20 门禁归 Final Gate（§7.1 / §7.4）。

## 5. 结论

**最终裁决：【PASS 通过】**（阻断性缺陷：0 个；文件边界洁净）。

## 基线说明（Baseline）

被审代码基线为提交 **`3b4b2ed88279d6053e52778c6b2aeab4f4a3695b`**（tree `26390e929ceebfc32079102c01900f1860a91adc`）。该提交树中已包含本文 §1 列出的全部被审文件，
其内容 sha256 与 §1 记录一致，可用 `git cat-file -e 3b4b2ed:<path>` 逐条复核。

本验收记录本身在同一基线之后入库，因此**不引用记录自身所在提交的哈希**——那会构成自指（一旦提交，
tree 即改变，指针随即失效）。代码基线固定为上述提交，是这类记录唯一可稳定锚定的对象。

此后任何代码改动都会使本文记录失效，须重新走独立验收。
