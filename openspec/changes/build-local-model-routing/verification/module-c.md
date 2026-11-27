# Module C 独立对抗审查记录（Deterministic Static Ranking & Two-Pool Degradation）

## 0. 执行模型与降级链自证

- **本次法官模型**：`deepseek/deepseek-flash`（`omz-reviewer-ds`，DeepSeek 官方直连）
- **被审实现者**：`antigravity-gemini/gemini-4-hydrogen`（Google 族系）
- **非同源依据**：不同厂商、不同模型族系、无共享权重/代理，满足强制非同源要求。
- **执行载体**：本地 `node`（Node v24.14.0）；全部对抗用例于 `/tmp/omz-qa/module-c/` 执行，仓库零写入。

## 1. 审查对象与基线

| 项 | 值 |
|---|---|
| Module | C — Deterministic Static Ranking & Two-Pool Degradation |
| 实现文件 | `scripts/lib/static_ranking.mjs` (`cd16d920…`) |
| 测试文件 | `tests/routing-ranking.test.mjs` (`2425117b…`) |
| 规范真值 | `openspec/changes/build-local-model-routing/specs/local-model-routing/spec.md`（C1–C6）、`construction-plan.md` §4/§7/§8 |
| 被审代码基线 commit / treeHash | `3b4b2ed88279d6053e52778c6b2aeab4f4a3695b` / `26390e929ceebfc32079102c01900f1860a91adc` |
| 平台 / Node | Linux 7.0.0-30-generic x86_64 / Node v24.14.0 |
| Scenario ID | `C1`, `C2`, `C3`, `C4`, `C5`, `C6` |

## 2. 门禁命令实跑

```bash
cd /home/ubuntu/workspace/omz-dev-system && node --test --test-reporter=tap tests/routing-ranking.test.mjs
```

- 退出码：**0**
- TAP 计数：`tests 8 / pass 8 / fail 0 / cancelled 0 / skipped 0 / todo 0`

## 3. 独立黑盒对抗核验摘要

- `/tmp/omz-qa/module-c/adversarial.mjs`：**43/43 pass, 0 fail**（Exit 0）
- 核心验证项：
  - `C1`：Planner/Deep/Reviewer vs Executor 评分元组、`plannerCostLimit` 及 `cost:null` 阻断、先最大化 `distinctPrimaryPools` 再 `Planner->Executor->Deep->Reviewer` tie-break、`provider !== pool`、`SAME_POOL_REDUNDANT`、每个 plan 均满足 `distinctPrimaryPools + missingPools === 4`，并以穷举 oracle 复核池数最优性；
  - `C2 (W1)`：`deny` 优先、空范围不匹配全部、窄范围授权不扩权、`missingPools: 3`；
  - `C3 (W2)`：双池共享正向 `staticEligible: true`（`degraded: true, poolCompliant: false, distinctPrimaryPools: 2, missingPools: 2`）及缺例外拒绝（`POOL_EXCEPTION_REQUIRED`）；
  - `C4`：`AMBIGUOUS_IDENTITY`、`BINDING_CONFLICT`、部分发现保留并逐项诊断、`legacy` `roleTiers` 交集保留原序；
  - `C5`：NFC 拒绝、大小写敏感、无符号 UTF-8 字节序决胜（含 `U+E000` vs `U+1F600`）、逆序输入输出逐字节一致 `canonicalBytes(plan)`、Plan 精确 13 键无路径/时钟/探活；
  - `C6`：Reviewer 排除全部可达 P/E/D `family` 并集，空差集 `NO_INDEPENDENT_REVIEWER` 且 `poolExceptions` 不可豁免；
  - 纯度扫描（仅 import `./routing_contract.mjs`，深度冻结输入零突变）+ 450 次随机不变量验证（0 个意外异常）。

## 4. Advisory Note（非阻断）

1. `poolExceptions` 的 `roles[] × modelRefs[]` 为集合交叉语义，H 侧仍须独立核准真实共享范围。
2. `bindings[].agentRef` 悬空由契约层拦截为 `INVALID_SCHEMA`。
3. 本环境为 Node v24.14.0，Node 20 双平台矩阵由 Module F CI 举证。

## 5. 结论

**最终裁决：【PASS 通过】**（阻断性缺陷：0 个；实现纯确定性，文件边界洁净）。

## 基线说明（Baseline）

被审代码基线为提交 **`3b4b2ed88279d6053e52778c6b2aeab4f4a3695b`**（tree `26390e929ceebfc32079102c01900f1860a91adc`）。该提交树中已包含本文 §1 列出的全部被审文件，
其内容 sha256 与 §1 记录一致，可用 `git cat-file -e 3b4b2ed:<path>` 逐条复核。

本验收记录本身在同一基线之后入库，因此**不引用记录自身所在提交的哈希**——那会构成自指（一旦提交，
tree 即改变，指针随即失效）。代码基线固定为上述提交，是这类记录唯一可稳定锚定的对象。

此后任何代码改动都会使本文记录失效，须重新走独立验收。
