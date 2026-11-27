---
review_required: true
status: v4-approved-for-openspec
scope: independent-repository-only
---
# 本机模型自动盘点与静态路由最小建设方案 v4

## 1. 证据、核心目标与边界
- 仅修改本文件与 REVIEW-LOG.md；不施工/写正式四物料/安装/推送，不读真实凭据，不访问 `/home/ubuntu/agent-new`。独立仓库 `/home/ubuntu/workspace/omz-dev-system`，源码基线 `452cfe0`。
- E1 `scripts/resolve_role.mjs:134–147,287–288` 要求已有链、误用 models[role]、无 Agent 虚构名字；E2 `scripts/lib/host.mjs:31–35,152–157` 已有 ROLE_KEYS/roleTiers，须统一复用。
- E3 `host.mjs:51–89,180–228` 作者目录回落及已知ZCode混合配置/三形态字段；E4 `families.mjs:8–21` 作者网关表不能作账号池证据。
- E5 `host.mjs:251–302` 将tools映射writable；`identity.mjs:33–37,59–62` 有角色命名约定、未知权限放行；Bash无Write/Edit仍可写，不能判只读。
- E6 materialize/install的dry-run仍可能mkdir；E7 CI旧两mjs执行但shell只bash -n，verify默认联网，dependencies测试相对路径需修正；E8 v1旧测试13/13、v2合成投影3/3均不能证明新目标。
- v1/v2/v3均独立REJECT；本轮拟建门禁未执行。核心仍为无链起步、本机自动发现模型/Agent、生成静态排序，而非自制鉴权、签名或长期账本系统。
- 两路径：P公开CLI仅advisory，永远不授验收/派发权；H可信宿主在独立权限控制面核准并直接派发，不能由工蜂可写JSON/flag开启。真实宿主没有该隔离能力时仅P可用，报告无法独立验收；不承诺技能阻止原生调用，不虚称WorkBuddy原生支持。

## 2. 本地发现与合成fixture（不读真实凭据）
- ZCode默认root=`os.homedir()/.zcode`；显式 --root 完全替换，只读 `<root>/agents/*.md` 与显式开启的 `<root>/v2/provider_config.json`；不叠加HOME/cwd/环境provider路径、不递归、不执行宿主脚本、不扫描独立密钥文件。
- FZ1为合成 `---\nname: openspec-executor-local\nmodel: local-provider/model-a\ntools: [Read, Bash, Write, Edit]\n---\n`，文件openspec-executor-local.md；只解析frontmatter，name缺失用文件名、冲突拒绝；model缺失保留Agent诊断但不虚构模型。
- FZ2a合成 `{"config":{"providerConfigRules":[{"providerId":"local-provider","config":{"access":{"apiKey":"SYNTHETIC_SECRET"},"api":{"baseUrl":"https://example.invalid"}}}]}}`；FZ2b数组放config.providerConfigRules.providerRules；FZ2c同字段为 `{"entry":<规则对象>}`。
- 只投影providerId，缺时id、双字段矛盾拒绝；不投影access/api/baseUrl/凭据。源码尚未证明其他模型目录字段，首版模型由全部已有Agent的provider/model引用自动去重，不把provider清单虚称全部模型。
- 无role时按已有宿主前缀建议：omz-planner/openspec-planner→planner，omz-reviewer/openspec-reviewer→reviewer，omz-executor/openspec-executor→executor，omz-deep→deep，omz-junior→executor/deep，openspec-executor另建议deep；前缀须完整词或后接“-”，roleSource=host-convention，仅候选适配建议。
- tools支持行内数组与YAML列表，仅保留工具名：Write/Edit→declaredAccess=write-capable；否则有Bash→shell-capable；仅Read/只读工具→read-declared；缺失/空/未知工具→unknown。全部只是声明，不据此证明sandbox；角色建议不推导权限/能力/注册。
- 混合JSON默认不打开；--allow-metadata-projection才内存解析并即时白名单投影，凭据可能进入原始内存、不能保证GC清零；不输出/复制/使用凭据，不回显原始异常。使用合成fixture验证，不把投影称流式。
- manifest来源强制adapter=generic-manifest、assurance=declared；source标签也不能冒充宿主确认。拒绝zcode/local-metadata/host-attested/高权限运行字段，不因转Inventory升级来源。仅补本地缺失字段或动态模型，不要求重抄已发现整库。
- 发现边界必须点名：根/agents目录不存在或无权限、空库、文件不可读/过大、无/坏/重复frontmatter字段、重复name/别名/NFC冲突、缺或格式坏model、孤立provider、三形态混合结构损坏/未知、显式root隔离、符号链接/Windows重解析点越界、中文/UNC/空格/大小写路径别名、未知tools/无roles、动态未落盘模型。
- 独立坏Agent隔离诊断继续扫描；根不可读/JSON损坏等输入源错误返回5/2，不以空成功隐藏；未知结构返回5并附已有安全结果；缺混合配置/未启投影为警告，仍输出Agent库存。扫描按允许根、单文件上限1MiB、frontmatter64KiB、总文件数10000；超限返回5，不宣称完整库存。

## 3. 冻结契约与元数据/实权分离
- 所有文档kind/schemaVersion=1，未知字段/版本、重复键、非法引用拒绝；A公共parseDocument(text)、validate(kind,value)、canonicalBytes(value)。role=planner|executor|deep|reviewer；未知null；id非空NFC字符串，hash小写SHA-256，分数整数0..5。
- Manifest/Inventory={kind:manifest|inventory,schemaVersion,sources:[{id,adapter:zcode|generic-manifest,version,label}],models:[Model],agents:[Agent],pools:[Pool],evidence:[Evidence],diagnostics:[Diagnostic]}；manifest仅generic-manifest/declared；Inventory的local-metadata仅B自动发现产生，也不能成为H实权依据。
- Model={id,providerId,modelId,poolRef:null|id,family:null|string,capability:null|整数,cost:null|整数,capacity:null|整数,evidenceRefs:[id]}；Agent={id,name,modelRef:null|id,roles:[role],roleSource:explicit|host-convention|policy|unknown,tools:[string],declaredAccess:write-capable|shell-capable|read-declared|unknown,evidenceRefs:[id]}。
- Pool={id,grants:[{effect:allow|deny,roles:[role],modelRefs:[id],evidenceRefs:[id]}]}；deny优先、未匹配unknown、空范围不代表全部。Evidence={id,sourceRef,subjectRef,assertion:identity|role|pool|authorization|capability|cost|capacity|family|tools,valueHash,assurance:declared|local-metadata}。
- Policy={kind:policy,schemaVersion,minimum:{每角色:整数},plannerCostLimit:整数,bindings:[{role,modelRef,agentRef}],roleOverrides:[{agentRef,roles:[role]}],poolExceptions:[{poolRef,roles:[role],modelRefs:[id],evidenceRef}]}；默认minimum=1/成本上限3/其他空，不预置作者特批。
- Policy只调整排序/候选过滤/共享元数据，不能授OS权限、企业账号访问、真实pool豁免、sandbox或验收权；工蜂改Policy即使生成“合格Plan”，H仍须以受保护的用户批准副本及宿主实际授权复核，不能导入worker的allow作为授权。
- 同角色/模型多Agent需唯一绑定，歧义AMBIGUOUS_IDENTITY；矛盾/重复/错modelRef绑定BINDING_CONFLICT。绑定/roleOverrides只影响建议，不证明可执行/只读。
- Plan={kind:plan,schemaVersion,algorithmVersion:1,inventoryHash,policyHash,chainId,tiers:{每角色:[{modelRef,agentRef,poolRef}]},staticEligible:boolean,degraded:boolean,poolCompliant:boolean,distinctPrimaryPools,missingPools,excluded:[Diagnostic]}；staticEligible仅元数据完整与排序约束满足，不代表已核准/可派发。
- Advisory={kind:advisory,schemaVersion,role,candidate:null|{tier,agentRef,modelRef,poolRef},dispatchable:false,reviewerAcceptance:unavailable,health:unverified|passed|failed,diagnostics:[Diagnostic]}；CLI不得输出H核准票据/可重用授权对象。
- Diagnostic={code,severity:info|warning|error,subjectRef:null|id,field:null|schema字段路径}；无自由文本/原始异常/账号/绝对路径/响应。白名单与不回显原文为主边界，哨兵只是样本回归，不保证识别任意伪装密码。
- B discover({root,allowMetadataProjection},io)→Inventory、importManifest(value)→Inventory；C generate(inventory,policy,legacy?)→Plan；D advise(inventory,policy,plan,role)→Advisory为纯建议函数，任何数据/返回值都不是派发能力。

## 4. 静态排序与两池降级
- 自动库存缺pool/授权/能力/family则保留并逐项提示补差异，不凭名字猜；不因权限未知丢整个已发现模型，Agent仅声明角色/工具可成为带缺口候选，但staticEligible=false直至必要元数据齐全。
- capability高、cost低、capacity高；Planner/Deep/Reviewer序位=(capability降,cost升,capacity降)，Executor=(capacity降,cost升,capability降)；Planner cost未知/超上限不能满足控耗，其余未知cost/capacity排后。
- ID大小写敏感、NFC冲突拒绝，同分NFC后无符号UTF-8字节序，不用localeCompare/目录顺序；路径realpath/文件身份去重，Windows盘符/分隔符等价不能合并模型ID；Plan不含路径/时钟/探测结果。
- 首选四角色组合先最大化独立池数，再按Planner→Executor→Deep→Reviewer序位决胜；每角色全链按poolRef去重，同池只留该角色最优模型；provider≠pool。未知pool不能假作独立池。
- 四池不足degraded=true，missingPools=4-独立首选池数，poolCompliant=false；共享需元数据精确角色×模型豁免才能staticEligible，H另独立核准真实授权/共享范围；非同源不能豁免。
- W1 Windows个人P/企业E未授权：仅P有效、缺口3，E仅executor/model-x授权不扩范围，deny优先。W2 P承载Planner/Reviewer异族、E承载Executor/Deep第三族，两池均授权与精确共享例外齐全可staticEligible=true、缺口2但不标四池合规；H保护副本批准后有真实派发正向路径。
- 生成时Reviewer排除所有Planner/Executor/Deep可达档族系并集，空差集NO_INDEPENDENT_REVIEWER；运行时H再排除所有实际执行（包括非四角色）族系，不能靠生成时四角色集合代替实际集合。
- 已有链仅显式导入，以roleTiers统一旧planner/reviewer对象及executor_pool/deep_pool数组，按库存交集保留原次序，不扩库存/授权；无链直接生成，运行中不能重新生成排序。

## 5. P公开CLI：永远advisory（拟建）
- `node scripts/local_routing.mjs discover --adapter zcode [--root <dir>] [--allow-metadata-projection]`；或 `discover --adapter manifest --input <json>`；generate `--inventory <json> [--policy <json>] [--existing-chain <json>]`；validate `--inventory <json> --policy <json> --plan <json> [--require-static-eligible]`。
- resolve `--role <role> --inventory <json> --policy <json> --plan <json> [--probe --allow-network --probe-config <json>]`；无context/confirm-host-context/授权flag。`--require-reviewer-check`仅返回3/INDEPENDENT_REVIEW_UNAVAILABLE，不能用任意JSON开启；伪造高权限参数退出2。
- 默认无网络/用户配置写入/Agent物化，输出stdout；--out只创建新普通文件不跟随链接。公开probe只验证候选通道，不授权执行、不导入其结果为H健康证明；失败/耗尽candidate=null、dispatchable=false，成功仍false。
- Result={kind:result,schemaVersion:1,ok:boolean,data:null|Inventory|Plan|Advisory,attempts:[Attempt],diagnostics:[Diagnostic]}；Attempt={role,tier:非负整数,outcome:success|model-failed|pool-failed|auth-failed|timeout|cancelled}。stderr仅固定诊断；报告0不意味着验收或授权。
- CLI退出2={INVALID_ARGUMENT,INVALID_SCHEMA,UNSUPPORTED_VERSION,AMBIGUOUS_IDENTITY,BINDING_CONFLICT}；3={STATIC_REQUIREMENT_FAILED,INDEPENDENT_REVIEW_UNAVAILABLE}；4={CHAIN_EXHAUSTED,PROBE_BUDGET_EXHAUSTED}；5={IO_FAILED,UNSUPPORTED_SOURCE_VERSION,PATH_OUTSIDE_ROOT,DISCOVERY_LIMIT_EXCEEDED}；0=有效建议/库存/静态校验报告。
- 报告原因code另有AUTH_DENIED/AUTH_UNKNOWN/POOL_UNKNOWN/CAPABILITY_UNKNOWN/FAMILY_UNKNOWN/POOL_EXCEPTION_REQUIRED/NO_INDEPENDENT_REVIEWER/AGENT_METADATA_INVALID/METADATA_PROJECTION_REQUIRED/METADATA_MISSING/SAME_POOL_REDUNDANT/PROBE_MODEL_FAILED/PROBE_POOL_FAILED。按阻断目标赋severity，code/field不拼接用户值。
- ProbeConfig={kind:probe-config,schemaVersion:1,targets:[{providerId,baseUrl,credentialEnv:null|string}],timeoutMs:整数1..20000,maxAttempts:整数1..32,maxOutputTokens:整数1..128}；三参数须齐全，环境凭据仅进程内授权头使用，不落盘/参数/日志，不读混合配置密码。
- 显式OpenAI chat-completions，冻结原modelId、单条“ok”、stream=false、max_tokens上限；HTTPS或测试loopback HTTP、禁URL用户信息/query/fragment/redirect；每档1次、响应≤64KiB、2xx且有效choices.message文本才passed。
- 429/超时/5xx/其他4xx/无效2xx按模型失败顺延，401/403按池跳过；固定单条Plan内向后，不改排序，预算/末档耗尽退出4。规范JSON UTF-8/LF、NFC、整数、键UTF-8排序，集合排序、tiers/attempts保持规定顺序，摘要SHA-256。

## 6. H可信宿主侧：独立控制面核准并直接派发
- 非公开CLI子命令、非worker可调服务。D提供 `createHostRouter(hostPort)→{dispatchNext(role)}` 供编排器在保护进程加载；hostPort是宿主原有权限下持有的对象/闭包，不从JSON/环境flag反序列化，worker导入同模块/自建fakePort只能影响自己的进程，不能得到真实宿主spawn能力。
- hostPort最小接口：`readSnapshot(role)→HostSnapshot`、`probe(candidate,limits)→{health:passed|failed,outcome:Attempt.outcome}`、`spawn(candidate,scope,expectedRevision)→{invocationId}`；spawn须宿主原子重核revision、批准范围、健康结果与角色sandbox后执行；无能力/失败则返回blocked，不发可转交授权token。
- HostSnapshot={schemaVersion:1,runId,revision:非负整数,approvedInventory:Inventory,approvedPolicy:Policy,approvedPlan:Plan,frozenHashes:{inventory,policy,plan},chainId,requestedScope:{taskId,artifactHash:null|hash,allowedPaths:[string],specApproval:null|id},coverage:complete|partial|unknown,quiescent:boolean,executions:[Actual],attempts:[Attempt],registrations:[Registration],authority:Authority,probeLimits:{timeoutMs,maxAttempts,maxOutputTokens}}。
- Actual={invocationId,parentId:null|string,roleLabel:null|string,agentId:null|string,providerId:null|string,modelId:null|string,poolId:null|string,family:null|string,status:started|succeeded|failed|cancelled|unknown}；包含所有实际参与者，不限四角色/当前Plan：辅助Agent、自定义角色、Planner、子调用、回退、失败/取消均纳入；不因roleLabel陌生过滤，模型/族系/父引用不可唯一识别即blocked。
- Registration={agentRef,providerId,modelId,registered:boolean,effectivePermissions:artifact-write|workspace-write|read-only,sandbox:planner-scoped|workspace-scoped|read-only}；Authority={grants:[{poolRef,modelRef,roles:[role],scopeTaskId,effect:allow|deny}],poolExceptions:[{poolRef,modelRefs:[id],roles:[role]}],networkAllowed:boolean,controlPlaneIsolated:boolean}；Authority与注册由宿主权限系统提供，不取自worker的Policy/Evidence。
- HostSnapshot必须由宿主从保护的批准副本、当前原生调度记录、实际注册/OS沙箱实时装配，不能直接接收worker上传JSON；hash/引用校验仍须做，但hash不是授权。外部/非四角色模型若身份与family可由宿主可靠解析可参与独立性排除，不要求伪装四角色；未知阻断所有后续受控派发。
- 隔离要求：宿主进程的批准文件/IPC/环境凭据/spawn对象不能被worker读写/调用，worker无同等OS控制权；没有这种现成控制面则H不可用，返回HOST_CONTROL_UNAVAILABLE，只P，不为接入而造新鉴权平台。原生未覆盖/外部漏记不能由技能证明，coverage非complete时不得宣称独立验收。
- Planner初始：允许executions空、artifactHash/specApproval空；须冻结合格Plan、有后续非同源Reviewer、初始授权task/工件路径、真实注册与planner-scoped有效权限、控制面完整覆盖且无未识别调用、实探passed；不能要求尚不存在的规划审查结果才能起步。
- Executor/Deep：在共同门槛外须当前task的宿主批准specApproval与workspace-scoped/allowedPaths实际写权限，全部既往/活动调用已识别、该模型加入后仍存在独立Reviewer；不得自行批准规范或扩大路径。
- Reviewer：须artifactHash与specApproval绑定待审产物、coverage=complete、quiescent=true、所有调用已终止（失败/取消也计入，started/unknown阻断）、parent闭包完整；排除全部Actual族系，包括非四角色；registered/read-only真实sandbox、实探passed才允许宿主派发审查。派发资格不是审查通过结论。
- 共同禁止：candidate=null、授权/能力缺失、隔离不可用、实探failed/unverified、无合法法官/只读sandbox、snapshot不一致均不得调用spawn。可信宿主返回 HostOutcome={schemaVersion:1,status:dispatched|blocked|exhausted,invocationId:null|string,role,tier:null|整数,reason:null|固定code}；只是执行回执，无公开可重用dispatchable=true凭证。
- H reason固定={HOST_CONTROL_UNAVAILABLE,HOST_EVIDENCE_INCOMPLETE,HOST_IDENTITY_UNKNOWN,HOST_PERMISSION_DENIED,HOST_SCOPE_UNAPPROVED,HOST_PLAN_MISMATCH,HOST_REVIEWER_UNAVAILABLE,HOST_PROBE_FAILED,HOST_REVISION_CHANGED,CHAIN_EXHAUSTED,PROBE_BUDGET_EXHAUSTED}；H不走CLI退出码，接口异常统一blocked且不spawn。
- 固定链：run冻结hash/chain，宿主保留本run的attempts；每角色初始#0，success保持，失败仅顺延/池失败跳池，重放检测回跳/未经解释跳跃；配置变化停报，新run才换链，不在技能造长期账本。Reviewer末档耗尽同样exhausted，绝不找链外法官。
- 本地假宿主正向：测试父进程持有保护批准副本/内存调度记录/loopback假probe/可计数spawn闭包，worker子进程仅有公开CLI和独立临时目录，无控制面IPC或句柄。依次Planner初始→宿主记录产出并批准spec→Executor/Deep→静止产物→异族Reviewer，验证真实spawn回执与身份；测试不证明真实ZCode已隔离接入。

## 7. 所有权、标准node:test与独立门禁（均拟建）
| 模块 | 唯一文件所有权 | 门禁命令 |
|---|---|---|
| A契约 | `scripts/lib/routing_contract.mjs`, `tests/routing-contract.test.mjs` | `node --test tests/routing-contract.test.mjs`，公共函数 |
| B发现 | `scripts/lib/discovery.mjs`, `scripts/lib/adapters/{zcode,manifest}.mjs`, `tests/routing-discovery.test.mjs` | `node --test tests/routing-discovery.test.mjs`，公共函数/合成目录 |
| C排序 | `scripts/lib/static_ranking.mjs`, `tests/routing-ranking.test.mjs` | `node --test tests/routing-ranking.test.mjs`，公共函数 |
| D两路径边界 | `scripts/lib/reviewer_guard.mjs`, `scripts/lib/host_router.mjs`, `tests/routing-host.test.mjs` | `node --test tests/routing-host.test.mjs`，公共函数/独立假宿主 |
| E CLI/旧工具 | `scripts/local_routing.mjs`, `scripts/resolve_role.{mjs,sh}`, `scripts/lib/{host,families,identity,probe}.mjs`, `scripts/materialize_agents.mjs`, `scripts/{install,verify_benchmarks}.sh`, `scripts/test_{standalone,identity_backfill}.mjs`, `scripts/test_resolve_role.sh`, `tests/routing-cli.test.mjs` | `node --test tests/routing-cli.test.mjs` |
| F E2E/迁移 | `tests/routing-e2e.test.mjs`, `.github/workflows/ci.yml`, `dependencies/*`, `README.md`, `SKILL.md`, `docs/*`, `references/*`, `CONTRIBUTING.md`, `CHANGELOG.md` | `node --test tests/routing-e2e.test.mjs` |
- A冻结后B/C/D/F编写并行；E集成等待B/C/D门禁，F可预写但实际端到端须等E CLI。无自制runner/鉴权/签名。D用注入probe测试，不争写E probe.mjs。
- 每模块均由非实现者独立法官运行本行命令并出书面记录：module、commit/treeHash、法官与全部执行模型/非同源依据、平台/Node、精确命令/退出码、TAP计数/场景ID、缺陷/结论；后续tasks指定记录工件，本轮不创建。F同样须独立门禁，不自签终审。
- node:test退出0、无skip/todo/cancel且预定场景全覆盖才通过；非零包括环境失败均REJECT。E统一roleTiers、删虚构Agent/作者回落表，旧wrapper透传JSON/失败；裸名字模式退出2迁移。
- install默认dry-run、--apply才写、dry-run不mkdir；materialize只草案；verify默认离线，外链显式授权且不进入排序/CI。F修dependencies test:offline的../scripts路径，Node20内置测试无新运行依赖/自动安装；文档必须披露H真实接入是否可用。

## 8. 场景及精确终审清单
- A1字段/引用/重复键/版本/golden；A2manifest source伪装与Policy实权边界。B1 FZ1/FZ2三结构自动库存；B2第2节全部边界逐fixture登记，不以“其他”代替；B3 tools两写法/Write/Edit/Bash-only/未知/空、角色建议非权限；B4root完全替换、动态缺口、凭据哨兵与文件访问审计。
- C1四池/全链同池去重；C2 W1授权范围与deny；C3 W2共池正向静态可用；C4绑定冲突/无Agent/未知字段；C5非ASCII/NFC/输入逆序跨OS字节一致；C6无独立法官拒绝。
- D1工蜂伪造Context/confirm flag/Policy grants/manifest来源/注册/health，或自行导入D构造hostPort，均不能增加保护父宿主spawn计数，不能拿到控制面能力；无真实隔离返回HOST_CONTROL_UNAVAILABLE。
- D2假宿主完整Planner初始、规范批准后Executor/Deep、Reviewer正向全部实际spawn；D3辅助/自定义role/失败取消模型全族系排除，未识别身份/漏父/partial覆盖/started/unknown/无artifact阻断Reviewer；D4只读声明+Bash不等于sandbox，越scope拒绝。
- D5probe failed/unverified/无candidate必spawn计数0，success才可派发；D6冻结链顺延/池跳过/回跳/hash/变更revision/Reviewer耗尽；revision变化即使此前probe成功也不能spawn。
- E1 CLI无高权参数，伪造JSON/flag退出2或3且始终dispatchable=false；E2公开loopback实探429→后档、401跳池、超时/预算/错误200/redirect/响应过大，无候选及失败不留健康候选；E3默认外连0、不泄漏凭据/响应、旧键/wrapper回归。
- F1自动发现→仅补缺口→生成→静态校验→公开候选→隔离假宿主取保护批准副本→完整D2正向；F2另一个worker进程伪造全部数据/flag/调用D，父控制面不授权不spawn，不得仅断言CLI某字段false；F3两池正向/未授权企业池拒绝、无H只advisory/无法独立验收、默认副作用0/文档依赖迁移（shell场景Ubuntu）。
- 终审命令1（Ubuntu/Windows Node20仓库根）：`node --test tests/routing-contract.test.mjs tests/routing-discovery.test.mjs tests/routing-ranking.test.mjs tests/routing-host.test.mjs tests/routing-cli.test.mjs tests/routing-e2e.test.mjs`。
- 终审命令2/3（两平台）：`node scripts/test_standalone.mjs`；`node scripts/test_identity_backfill.mjs`；命令4（Ubuntu）：`bash scripts/test_resolve_role.sh --offline`，不止bash -n；Windows shell项明确不适用，JS必测不跳过。
- CI显式同清单、外网禁止，仅合成fixture/loopback假上游、临时HOME/独立worker目录；终审核对A–F六份书面记录、全部适用命令0/场景无遗漏、源码diff/树哈希、两平台CI、文档迁移、未答矛盾0；缺任一REJECT。真机H支持须另附现成控制面隔离证据，没有就仅交付P与假宿主参考验收，不标真实独立验收能力。

## 9. GRILL-ME十项与v4准入
| # | 证据/范围 | 答案与待决 |
|---|---|---|
| 1真值 | E1–E4，第3/6节 | 静态元数据≠实权，H使用保护批准副本及宿主Authority，CLI文件无授权能力 |
| 2覆盖 | E3/E5，第2/8节 | 自动覆盖落盘Agent引用/已知provider结构，动态缺口明确；fixture通过数/登记数计覆盖 |
| 3漏报 | 第2节 | 所有边界逐项诊断，只补缺失信息，不手抄整库、不静默空成功 |
| 4误报 | 第2/4节 | tools≠sandbox、provider≠pool、路径等价≠模型ID等价 |
| 5歧义 | E2，第3/4节 | 身份唯一/绑定冲突拒绝，同分UTF-8确定 |
| 6失败 | 第5/6节 | 无H仅建议，失败probe/无候选不派发，Reviewer耗尽不换链 |
| 7确定性 | 第4/5节 | 同规范输入Plan字节一致，宿主状态与probe不作跨时不变承诺 |
| 8兼容 | E7，第7/8节 | 旧键合法回归保留，裸名字/隐式网络/作者路径破坏性迁移披露 |
| 9越权 | E5，第5/6节 | worker JSON/flag/Policy不能授权，宿主能力隔离；不承诺技能控制原生spawn |
| 10可测 | 第7/8节 | A–F标准node:test及独立书面门禁、D/F跨进程伪造攻击与正向派发 |
- v4删除公开CLI高权Context确认/条件授权，限定P/H两路径；不造签名/鉴权/长期账本。真实控制面未证实即报告H不可用；本轮门禁未运行，不自签通过。
- 待决仅v4独立复审、用户后续正式物料批准、真实本机发现/探活/宿主接入授权与证据；review_required=true，未经复审通过与用户批准不施工。
