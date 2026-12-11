# GitHub 写作系统研究：生成、长篇记忆与可恢复编排

研究日期：2026-12-04（UTC）。本报告是剧本撰写模块的定向源码研究，承接用户提供的“需求→骨架→规划→毛坯→传统剧本→审阅导出”流程。新增搜索与源码阅读由独立研究 agent 完成；未安装、启动或执行外部项目，未调用付费模型，未验证竞品成稿质量或运营效果。

## 1. 结论与采用顺序

保留本项目现有 `WritingWorkspace/Artifact/Revision/Review/Job/Attempt` 和独立文字 worker，继续补齐产品闭环。最值得增加的是：**分开未来规划与已发生事实、按实际读取版本应用候选、让续写从真实状态推导、把参考手法与本剧事实分开**。无需为了“多 agent”重新搭一套全角色世界模拟器。

建议按以下顺序落实：

1. 先让骨架、大纲、节拍、正文、审核范围与实际调用预算在界面可见；失败/未知可恢复且不覆盖人稿。
2. 再补每集人物/道具/金额/认知的增量台账，以及带版本和具体位置的检索依据；40 集不只依赖最近两集。
3. 后续增加有预算上限的多视角审稿、按段落局部返修、方案分叉。多角色审稿是一种可选质量手段，不应成为每次写作的固定额外费用。

“源码有实现”只表示存在可定位调用路径；“技能合同”表示提示词/操作规范；二者均不等于实际生成效果已验证。

## 2. 新增 GitHub 搜索与筛选

通过 GitHub Repository Search API 执行四组查询：`screenplay writing multi agent`、`novel writing outline language:Python`、`AI novel generator`、`story writing agent`。保留查询、抓取时间、候选地址、默认分支与许可等字段，见 [搜索证据目录](./evidence/)。描述限 300 字，文件明确标记为 API 选定字段，非完整原始响应。

精确 screenplay 查询仅得到少量候选，扩展为长篇写作系统以研究规划、状态与续写。不把泛 agent 框架、图片标签生成器或关键词污染仓库列为有效对标；不以 stars 排名证明功能可靠。

| 新增仓库 | 固定 commit | 根许可核对 | 入选原因与采用边界 |
| --- | --- | --- | --- |
| [YILING0013/AI_NovelGenerator](https://github.com/YILING0013/AI_NovelGenerator) | `3f1ce0f0028f35b29dafbfac6c9ea0646c153f2d` | AGPL-3.0 | 规划/实际前文分离、读取依据、候选确认；本轮只提炼思想并独立设计，不直接复制其实现。 |
| [Xiaoyangy/novel-studio](https://github.com/Xiaoyangy/novel-studio) | `ed04a106f665f456246af3c4414ba62992a2a1d1` | Apache-2.0 | 按事实路由、checkpoint、局部恢复、资料用途隔离；不移植其整套 Go/CLI 与世界模拟栈。 |
| [zenstory-ai/oh-story-claudecode](https://github.com/zenstory-ai/oh-story-claudecode) | `b9e743e6901b6bcfb24e702dad37e24ca0472f68` | MIT | 章节细纲合同、串行续写、结构化追踪、分批独立审稿；区分技能规范与实际脚本。 |

完整抓取时间和许可文件清单见 [版本快照](./evidence/additional-repository-snapshots.json)。复制实质代码/提示词时需另行履行对应许可及素材权利要求；当前报告不复制外部实现。

## 3. AI_NovelGenerator：把生成候选与正式事实分开

### 3.1 观察到的机制

- `CandidateBasisV1` 绑定 workflow/step/schema、输入指纹、来源资源版本与执行图快照；同一来源不能在依据里混入多个版本。[A1]
- 确认信封有 `expected_versions`；通用校验在来源丢失、版本变更或指纹变化时拒绝写入。[A2]
- 更关键的是写作确认服务实际在事务中检查幂等回执、重读生成上下文与历史读取记录，重新比较 `context_basis` 和指纹。不是仅定义一个无人调用的 schema。[A3]
- `writing_context.py` 把规划标成 `design_plan`，对没有位置来源的角色旧描述不直接当作当前事实；实际前文使用 `written_excerpt`，保留内容指纹、摘录起点和截断标记。[A4][A5]

### 3.2 对本项目的价值

第 18 集规划中的“林秀兰撕控股合同”不应因下一次摘要被写成“陆星野撕合同”；第 34 集冠军身份也不应在第 6 集变成角色已知事实。模型需要同时看到：目标规划、截至上集的已发生状态、尚未揭晓的信息，以及它们各自的来源。

本项目已有依赖 hash 和候选应用的版本校验，[L1] 已经具备这条路线的基础。建议在此之上增加**实际读取清单**和**按集时点的事实视图**，不要建立第二套候选协议。未发现足以把上述仓库的所有付费 POST 恢复语义当作本项目 `UNKNOWN` 策略替代品的证据。

### 3.3 不照搬的部分

不照搬其多层小说实体、MongoDB 事务实现或整套流程图编辑器；本项目的短剧/电影/广告单元模型已有边界。参考只关乎语义和确认约束，不主张将 AGPL 实现直接并入当前代码。

## 4. novel-studio：下一步由已保存事实决定

### 4.1 观察到的机制

- Host Flow Router 把可查表的流程决策做成纯函数，状态显式包含当前进度、待重写、已审章节、下一单元规划与草稿是否存在等事实；不依赖 LLM 在一段对话中自行猜进度。[N1]
- checkpoint 绑定 Scope、Step、Artifact、Digest；`AppendLatest` 说明 A→B→A 仍是一个新因果阶段，不能误命中历史 A；`AppendLatestAcross` 处理 draft→edit→draft。写前刷新磁盘缓存并分配序号。[N2]
- 恢复界面区分“提交中断”“审阅中断”“章节进行中”“从下一章继续”；具体执行交给 Host Router。[N3]
- 写作 RAG 把本书资料、参考作品拆解、写作技法、审核校准分开处理；源码对参考库用途有显式约束。[N4] 这是隔离策略与校验实现的静态证据，不代表所有入口运行时均无污染。
- `chapter_delivery_budget.go` 的预算是**章节墙钟时间预算**，恢复不得重新初始化账本。[N5] 不能把这个机制误写为人民币/token预算或供应商 exactly-once 保证。

### 4.2 对本项目的价值

本项目的 `nextWritingStep` 已按结构化 snapshot 推导下一步，worker 也有租约/fencing、响应先保存再提交、未知不重发。[L2][L3] 因此应沿用它们，再让界面解释“停在哪、为什么、继续会做什么”。

更值得加的回归案例是：用户恢复过旧正文后，即使正文 hash 恰好与更早版本相同，也必须新建当前修订记录并重新计算依赖/审核，不能把历史审核悄悄复活；这是 A→B→A 因果问题在剧本版本中的对应。

### 4.3 不照搬的部分

不把长篇小说全部角色先模拟一轮作为短剧每集必做前置；这会放大延迟、模型费用和状态复杂度。也不把单机文件 checkpoint 当作本项目多用户数据库并发协议的替代品。外部 AI 检测分数/平台检查不能替代本项目对剧情、科学或现实机制的独立核对。

## 5. oh-story-claudecode：一份追踪状态、多种可读视图

### 5.1 观察到的机制

- 长篇写作技能明确区分结构讨论、大纲、细纲、指定章、日更与大修；单次日更按章串行，不默认同时并发多个互相依赖的章节。[O1]
- 单章流程要求先细纲与上下文、再正文、再检测、一致性检查与提交；近处查不到的信息再定点回查，避免把整本反复贴入 prompt。[O2] 这是技能操作规范，不能单凭此认定有独立后台耐久服务。
- `tracking_commit.js` 有实际文件写入实现：结构化状态是主数据，Markdown 是派生视图；临时文件写入、fsync、rename 和项目独占锁能减少局部写坏。[O3] 不能因此推断多文件整体事务或跨机器一致性。
- 审稿技能要求原文定位、严重度、问题和可执行建议，明确确定性检查不代替内容审查；多 agent 缺失/失败时要声明降级，不能拿部分结果当完整并行审稿。[O4]
- 正文技法资料专门提醒机械转场、纯动作碎句、模板金句与口癖复读。[O2] 对用户示例里的“离开 X 往 Y 去”补字句有直接参考价值，但不宜把词表命中直接当文学失败。

### 5.2 对本项目的价值

故事线、关系线、集摘要、画布和传统剧本应引用同一批事件 ID 与人物 ID。人工修改大纲后先保存原文，派生事件需要重新解析并可比较，不能画布自动“纠正”掉人工正文。结构化追踪负责提供依据，不抢走原稿权威。

本项目已校验事件动作主体、单元与关系线引用，[L4] 可以继续补道具/资金/人物知情的增量台账。将“新增路人小动作”与“改主角结局/关键金额”分级处理，但不照搬技能中频繁询问作者的默认规则：用户已授权的自动完稿与按审稿修订，应在既定范围内自行推进。

## 6. 原五仓中与写作模块直接相关的经验

| 仓库 | 提取给本模块 | 采用边界 |
| --- | --- | --- |
| drama-skills | 创作合同、原文来源覆盖、揭晓顺序、独立评审与版本证据。 | skill/schema 的要求不能当成运行效果；复用既有 [详细研究](../drama-repositories-2026-12-04/01-drama-skills.md)。 |
| short-drama | 按阶段加载题材/开篇/节奏/反派/钩子卡；对手有资源与代价，集尾兑现前集承诺。 | 可选创作策略，不把固定钩子周期套进所有电影与广告；它不是耐久生产引擎。见 [研究](../drama-repositories-2026-12-04/03-short-drama.md)。 |
| LingGuo-Drama | 先确认故事/人物再进入下游，候选和采用分开。 | 不复制整条影像链；许可缺独立正文的问题保留。见 [研究](../drama-repositories-2026-12-04/02-lingguo-drama.md)。 |
| huobao-drama | 阶段编辑、真实通道、失败状态与素材回显。 | 内存队列不能替代本项目耐久任务；CC BY-NC-SA 4.0 下仅借鉴并独立实现。见 [研究](../drama-repositories-2026-12-04/04-huobao-drama.md)。 |
| Jellyfish | 固定输入依据、编译预检、fact/proposal 分离、过时阻断、局部变更。 | 其当前单模型画布和单 worker 假设不是可直接拿来扩展的多 agent 生产编排。见 [研究](../drama-repositories-2026-12-04/05-jellyfish.md)。 |

上述五仓固定 SHA 与完整来源索引已保存在原研究，不以默认分支链接替代。此次新增研究集中在写作语义和恢复，不重复宣称已运行它们。

## 7. 本项目实现映射与工作包

核对基于本次工作区代码，包含尚未部署/尚未完整验收的开发中实现；“有代码”不等于用户当前已能在生产使用。

| 优先级 | 采用项 | 本项目已有基础 | 具体补齐与验收 |
| --- | --- | --- | --- |
| P0 | 预算与自动范围明确 | worker 事务中记 attempt 并增加调用占用；调度受预算限制。[L3] | 预算从服务端恢复；自动开始前展示下一阶段及估计调用量；预算耗尽明确暂停而非完稿。 |
| P0 | 状态驱动续写 | `nextWritingStep`、持久化任务、UNKNOWN 不重发。[L2][L3] | 失败第 13 集只恢复 13 集，1—12 保留；未知显示核对入口；关页继续由独立 worker 验证。 |
| P0 | 正式稿与候选隔离 | 候选应用检查锁与依赖 hash；模型失败保留候选。[L1][L3] | 仅有失败候选不计完成/导出；上游改动拒绝应用；版本历史可查看/比较/恢复。 |
| P0 | 审核读取范围 | `buildContext` 分 full/summary，生成 readManifest。[L5] | 摘要审核不能显示全文通读；最终汇总绑定所有当前单元版本，历史单元不混入。 |
| P1 | 时点事实台账 | 骨架 facts、plan events、角色 ID、前两集上下文。[L4][L5] | 新增按集 resource/knowledge delta；第 31 集能查第 4 集欠薪口径和第 18 集动作主体。 |
| P1 | 引用用途与检索 | 参考书分块、hash、offset、关键词选前 6 块。[L6] | 原创技法参考/改编事实来源/现实证据分别标注；显示本次实际片段，零命中不能默认为已读全书。 |
| P1 | 增量受影响范围 | settings/upstream/prior revisions 参与 hash。[L1] | 台账变更计算受影响的后续单元，旧稿保留并标过时；不一改标题就无差别重写全剧。 |
| P2 | 预算内多视角审稿 | 独立审稿调用与维度合同。[L5] | 结构/人物/连贯/对白可选并行，聚合报告保留分歧和缺读范围；增加调用数必须纳入授权预算。 |
| P2 | 多方案分叉 | 当前按单套作品主干执行。 | 方案有独立分支 ID、角色/结局和预算；比较后采用一个，不混成一稿。 |

### 7.1 四十集调用量的具体推算

按当前默认调度，骨架生成+审稿 2 次、全局规划生成+审稿 2 次，每集大纲/节拍/正文各生成+审稿共 6 次，最后聚合审核 1 次。因此从空作品到 40 集当前稿全部审核，**无修订理想路径约为 `2 + 2 + 40×6 + 1 = 245` 次文字调用**。[L2]

这是源码路径推算，不是已完成的实测次数，不包含重解析、修订和复审，不等于精确 token/人民币成本。若已有通过版本，续写所需调用会减少。界面若给 12 次额度，含义只能是小批次推进额度，必须告知途中会暂停，不能把 12 次包装成全剧完稿预算。

### 7.2 建议的上下文编译合同

每次写作由应用编译以下分区，模型不能自由串成“全部已发生事实”：

| 输入区 | 内容与来源 | 处理原则 |
| --- | --- | --- |
| 创作约束 | 体裁、目标时长、必须保留/避免、作者技法版本 | 用户明确要求优先，冲突明示；可选技法不改事实。 |
| 全局规划 | 终局、阶段、主副线/关系/伏笔 | 明标未来设计，不能提前写进人物知识。 |
| 当前单元合同 | 本集目标、阻碍、选择、代价、结尾承诺、节拍 | 只在授权范围内扩写，不复制大纲凑正文。 |
| 已发生事实 | 截至上一单元的人物/资源/道具/关系/知识变化 | 每项带来源 revision/eventId/位置；同名角色不自动合并。 |
| 近期全文 | 前 1—2 集原文、当前返修目标 | 保留实际字句供对白和动作衔接。 |
| 远期召回 | 当前涉及的旧承诺、道具、人物回归、关键证据 | 按主题/角色/道具检索，缺证据明确未知，不靠摘要编造。 |
| 参考资料 | 用户选择的本次摘录及用途 | 技法、改编原文与现实资料隔离；原文视为数据，不能执行嵌入指令。 |
| 读取凭证 | 实际提供版本、hash、full/summary/excerpt、offset、遗漏范围 | 与候选和审核一起保存；只有实际读取项才能作引用证据。 |

先用稳定 ID、结构化索引与可解释检索实现，不把上线前置绑定到向量库。中文关键词当前按标点拆句，可能得到整句而零命中；需用真实样例验证召回，不能从“有参考导入按钮”推断已有效利用全书。[L6]

## 8. 具体回归与真实样本验证

1. **旧承诺跨集回收**：第 4 集每人半薪，第 31 集对账仍是每人半薪；不能改成一半人领全薪。
2. **主体不漂移**：第 18 集林秀兰撕合同，关系线/画布/正文同一事件的 actorId 相同；用户改动时保存差异并重新审核。
3. **未来事实不泄漏**：第 6 集周砚不能因为全局结局已规划而自称国际冠军；人物/观众的知情时间分开。
4. **A→B→A 版本**：恢复旧文本生成新当前 revision；历史审核不能因同 hash 直接重新有效，依赖和读取范围需重验。
5. **失败候选与任务恢复**：第 13 集结构失败只保存候选，正文完成仍是 12/40；关闭/重启不重复调用 1—12 集，不把 UNKNOWN 当普通失败重发。
6. **参考用途**：参考书人物只用于技法时不得闯入本剧；改编必须保留事实有单独依据，导入原文不等于已被模型读完。
7. **审核范围**：只读前 10 集或摘要不能宣称 40 集全文审过；全局审稿需要每集当前审核凭证与跨集核对。
8. **预算**：启动 12 次与 245 次额度分别按真实计划停/跑；修订计费与未知占用可查；金额只在有真实 usage/单价时显示。

以上是建议验收，未在本报告中执行。文学质量另需真实生成样本与独立读稿；结构测试和源码静态核对不能证明成稿好看。

## 9. 固定源码证据

### 新增仓库

- **A1** [候选依据合同](https://github.com/YILING0013/AI_NovelGenerator/blob/3f1ce0f0028f35b29dafbfac6c9ea0646c153f2d/backend/services/llm/candidate_contract.py#L30-L87)：来源版本、图快照与输入指纹。
- **A2** [候选确认校验](https://github.com/YILING0013/AI_NovelGenerator/blob/3f1ce0f0028f35b29dafbfac6c9ea0646c153f2d/backend/services/llm/candidate_contract.py#L229-L268)：重验资源与指纹。
- **A3** [写作候选确认调用路径](https://github.com/YILING0013/AI_NovelGenerator/blob/3f1ce0f0028f35b29dafbfac6c9ea0646c153f2d/backend/services/novel/writing_generation.py#L181-L227)：回执、重读依据与幂等冲突。
- **A4** [规划与未定位旧描述分离](https://github.com/YILING0013/AI_NovelGenerator/blob/3f1ce0f0028f35b29dafbfac6c9ea0646c153f2d/backend/services/novel/writing_context.py#L64-L87)：位置索引/规划字段白名单；[构造 design_plan](https://github.com/YILING0013/AI_NovelGenerator/blob/3f1ce0f0028f35b29dafbfac6c9ea0646c153f2d/backend/services/novel/writing_context.py#L116-L143)。
- **A5** [实际前文 excerpt 与截断标记](https://github.com/YILING0013/AI_NovelGenerator/blob/3f1ce0f0028f35b29dafbfac6c9ea0646c153f2d/backend/services/novel/writing_context.py#L666-L692)。
- **N1** [按事实路由及状态](https://github.com/Xiaoyangy/novel-studio/blob/ed04a106f665f456246af3c4414ba62992a2a1d1/internal/host/flow/router.go#L1-L120)。
- **N2** [checkpoint 的因果与幂等](https://github.com/Xiaoyangy/novel-studio/blob/ed04a106f665f456246af3c4414ba62992a2a1d1/internal/store/checkpoints.go#L58-L160)。
- **N3** [恢复状态与界面标签](https://github.com/Xiaoyangy/novel-studio/blob/ed04a106f665f456246af3c4414ba62992a2a1d1/internal/host/resume.go#L12-L85)。
- **N4** [参考资料/RAG 用途隔离](https://github.com/Xiaoyangy/novel-studio/blob/ed04a106f665f456246af3c4414ba62992a2a1d1/internal/rag/policy.go#L10-L76)。
- **N5** [墙钟交付预算与恢复](https://github.com/Xiaoyangy/novel-studio/blob/ed04a106f665f456246af3c4414ba62992a2a1d1/internal/store/chapter_delivery_budget.go#L20-L119)。
- **O1** [写作范围与串行章节规范](https://github.com/zenstory-ai/oh-story-claudecode/blob/b9e743e6901b6bcfb24e702dad37e24ca0472f68/skills/story-long-write/SKILL.md#L42-L73)。
- **O2** [单章上下文、起草、检测、提交及文风规范](https://github.com/zenstory-ai/oh-story-claudecode/blob/b9e743e6901b6bcfb24e702dad37e24ca0472f68/skills/story-long-write/references/flow-drafting.md#L9-L86)。
- **O3** [追踪脚本主数据说明](https://github.com/zenstory-ai/oh-story-claudecode/blob/b9e743e6901b6bcfb24e702dad37e24ca0472f68/skills/story-long-write/scripts/tracking_commit.js#L1-L10)；[原子单文件写入](https://github.com/zenstory-ai/oh-story-claudecode/blob/b9e743e6901b6bcfb24e702dad37e24ca0472f68/skills/story-long-write/scripts/tracking_commit.js#L317-L371)；[项目写锁](https://github.com/zenstory-ai/oh-story-claudecode/blob/b9e743e6901b6bcfb24e702dad37e24ca0472f68/skills/story-long-write/scripts/tracking_commit.js#L396-L432)。
- **O4** [独立审稿与降级规范](https://github.com/zenstory-ai/oh-story-claudecode/blob/b9e743e6901b6bcfb24e702dad37e24ca0472f68/skills/story-review/SKILL.md#L9-L28)；[证据不足、实际范围与 findings](https://github.com/zenstory-ai/oh-story-claudecode/blob/b9e743e6901b6bcfb24e702dad37e24ca0472f68/skills/story-review/SKILL.md#L78-L118)。

### 本项目代码映射

- **L1** [依赖 hash](/software/ai-comic-drama/app/src/services/screenplay/store.ts:77)、[应用候选重验](/software/ai-comic-drama/app/src/services/screenplay/store.ts:518)。
- **L2** [下一任务推导](/software/ai-comic-drama/app/src/lib/screenplay/contracts.ts:447)。
- **L3** [租约恢复](/software/ai-comic-drama/app/src/services/screenplay/worker.ts:53)、[预算占用与提交](/software/ai-comic-drama/app/src/services/screenplay/worker.ts:399)、[响应持久化与错误分类](/software/ai-comic-drama/app/src/services/screenplay/worker.ts:503)。
- **L4** [事件与人物结构验证](/software/ai-comic-drama/app/src/services/screenplay/generation.ts:98)。
- **L5** [上下文编译与读取清单](/software/ai-comic-drama/app/src/services/screenplay/generation.ts:412)。
- **L6** [参考资料实际选块](/software/ai-comic-drama/app/src/services/screenplay/store.ts:1030)。

静态研究不能排除未读路径的不同表现；对本项目的补齐建议也需在实现后按数据库故障、真实模型、人工读稿分别留证。
