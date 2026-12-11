# 剧本撰写模块：质量、编辑、画布与验收分析

研究日期：2026-12-04。研究对象是用户提供的“40集骨架—规划—节拍—传统剧本”流程与林秀兰样例，以及本项目当前工作树。本文是静态审查和实施建议；本轮没有运行付费模型、部署功能、执行数据库迁移，也没有完成40集文学审阅。代码仍在开发中，行号对应本次工作树，最终验收须固定提交或文件快照。

## 1. 核心判断

参考产品最值得吸收的是**分层成稿、可定位审稿、人工编辑保护、分集续写与下游格式贯通**。参考页显示的85分、10/40、40集画布和模型名称，只能作为交互示例，不能变成本项目的默认通过状态。

本项目已有可复用的质量基础：版本与依赖hash、独立审核调用、实际读稿范围、整对象锁、冲突候选、逐单元耐久任务、TXT/真实OOXML DOCX和审核后制作交接。当前主要不足是事实台账仍偏文本化、事件画布尚不能直接编辑节点、历史版本没有完整用户操作入口，以及真实40集质量/恢复验证尚无本轮证据。应先补齐这些连续性和可核查能力，再增加付费路线图等装饰功能。

“骨架扎实”与“能拍成好剧”是不同结论。审核必须分别回答：材料是否齐、读了哪些版本、发现什么问题、有没有实际修好；最后才能给分。

## 2. 当前实现证据与能力边界

下表中的“有实现”仅表示源码存在，不代表已部署或完整验证。

| 能力 | 当前证据 | 判断与需补齐处 |
| --- | --- | --- |
| 分阶段审核合同 | [contracts.ts](../../../app/src/lib/screenplay/contracts.ts#L333) 定义骨架十维、规划六维、单元六维；[generation.ts](../../../app/src/services/screenplay/generation.ts#L520) 合并独立模型意见与确定性检查 | 有实现。骨架十维不能直接套正文；电影/广告也须按适用性解释维度。 |
| 真实评分与未知 | [generation.ts](../../../app/src/services/screenplay/generation.ts#L528) 检查证据、目标稿引用、必评项；骨架对白强制不适用；[WritingReviewPanel.tsx](../../../app/src/components/screenplay/WritingReviewPanel.tsx#L24) 展示已评维度分母 | 有实现。不把9维72分归一化成80/100；严重问题不能靠平均分冲掉。证据存在于文本不等于推理正确，仍需语义复核。 |
| 审核读取范围 | [generation.ts](../../../app/src/services/screenplay/generation.ts#L446) 构造完整稿/摘要范围；[WritingReviewPanel.tsx](../../../app/src/components/screenplay/WritingReviewPanel.tsx#L131) 展示manifest | 有实现。全局终审读取各集事件/道具/审核摘要，不能宣传重新通读40集原文。现有manifest主要是revision/hash/scope，缺少更细的句段offset及参考书阅读范围统一展示。 |
| 主线结局及事件对齐 | [generation.ts](../../../app/src/services/screenplay/generation.ts#L98) 检查actorId、unitKey及事件唯一性；[generation.ts](../../../app/src/services/screenplay/generation.ts#L153) 检查规划覆盖、故事线和关系事件 | 有实现。引用一致性可确定性检查，人物选择是否有代价、主线是否真实闭合仍需读稿。不能用“副线写到了冠军”替代女主主线终局。 |
| 人物与事实台账 | [contracts.ts](../../../app/src/lib/screenplay/contracts.ts#L158) 有稳定人物ID/别名与facts；[contracts.ts](../../../app/src/lib/screenplay/contracts.ts#L202) 有事件动作主体/对象/结果/道具 | 部分具备。facts是值、单位、建立单元和证据，尚不足以自动演算现金、欠薪、门店数、道具持有人与人物知情变化。不能声称已具备完整时间/资金/认知账本。 |
| 原文编辑保护 | [store.ts](../../../app/src/services/screenplay/store.ts#L494) 保存人工revision、CAS、锁与候选应用；[generation.ts](../../../app/src/services/screenplay/generation.ts#L793) 拒绝parse改变原文 | 有实现。当前锁是骨架/全局规划/某单元稿件的整对象锁，不是任意画布节点锁。parse后继续人工确认结构的差异呈现仍需加强。 |
| 版本与失效传播 | [store.ts](../../../app/src/services/screenplay/store.ts#L77) 计算依赖；[store.ts](../../../app/src/services/screenplay/store.ts#L280) 动态标stale；[store.ts](../../../app/src/services/screenplay/store.ts#L615) 人改后使下游失效 | 有实现。历史revision落盘不等于已有“历史版本浏览/恢复”产品功能；当前主要显示现行稿与一个候选。失效传播偏保守，不能宣传只影响最小必要节点。 |
| 画布 | [WritingStoryCanvas.tsx](../../../app/src/components/screenplay/WritingStoryCanvas.tsx#L17) 有单元、人物筛选、主副线、关系、伏笔视图 | 部分具备，是共享规划数据的卡片视图；单元点击可选择编辑对象。没有自由节点拖拽/新增/连线/事件类型过滤和节点级锁，不能照搬参考页文案。 |
| 完稿统计 | [contracts.ts](../../../app/src/lib/screenplay/contracts.ts#L514) 分开统计正文、已审、确认；[store.ts](../../../app/src/services/screenplay/store.ts#L145) 全剧审核要求各正文进入全局manifest | 有实现。当前画布用artifact存在判断“正文已保存”：[WritingStoryCanvas.tsx](../../../app/src/components/screenplay/WritingStoryCanvas.tsx#L104)，失败候选的虚拟对象可能造成文案误导，应统一使用真实currentRevision及非空正文判断。 |
| 失败/未知与预算 | [worker.ts](../../../app/src/services/screenplay/worker.ts#L399) 提交意图与调用预算；[worker.ts](../../../app/src/services/screenplay/worker.ts#L494) 前置预检；[worker.ts](../../../app/src/services/screenplay/worker.ts#L534) 失败候选和UNKNOWN分流；[store.ts](../../../app/src/services/screenplay/store.ts#L1095) 显式核对未知 | 有实现，仍需针对当前改动重跑真实DB验证。不能把租约过期当可安全重发，不能把unknown记成功或释放后再次消费同一预算。 |
| 导出 | [document.ts](../../../app/src/lib/screenplay/document.ts#L4) 过滤真实现行稿并固定版本清单；[document.ts](../../../app/src/lib/screenplay/document.ts#L85) 生成OOXML ZIP | 有实现，包含草稿状态附录。蓝色台词目前是行级规则，不是完整Word语义样式体系；Word/WPS真实打开、中文、超长段落、场次识别仍需抽检。 |
| 制作交接 | [handoff.ts](../../../app/src/services/screenplay/handoff.ts#L9) 归属、版本/依赖、审核、人工确认、严重问题、2万字/600秒边界与幂等记录 | 有实现。单次交接是一个写作单元；电影有序场组/广告多段组尚不能按设计文档就声称支持。交接创建草稿不是生成图/视频，也不是成片验收。 |

现有用户交互另有两个要补的边界：[WritingWorkspace.tsx](../../../app/src/components/screenplay/WritingWorkspace.tsx#L82) 的预算输入默认12，未直接初始化当前工作区上限；自动完稿检查全局未保存状态，但[单次job入口](../../../app/src/components/screenplay/WritingWorkspace.tsx#L135)没有同样拦截。服务端CAS可防部分覆盖，仍不替代清晰的“先保存/放弃修改”体验。

## 3. 十维审核应该怎样工作

### 3.1 三层职责

1. **确定性检查**：检查规格与单元覆盖、ID/引用、缺失结局节点、节拍时长加总、格式、版本与证据范围。输入不完整应在付费提交意图前拒绝。
2. **独立文本审核**：检查因果、角色能动性、情绪回报、可演动作、对白差异、伏笔和现实机制。调用与起草分开，记录实际模型；同模型分次调用只能称角色/调用分离，不能暗示模型多样性独立。
3. **人工审阅**：决定创作取舍、事实待核与锁定冲突，确认定稿。模型分数不代替用户确认，也不代替专业法律/食品安全核查。

### 3.2 评分规则

| 维度 | 骨架阶段可评依据 | 到正文阶段补审 |
| --- | --- | --- |
| 故事完整性 | 起因、目标、阻碍、选择、高潮、明确结局 | 是否逐集落实，末场是否完整 |
| 人物塑造 | 目标、缺陷、策略与代价 | 人物是否主动行动，配角功能是否过重 |
| 人物弧光 | 初始状态、转折选择、终态 | 成长是否由行动积累而非台词宣布 |
| 节奏 | 阶段变化与冲突升级计划 | 当集动作容量、停顿、反复与跨集承接 |
| 冲突 | 对抗轴、赌注、约束 | 对手手段是否重复，解决是否依赖便利条件 |
| 对白 | 尚无完整对白时不适用 | 可区分说话者、台词有行动目的、不复述画面 |
| 情感 | 具体情绪承诺与兑现节点 | 情绪是否经可见选择和关系变化成立 |
| 商业表达 | 受众假设、题材契约、可传播表达 | 仅评价表达；不能给播放量/爆款概率或编造热度 |
| 创新辨识 | 机制、人物策略、场景的不可互换性 | 是否仍依赖通用金句与模板事件 |
| 内容与事实风险 | 需核查的制度、数字、物理/时空、产品主张 | 引用可读来源；无依据保留待核对 |

每份意见至少保存：目标revision/hash、依赖manifest、实际读取范围、维度状态、得分、原句证据、位置、影响、改法、审核模型/时间。当前实现已有大部分合同，下一步补证据offset、跨稿对照和来源链接。`assessed`有分；`unknown`与`not_applicable`无分。若只评9维，显示“72/90，已评9/10，1项不适用”，不伪造“80/100”。

“重新自检”只读稿出意见；“按自检修订”对未锁稿在授权范围内产生并应用新revision，遇冲突或晚回只保存候选；“应用候选”变更当前版本并令相关旧审稿失效；“重新审核”必须独立调用，预算同时计入。对于人工锁，不默默解锁重写。参考页的“另计一次模型费用”应在本项目解释清楚：修订与复审各自会产生调用，未知费用只能显示已知调用数/usage，不能写固定人民币价格。

## 4. 一份事实基线与编辑链

建议在现有稳定ID之上逐步补齐结构化状态，而非再生成一份与正文竞争的“权威剧情”。

| 台账 | 必要字段 | 林秀兰样例的用途 |
| --- | --- | --- |
| 事件 | eventId、unitId、actorId、objectId、action、precondition、outcome、sourceRevision/span | 第18集撕合同究竟是谁，主线与关系线一致 |
| 数量/资源 | entityId、数值、单位、起值、变化、结果、eventId、确定性 | 每人半薪和半数人领薪；账上4万/2万；门店18/1/10家 |
| 时间 | 时间锚点、经过时长、截止日、并行/先后关系、事实/计划 | 三个月承诺、30天答辩、7个工作日与比赛40分钟 |
| 道具 | propId、持有人、位置、交接/毁损事件、证据 | 老汤坛、酱料留样、旧硬盘与邮件原始载体 |
| 认知 | characterId或观众、获知内容、获知事件、可使用起点 | 江小满何时知道证据，周砚何时决定参赛，马甲何时揭晓 |
| 待核事实 | claimId、原句、来源原文/URL、核查状态、适用地区/时点 | 商标、银行冻结、食品封存处置、广告功效 |

台账区分 `confirmed_fact / proposal / unknown` 与“过去已发生/未来规划”。角色别名不等于创建新人；计划中的冠军不写入前10集的已知事实。

自由正文的人工revision始终保留。修改正文→结构投影stale→重新解析→展示原句/新旧事件差异→确认后重审。解析失败仍允许下载原稿，不通过删段或自动润色“修复”解析。现有原文保留及stale机制可以复用，增加差异定位即可。

当前整对象锁应准确标成“本集大纲已锁定/全局规划已锁定”。如果后续要达到参考页的“人工修改节点不被AI覆盖”，需给eventId独立revision/锁与事务校验，而非仅修改按钮文案。先交付点击事件定位编辑、对象锁与候选差异，再考虑自由布局；节点位置和缩放不应触发正文重审。

## 5. 用户样例转换为回归与人工验收

以下是待实施/待执行的验收标准，不是本次已通过结果。现实程序疑点应请求来源核对，不能写成自动法律裁决。

| 编号 | 输入/操作 | 期望结果 | 验证层 |
| --- | --- | --- | --- |
| Q01 | 大纲“每人发一半”，正文“钱发到一半见底，队尾没领到” | 指出分配对象与比例冲突，引用两句；按用户确认方案修订，不能只改评分 | 台账规则＋独立读稿 |
| Q02 | “总经理当场冻结公司账户”无权力/手续依据 | 定位权限与程序待核，不编造银行条款；可建议改为停用支付权限等候选，最终改法需事实依据 | 独立审稿＋来源核查 |
| Q03 | “商标撤销申请受理期间不得用招牌” | 区分申请/受理/裁决/禁止使用，标待核；不能以出现律师角色视为合规 | 独立审稿＋来源核查 |
| Q04 | 监管已封存取样，主角随即销毁整批 | 指出物料是否仍被封存、谁有处置权限；保留证据链，不写“直播所以合规” | 事件/道具＋来源核查 |
| Q05 | 开赛前40分钟从总店空运老卤到场 | 核对城市、运输和安检/交接时间，缺资料保留未知；可改备份料或同城转运但需连贯前提 | 时间台账＋读稿 |
| Q06 | 连续添加“离开X往Y去/来到Y”凑字数 | 指出不推进表演的重复动作；保留必要进出和时间跳转；对照修订稿不删关键动作 | 独立文学审阅 |
| Q07 | 规划事件actor为林秀兰，关系线或正文换陆星野 | 事件ID对齐校验失败或标冲突；不能靠流畅语言通过 | 确定性＋读稿 |
| Q08 | 前10集漂亮，11—40缺失；副线有结局但主线无终局 | 生成10/40；终审拒绝；明确缺失范围与主线结局证据，不以字数推算集数 | 合同/DB＋全文抽检 |
| Q09 | 40集正文齐，终审只看摘要 | manifest标每集summary；结合逐集全文审核记录，称全局一致性核验；不能称本轮通读40集 | 引用/版本测试 |
| Q10 | 审稿引用了上游骨架句子给当前正文对白打9分 | 当前维度必须至少有目标稿依据；无证据变unknown，不能绿色通过 | 生成引擎测试 |
| Q11 | 人改第18集并锁；AI旧请求晚返回 | 人改原文与锁保留，晚结果进候选；受影响稿审核stale；不继续自动写下一集 | 真实DB并发/故障注入 |
| Q12 | 当前方案40改20集，旧21—40仍留库 | 当前分母20；生成/导出/画布只读新规划单元，历史可追溯；不同页面统计一致 | 合同/DB/UI |
| Q13 | 初稿失败只有candidate、无currentRevision | 正文0/40，导出不计入；画布不写“正文已保存”；候选可查看但不可直接定稿 | 合同/导出/浏览器 |
| Q14 | 提交前超上下文、缺目标或锁冲突 | 无供应商调用、无attempt提交意图/预算占用，不进入UNKNOWN；错误可读 | 引擎＋真实DB |
| Q15 | 提交后断网/租约过期；已收到响应后commit失败 | 前者UNKNOWN保留预算且不盲重发；后者从已存响应补提交，不重复收费 | 故障注入/供应商回执 |
| Q16 | 导出前10集，同时另一标签更新第8集 | 本次使用同一冻结manifest，正文与hash一致，文件注明10集及审核状态 | 导出并发测试 |
| Q17 | 中文、冒号、&、<>、空行、长对白导出DOCX | ZIP/XML合法、原文保留，台词着色不误伤标题/事实说明；Word/WPS实际打开抽检 | 自动结构检查＋人工打开 |
| Q18 | 审核pass但原文/参考/依赖已改，或未人工确认 | 不可交接；重审并确认后，同revision重复交接返回同项目，不生成媒体 | 真实DB＋端到端 |
| Q19 | 广告缺产品证据，却声称“治愈/销量第一/真实用户证言” | 标主张待核，不编资质与来源；电影按场、广告按功能段，不能以40集分母套用 | 三体裁测试＋事实审阅 |
| Q20 | 一个编辑器有未保存稿，另一个触发生成/切集/刷新 | 所有触发入口一致保护本地修改，说明保存/放弃选择；并发CAS失败也不清空输入 | 浏览器交互 |

已有测试可复用：[screenplay-generation.test.ts](../../../app/tests/services/screenplay-generation.test.ts#L82)、[screenplay-contracts.test.ts](../../../app/tests/lib/screenplay-contracts.test.ts#L56)、[writing-document.test.ts](../../../app/tests/lib/writing-document.test.ts#L30)、[screenplay-writing.postgres.ts](../../../app/tests/integration/screenplay-writing.postgres.ts#L95)、[screenplay-handoff.postgres.ts](../../../app/tests/integration/screenplay-handoff.postgres.ts#L127)。测试名称和mock断言仅证明其覆盖意图；本文未运行这些测试，不据此宣布以上20条全通过。

## 6. 从 GitHub 提取的具体经验

### 6.1 drama-skills：审稿不直接改稿，结构检查不替代文学质量

固定提交：`028d8698c5ce18d66dba4d6e975fa82fb294869e`，MIT。本次重新读取该固定版本的审稿skill及量表。

- [审稿规则](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-review/SKILL.md#L9-L30)要求独立审稿优先，自检如实标注；问题包含位置、证据、影响、修改要求和规则。适合映射到本项目issue结构与原文定位。其skill规范本身不能证明已自动运行独立模型。
- [跨题材盲评量表](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/evaluations/content-quality-rubric.md#L1-L32)明确不按文件数、Schema、文本长度加分，且不因更多数字/物件/验证程序加分。适合建立咱们prompt变更前后匿名对照，防止把所有故事改成取证、合同和倒计时。
- [分镜阶段合同](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-storyboard/references/stage-contract.md#L11-L41)关注揭晓顺序与跨镜状态，移植为写作层的“观众/人物何时知道”台账，再传给现有分镜链，而不是再开一套分镜模块。

### 6.2 Jellyfish：事实/提案分离，固定本次实际依据

固定提交：`f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff`，Apache-2.0。本次重新读取其字段校验与执行依据实现；没有运行竞品。

- [storyboard_assembly.py](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/directing/storyboard_assembly.py#L25-L99)区分fact/proposal，核对引用是否位于当前镜头原文范围。用于本项目写作时，应给事件证据绑定rawRevision与offset，不能只凭全上下文`includes`就称已定位，尤其同一句重复多次时。
- [execution_basis.py](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/execution_basis.py#L87-L125)固定所采用来源及实际输入依据，并阻断过时输入。写作层复用现有dependenciesHash/readManifest，补资料摘录范围；不能把“用户选了参考书”当“模型读过全书”。当前[参考检索](../../../app/src/services/screenplay/store.ts#L1061)仅选最多6个分块，应显示实际片段和覆盖边界。
- [assistant_versioned_approval.py](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/assistant_versioned_approval.py#L34-L70)将咨询与版本化变更提案分离。可用于本项目按审稿修订、事件修改与候选应用：把更改变成可检查差异，在已授权范围内自动推进，遇人工锁/硬约束再停止。

采用思想独立实现；直接引入大段代码/提示词时履行对应许可。两项目的示例、README和测试数量不证明本项目40集效果、供应商不重复计费或市场表现。

## 7. 实施顺序与交付口径

| 顺序 | 工作项 | 完成证据 |
| --- | --- | --- |
| P0 | 所有页面统一真实稿件计数；未知/预算/终审不能误完成；纯预检不计调用 | Q08—15自动与真实DB记录，当前revision可追溯 |
| P0 | 人改锁、未保存输入、候选CAS及依赖stale统一 | Q11/12/20浏览器与并发验证；无原文丢失 |
| P1 | 参考片段/审核原句定位、事实/时间/认知台账首版 | Q01—07/10/19可定位报告；规则检查与事实待核分开 |
| P1 | 历史版本浏览/恢复、画布点击事件编辑、清晰的对象锁 | 实际可操作入口；恢复产生新revision，不抹历史；节点权限与UI一致 |
| P1 | 冻结导出manifest和制作交接完整回归 | Q16—18实际文件、Word/WPS打开记录与唯一交接回执 |
| P2 | 任意事件节点锁、精细局部影响分析、独立可交互时间轴 | 独立节点schema/版本、冲突与可逆编辑验证；不能仅靠图形库截图 |
| 后置 | 付费4K故事路线图 | 有真实生成/费用回执与内容可读性审查后再开入口；与写作完稿解耦 |

正式验收需同时保留三类记录：确定性/mock回归、真实数据库故障与恢复、真实模型文本和独立文学审阅。至少一份40集作品证明所有大纲/节拍/正文及逐集审稿manifest存在，核对第1/18/31/40集及连续完整分段的“骨架→规划→节拍→正文→修订→导出→交接”。不足范围如实写待验证；第一集成功不能证明全40集通过。

交付文案建议始终分别显示“正文10/40 · 当前版本已审8/40 · 人工确认3/40”。写作模块通过后仍只代表文本阶段完成，后续来源/图解/实际编码帧、字幕/声音与封面的成片门禁保持独立。
