---
review_required: false
status: v4-approved-for-openspec
---
# build-local-model-routing 审查日志

## 历史与范围
- 源码基线452cfe0；v1、v2、v3独立审查均REJECT，结论与意见来自用户转述，未取得完整原始报告，不虚构法官身份/模型/命令/原文。
- 版本沿革：v1契约/闭包/所有权不足；v2虽补字段却引入签名与自制runner；v3去掉这些机制，但公开CLI的Context/确认flag仍可变成授权入口，被再次REJECT；v4明确废止该入口。
- v4 独立复审已由独立法官 `omz-reviewer-ds` 给出终审 `Verdict: PASS`，批准进入正式 OpenSpec 规范物料（`proposal.md`、`design.md`、`specs/local-model-routing/spec.md`、`tasks.md`）编写阶段。
- 本阶段只产出正式 OpenSpec 规范物料与更新本日志/方案状态，仍不编写生产代码或测试代码、不安装/推送、不读真实凭据、不访问 `/home/ubuntu/agent-new`。

## 首轮阻断 R1–R5：保留与当前落点
| 编号 | 首轮意见 | 历次回应与v4有效契约 |
|---|---|---|
| R1 | 字段版本、manifest/运行态/账本/诊断、CLI错误缺失 | v2补复杂宿主证据，v3简化；v4第3/5/6节完整定义元数据、公开Advisory与私有HostSnapshot/Authority/Actual/HostOutcome，无自有长期账本 |
| R2 | 执行集合闭包、漏记/部分失败/原生spawn不可信 | v4第6节由隔离宿主提供全Actual（含非四角色）并承担真实完整性，未知阻断；技能不证明外部漏记、不阻止原生调用，无H时只P |
| R3 | 旧测试/包装/install/verify/CI/依赖/文档无归属 | v4第7节E/F独占明确，三旧回归与安全迁移保留 |
| R4 | F可并行编写但执行须等CLI | v4第7节A先冻结、B/C/D/F编写并行，E集成后F实际E2E |
| R5 | 模块/整体独立门禁和CI不完整 | v4第7/8节标准node:test分层、A–F六份书面记录、F独立门禁、两平台显式命令清单与旧回归 |

## 首轮补充 S1–S8：当前落点
| 编号 | 要求 | v4回应 |
|---|---|---|
| S1 | 显式Agent绑定冲突 | 第3节唯一modelRef/合法绑定，不符或矛盾拒绝；C4 |
| S2 | 双池共享正向 | 第4节W2静态可用，第6节H从保护副本核准真实共享范围后派发；C3/F3 |
| S3 | 企业授权按角色/模型 | grants精确角色×模型、deny优先，Policy不是宿主真实授权；C2 |
| S4 | Windows路径/身份等价 | 第2/4节realpath/文件身份、盘符分隔符仅路径等价；B2/C5 |
| S5 | 非ASCII确定性 | NFC+无符号UTF-8、撞名拒绝；C5 |
| S6 | Reviewer耗尽 | 第6节末档exhausted、不换链、不找链外法官；D6 |
| S7 | 哨兵只是测试 | 第3节不作通用密码检测证明，白名单/不回显/文件访问审计并用 |
| S8 | 不手填全清单 | 第2节自动Agent模型引用、已知provider三形态、角色约定建议，仅补缺失字段；B1/F1 |

## v2 REJECT回应 V3-1–V3-9 的保留/替代
| 编号 | 意见 | v4状态 |
|---|---|---|
| V3-1 | 删除统一runner | 保留A–D公共函数node:test/E CLI/F E2E，无自制runner |
| V3-2 | 明确ZCode本地fixture | 保留FZ1/FZ2三形态已知路径/字段，不臆造模型目录 |
| V3-3 | root替换/无role建议 | 显式root完全替换；角色约定有来源、非权限证明 |
| V3-4 | 不能虚称流式 | 明确开启后内存解析即时投影，不能保证GC清零，不复制使用原配置密码 |
| V3-5 | manifest不能冒充宿主 | 更严格强制generic-manifest/declared，不接收高权字段 |
| V3-6 | 去签名/长期账本 | 保留删除，改宿主现成隔离控制面，不造新鉴权平台 |
| V3-7 | 正向可派发与无证据拒绝 | v3公开Context路径作废；v4只有H可核准并实际spawn，P永远不授验收权 |
| V3-8 | 实探/固定链 | 保留显式受控probe；P结果仅建议，H独立probe与revision复核后派发，失败无派发 |
| V3-9 | F/书面证据/终审 | 保留并增加D/F跨进程伪造攻击测试与真实控制面支持证据核对 |

## v3 REJECT：v4逐项回应（经 v4 独立复审通过）
| 编号 | 本轮意见 | v4修改与复审检查 | 状态 |
|---|---|---|---|
| V4-1 | 公开context JSON/flag不能成为验收授权 | 第5节删除context/confirm-host-context；公开CLI永远Advisory/dispatchable=false，require-reviewer-check退出3；伪造高权参数退出2，不能导入H授权 | 已通过独立复审 (PASS) |
| V4-2 | 两路径与隔离控制面 | 第1/6节P与H分离，createHostRouter只在可信编排进程运行；hostPort不可由JSON/flag构造真实spawn能力，无worker可调授权服务；无现成隔离仅P/HOST_CONTROL_UNAVAILABLE | 已通过独立复审 (PASS) |
| V4-3 | 完整输入含非四角色执行 | 第6节HostSnapshot/Actual/Authority/Registration/Scope定义，任意roleLabel参与，模型族系未知阻断；失败取消/辅助/原生调用全纳入，不能只看四角色Plan | 已通过独立复审 (PASS) |
| V4-4 | 假宿主正向可完整跑通 | 第6/8节父进程持保护批准副本/probe/spawn闭包，独立worker无控制面句柄；Planner初始→批准规范→Executor/Deep→产物静止→异族Reviewer实际spawn回执 | 已通过独立复审 (PASS) |
| V4-5 | 工蜂伪造JSON/flag不得拿授权 | D1/F2不只检查false字段：worker伪造Policy/Context/注册/健康或自行import D创建fakePort，保护父宿主spawn计数始终不增、不能得到真实能力 | 已通过独立复审 (PASS) |
| V4-6 | tools声明与真实权限分离 | 第2节Write/Edit、Bash-only、只读工具、未知明确映射declaredAccess；Bash不证明只读；第6节只有宿主effectivePermissions+实际sandbox可核准 | 已通过独立复审 (PASS) |
| V4-7 | Policy元数据不是实权 | 第3/6节worker排序Policy不能授账号/OS/sandbox/验收；H以受保护批准副本和Authority精确复核，文件hash不作授权 | 已通过独立复审 (PASS) |
| V4-8 | probe失败/无候选不可派发 | P永远不派发；H任一failed/unverified/null candidate不调用spawn，成功仍需revision/权限重核；D5/D6/F1 | 已通过独立复审 (PASS) |
| V4-9 | manifest来源与发现边界齐全 | 第2节强制generic-manifest/declared；逐项列源缺失/无权限/大小上限/坏frontmatter/未知tools/动态模型/路径别名/越界等，并定义继续或失败；B2逐fixture覆盖 | 已通过独立复审 (PASS) |
| V4-10 | 各角色门槛分别定义、保持最小 | 第6节Planner允许无产物/规范初始起步；Executor/Deep需宿主specApproval及scope；Reviewer须完整静止产物与全Actual非同源/实际只读。H只是现有宿主接口，不造鉴权/账本 | 已通过独立复审 (PASS) |

## v4 独立复审结论（Verdict: PASS）
- **独立法官**：`omz-reviewer-ds`
- **裁决**：`Verdict: PASS`
- **审定对象**：`/home/ubuntu/workspace/omz-dev-system/openspec/changes/build-local-model-routing/construction-plan.md` (v4)
- **准入结果**：v4 方案获独立复审通过，`construction-plan.md` 顶部 `status` 更新为 `v4-approved-for-openspec`（正文不删改），进入正式 OpenSpec 规范物料编写阶段。
- **待履行门禁说明**：本次 PASS 仅代表建设方案设计获准进入 OpenSpec 编写；后续各模块 A–F 的代码实现、标准 `node:test` 验证、独立法官书面验收记录（`verification/<module>.md`）以及真实宿主控制面隔离证据仍须逐一独立完成并通过门禁。

## 核验历史与本轮实际动作
- v1旧脱敏standalone：13 passed/0 failed；v2内存合成三形态投影实验：3/3 PASS。均为历史结果，不能证明v4门禁或真实宿主接入。
- v4 阶段未打开真实provider_config/密钥文件，未执行真实probe，未实现HostRouter/新测试，未运行尚不存在的v4门禁。
- 假宿主测试是后续可复现接口验收设计，不证明真实ZCode拥有worker不可访问的控制面。没有实际隔离证据时只能交付P建议功能，不宣称独立验收可用。
- 本轮动作：依据 `omz-reviewer-ds` 对 v4 的 `Verdict: PASS` 裁决，更新 `REVIEW-LOG.md` 与 `construction-plan.md` 顶部状态，初始化最小 `openspec/config.yaml` 与空 `openspec/specs/`，并编写正式 OpenSpec 物料（`proposal.md`、`design.md`、`specs/local-model-routing/spec.md`、`tasks.md`）后执行 `npx @fission-ai/openspec validate build-local-model-routing` 校验。
