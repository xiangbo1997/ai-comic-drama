# 本项目能力基线与复用边界

日期：2026-12-04。由总控 agent 阅读当前工作区源码后整理。本文是五仓库研究的比较基准，不是线上服务巡检或新增功能验收。

当前工作区有大量既有未提交代码，包含资产库、编剧、科普日更等不同任务。本轮没有重置、提交、运行或发布这些改动。源码存在、历史验证、线上开放是三种不同事实；后两者未在本轮重新验证。

## 1. 已有能力，不能按竞品功能名重复建设

| 维度 | 当前源码证据 | 本轮判断与借鉴边界 |
| --- | --- | --- |
| 技术底座 | [package.json](../../../app/package.json)、[schema.prisma](../../../app/prisma/schema.prisma) | Next.js/React/TypeScript、Prisma/PostgreSQL，已有多供应商模型配置、任务、积分与项目身份。引入竞品整个 Go/Python/SQLite 服务会增加第二套身份、任务和存储体系。 |
| 制片向导恢复 | [producer-runs.ts](../../../app/src/services/producer-runs.ts)、[producer-workflow-client.ts](../../../app/src/lib/producer-workflow-client.ts) | 已有服务端 checkpoint、幂等创建、事务锁、90秒租约与浏览器心跳。它能恢复向导，不能据此说关页后自动制作全片。 |
| 导入及审核 | [script-import.ts](../../../app/src/services/script-import.ts)、[producer-script-review](../../motion-comic/producer-script-review-2026-12-04.md) | 已有保留原文、解析、审核、修订和待审核暂停路径。需要补强来源片段和下游的统一映射，不是再做一个“导入小说”按钮。 |
| 钩子和承诺兑现 | [drama-hook-review.ts](../../../app/src/lib/drama-hook-review.ts)、[审核调用](../../../app/src/services/drama-hook-review.ts) | 已有五维审核、正文指纹、逐字证据引用及服务端决定是否通过。可补“角色/观众何时知道某事实”，而非再加泛化爆款评分。 |
| 分镜与导演 | [分镜步骤](../../../app/src/services/agents/workflow/steps/storyboard.ts)、[narrative-observer.ts](../../../app/src/services/agents/narrative-observer.ts)、[video-director.ts](../../../app/src/services/generation/video-director.ts) | 已有分镜补全、叙事审核、动作导演和首尾态描述。仍有部分增强项失败返回原产物的降级设计；应逐入口核查强制门禁，不能把一个路径的审核通过外推到所有路径。 |
| 角色一致性 | [strategy-resolver.ts](../../../app/src/services/generation/strategy-resolver.ts)、[face-validator.ts](../../../app/src/services/generation/face-validator.ts)、[reference-composite.ts](../../../app/src/services/generation/reference-composite.ts) | 已有定妆、多角度、朝向、服装、表情、复合参考和脸部校验。脸部分数不能证明道具/空间/连续动作合格；参考图也不保证模型遵守。 |
| 旧参考选择 | [strategy-resolver.ts](../../../app/src/services/generation/strategy-resolver.ts) 中 `collectedUrls.slice` | 旧生成策略会按模型槽位截断参考。不能把这一风险外推给已采用严格覆盖检查的新资产链，也不能因为新资产链更严就认定旧入口全部修复。 |
| 三类资产与版本 | [资产模型](../../../app/prisma/schema.prisma)、[store.ts](../../../app/src/services/assets/store.ts)、[scene-generation.ts](../../../app/src/services/assets/scene-generation.ts) | 开发代码已有身份/revision/variant/media、作品实例、分支和起止状态、镜头冻结绑定。竞品的“资产库”应拿来改善使用体验与专项目的，不能替换为名字+URL列表。 |
| 真实生成输入 | [generation-provider.ts](../../../app/src/services/assets/generation-provider.ts) | 已有编译版本、inputHash/configHash、模型能力检查、参考覆盖、`actualSent` 与 `accepted: null`。Jellyfish 编译思路适合补通其他入口；对新资产链应复用并扩展。 |
| 资产后台任务 | [worker.ts](../../../app/src/services/assets/worker.ts)、[worker-state.ts](../../../app/src/services/assets/worker-state.ts) | 开发代码已有租约、epoch、提交意图、保存响应恢复、UNKNOWN和预算检查。未知结果不自动重投，优于直接照搬进程内队列。 |
| 编剧工作区 | [screenplay/store.ts](../../../app/src/services/screenplay/store.ts)、[worker.ts](../../../app/src/services/screenplay/worker.ts)、[handoff.ts](../../../app/src/services/screenplay/handoff.ts) | 开发代码已有逐单元任务、修订、锁、依赖hash、审核、worker和交接。README及设计记录仍说明该模块暂停，不能当已上线能力推荐给用户立即使用。 |
| 系列记忆 | [series-bible.ts](../../../app/src/types/series-bible.ts)、[chronicler.ts](../../../app/src/services/series/chronicler.ts)、[series-memory.ts](../../../app/src/lib/series-memory.ts) | 已有世界观、人物状态、道具、伏笔、逐集功能和预算化摘要。尚不能从现有合同推导出精确到事实/人物/镜头的信息揭晓台账；史官有静默失败与容错降级，关键事实应另有严格确认。 |
| 时长及音频边界 | [shot-timing.ts](../../../app/src/lib/shot-timing.ts)、[tts-preflight.ts](../../../app/src/services/short-video/tts-preflight.ts)、[video-synthesis.ts](../../../app/src/services/video-synthesis.ts) | 已有口播时长估计、部分TTS预检及合成协调。估计不能代替生成音频的实际时长；火宝的付费前素材预检应补通入口，不能覆盖原有真实音频边界检查。 |
| MP4和剪映 | [video-synthesis.ts](../../../app/src/services/video-synthesis.ts)、[jianying-draft.ts](../../../app/src/services/jianying-draft.ts)、[使用边界](../../motion-comic/README.md) | 已有图片动态漫、视频/混合制作、字幕与剪映草稿。剪映草稿和最终MP4的运镜/特效覆盖不同，不能借竞品导出按钮宣称等价。 |
| 并发与限流 | [generation-concurrency.ts](../../../app/src/lib/generation-concurrency.ts)、[rate-limit.ts](../../../app/src/lib/rate-limit.ts) | 已有进程级总并发和请求限流；已核对的通用闸没有provider/config维度，也不是跨进程租约。可借火宝通道维度思想，接在现有任务领取规则上。 |

## 2. 当前必须保留的产品边界

1. 以[资产库首版实施记录](../../motion-comic/asset-library-implementation-2026-12-04.md)和[质量复核](../../motion-comic/asset-library-implementation-quality-review-2026-12-04.md)为历史依据，资产代码已到可验证阶段，但本轮未巡检生产；文档还记录专用视频链阻断、存量迁移未开放、同框样张空间问题待修。不能由研究报告改写为“全功能上线”。
2. [剧本撰写设计](../../motion-comic/screenplay-writing-design-2026-12-04.md)及当前入口记录中的暂停要求仍有效。来自 LingGuo/short-drama 的建议先作为待办，不自动开启编剧worker或功能开关。
3. 科普日更继续遵守[系列规范](../../short-video/science-daily/series.md)：先核科学来源和实际图解能力，再查真实编码帧、字幕/声音边界与封面。短剧付费点、反派升级、爽点矩阵不适用于科学结论，更不能用剧情吸引力代替证据。
4. 现有审核粒度不一。`reviewStoryboardCoherence` 的增强项降级、钩子审核门禁、资产人工限定用途和科普成片门禁各有不同覆盖，不能用一个全局“已审核”标签混淆。

## 3. 建议统一的边界，不新增第二套业务底座

```mermaid
flowchart LR
  S[原文与已选剧本版本] --> N[叙事事实与可拍分镜]
  N --> B[现有资产实例与冻结绑定]
  B --> C[编译实际模型输入]
  C --> P[预检并确认本次费用]
  P --> W[既有任务与attempt回执]
  W --> R[候选及专项审核]
  R --> E[现有剪辑与成片导出]
  E --> Q[实际编码素材与独立成片复核]
  Q --> F[授权发布后的真实反馈]
```

这个方向采用 drama-skills 的分层质量原则、Jellyfish 的候选与采用/编译边界、LingGuo 的阶段确认、火宝的通道和素材预检、short-drama 的可选知识卡。所有环节继续使用咱们项目的用户、版本、任务和媒体身份。

## 4. 首批验证应优先回答的问题

| 问题 | 应构造的反例 | 可观察结果 |
| --- | --- | --- |
| 审核是否绑定真实输入？ | 改台词、换主图、改持物人、修改模型槽位 | 仅相关审核失效；旧结果仍可查；必要参考缺失时禁止提交。 |
| 角色是否提前知道真相？ | 第1集不知道身份、第3集揭晓；第2集有闪回 | 系统指出提前泄露片段和来源；闪回分支不污染现在时角色认知。 |
| 局部修订是否扩大？ | 锁定三镜中的两镜，仅修第三镜手部 | 提案列明影响范围；未选镜头、锁定稿和原费用回执保持正确。 |
| 任务未知会不会重复收费？ | 提交后断网/重启，已有上游ID或只有提交意图 | 前者查询原任务；后者保留UNKNOWN待核对；不凭超时自动重发。 |
| 成片审核究竟看过什么？ | 静帧通过但中段道具跳变，或音轨缺失 | 可见范围与未核验项分别记录，不能显示完整成片通过。 |
| 并发是否按通道限制？ | 两配置、两个worker，同配置超限、不同配置正常 | 同通道不超过共享上限；一个通道拥塞不阻塞另一个；释放和恢复有回执。 |

以上是后续实施的验收建议，本次未执行这些新功能试验；现有测试文件的存在也不代表本轮已运行通过。
