# 五个开源短剧项目源码研究与本项目能力提取方案

研究日期：2026-12-04（UTC）。方式：3个研究 agent 分工覆盖5个仓库，总控 agent 梳理本项目现状、复查关键源码并整合建议。交付是研究与实施建议，本次没有修改业务代码、启动外部项目、调用付费模型或部署功能。

后续进度：用户授权后已开始[首批实现](../../motion-comic/research-quality-first-batch-2026-12-04.md)，覆盖来源/版本、审核范围和编码文件技术检查的受限首版，未部署。下文保留研究时的事实与规划，不将12项任务全部标成已完成。

## 1. 核心判断

**建议优先吸收 drama-skills 的创作与审核合同、Jellyfish 的输入编译与局部变更机制；其次借鉴火宝的素材编辑及通道管理、LingGuo 的阶段确认；short-drama 作为可选创作知识库。** 不建议整体替换现有架构，也不建议把五套工作流分别接进产品。

咱们已经有剧本导入、角色/场景、分镜、参考图、一致性检查、系列记忆、图片动态漫、视频合成和剪映导出；开发中的统一资产与编剧模块还加入了版本、审核、冻结绑定、租约及UNKNOWN处理。最值得补的是**让原文事实、叙事状态、实际生成输入和最终审核证据连续可追溯，并让返修只改必要范围**。详细基线见[本项目能力基线](00-current-project-baseline.md)。

优先做四件事：

1. 关键剧情/机制的来源覆盖，及角色、观众的信息揭晓顺序。
2. 把新资产链已有的参考用途、输入指纹和实际发送清单逐步贯通其他入口。
3. 合并现有审核的可视化，明确审过哪个版本、哪些帧、哪些声音边界，以及哪些仍未知。
4. 建立同输入、同预算的文本/分镜/成片对照，证明改动有效，再扩大自动生成范围。

以上是建议优先级，不表示本次已经实施，也不改变编剧暂停、资产库发布及科普任务的既有状态。

## 2. 阅读入口与研究分工

| 文档 | 内容 | 负责 |
| --- | --- | --- |
| [00 本项目基线](00-current-project-baseline.md) | 已有实现、开发/部署边界、复用点与反例 | 总控 |
| [01 drama-skills](01-drama-skills.md) | 十二阶段技能、Python执行工具、创作合同、盲评和后期检查 | agent A |
| [02 LingGuo-Drama](02-lingguo-drama.md) | 编剧阶段、候选确认、异步任务和参考图限制 | agent B |
| [03 short-drama](03-short-drama.md) | 题材、人物、节奏、钩子知识卡及适用限制 | agent A |
| [04 huobao-drama](04-huobao-drama.md) | 资产/音色编辑、真实生成与恢复、通道队列、音频预检 | agent B |
| [05 Jellyfish](05-jellyfish.md) | 来源拆分、候选采用、编译预检、变更提案和专项审核 | agent C |
| [仓库快照](repository-snapshots.json) | 完整commit、提交时间、默认分支、许可证元数据与抓取时间 | 总控 |

子报告保留各自发现和估时；跨项目的最终取舍及顺序以本文件第7—10节为准。

## 3. 版本、许可与证据标准

### 3.1 固定研究版本

| 仓库 | 固定提交（短写） | 提交日期，原时区均为+08:00 | 默认分支 | 许可证核对及采用边界 |
| --- | --- | --- | --- | --- |
| [zenstory-ai/drama-skills](https://github.com/zenstory-ai/drama-skills) | `028d8698c5ce` | 2026-12-01 | main | 根LICENSE为MIT；复制实质代码/提示词需保留声明，示例原著和媒体权利另核。 |
| [LingGuoAI/LingGuo-Drama](https://github.com/LingGuoAI/LingGuo-Drama) | `8a6924adf814` | 2026-08-21 | main | README写MIT，提交树未发现独立LICENSE/COPYING/NOTICE；GitHub API license=null。先独立实现思想；复制发行前补明确授权。 |
| [0xsline/short-drama](https://github.com/0xsline/short-drama) | `8979a428c31a` | 2026-04-18 | main | 根LICENSE为MIT；内容方法可作参考，不把无来源的商业/合规断言当事实。 |
| [chatfire-AI/huobao-drama](https://github.com/chatfire-AI/huobao-drama) | `9c08538cc380` | 2026-12-02 | master | 根LICENSE为CC BY-NC-SA 4.0，含非商业和相同方式共享条件。当前按商用可能性处理，借鉴方法、独立实现；直接复用需另获适用授权。 |
| [Forget-C/Jellyfish](https://github.com/Forget-C/Jellyfish) | `f85abf5bae79` | 2026-11-28 | main | 根LICENSE为Apache-2.0；复制时履行版权/许可、修改标记及适用NOTICE义务，不代表所有模型和素材自动获权。 |

许可证正文优先于仓库标签。LingGuo的缺失情况与火宝的非商业条件直接影响复用方式，不能统一标成“开源所以直接拿来商用”。本轮仅分析，尚未复制外部实现到业务代码；没有完成所有第三方素材和依赖的权属审计。

### 3.2 本报告中的证据含义

- **源码实现**：在固定commit中找到实现并追到相关调用点；本轮没有把它运行成功。
- **规范/设计**：skill、prompt、schema或文档要求，尚不能证明自动执行或效果成立。
- **未发现/未知**：本次阅读未找到完整路径，或需要启动、供应商/真实媒体才能确认；不等于证明全仓库永远没有该能力。
- **建议/估算**：针对咱们项目的工程判断，需后续验收；不属于竞品公开事实。

主要来源是git浅克隆和GitHub仓库API，完整hash保存在快照。网页抓取工具因鉴权失败，已回退源码读取。没有用stars、README效果图、模型名、测试数量、下载成功或宣传案例的播放量证明质量和商业收益。

## 4. 五个项目横向对照

| 维度 | drama-skills | LingGuo | short-drama | 火宝 | Jellyfish |
| --- | --- | --- | --- | --- | --- |
| 本质 | 创作技能+Python文件工作流/本地台/生产后期工具 | Go后台+Vue管理台+Redis/Asynq生产链 | Markdown技能与8份参考文档 | TypeScript前后端的短剧生产工作台 | Python/FastAPI后端+React/Vite前端的创作及生成画布 |
| 最强提取价值 | 跨阶段合同、保真规则、分级审稿、盲评 | 分阶段确认、候选/单集版本和交接说明 | 题材、冲突、人物、节奏等可选知识卡 | @资产/#音色、素材预检、通道隔离、恢复说明 | 采用与编译、用途引用、basis失效、变更提案、证据范围 |
| 编剧/分镜 | 多阶段规范+机械校验；内容由模型/人执行 | 有状态机与生成handler，检查偏结构 | 通过指令指导模型写作，无执行引擎 | 有生成/编辑/引用路径，质量仍需核查 | 来源拆分、候选、分镜画布与专项检查 |
| 资产一致性 | 人物/造型/地点/道具与连戏锁规范 | 有资产实体，但镜头生图调用未显式传参考图 | 角色档案文字，无视觉管线 | 固定样貌定义与造型分离、显式引用等代码路径 | 身份/外观/参考用途显式编译与实际输入 |
| 生成与恢复 | 本地快照、确认、adapter与原任务collect | Redis任务持久化，供应商提交回执恢复不完整 | 无 | DB任务+视频taskId恢复；通道池仍是进程内 | 有耐久任务/远端状态及unknown；调度有单worker边界 |
| 审核 | 机械/语义/创作建议分层，独立review规范 | 规则警告与用户确认，不等于独立质量门禁 | 写作/合规清单，不是法律结论 | 预检及操作反馈，不能证明独立完整审片 | 生成前/后专项检查，清楚列出未核验音轨等范围 |
| 后期 | FFmpeg+可选Remotion、技术verify | FFmpeg合成；未找到完整独立TTS/字幕链 | 文本导出指令 | FFmpeg与剪映导出实现 | 旧场次剪辑UI已退役；新画布未接通旧剪辑链 |
| 直接搬栈的适配度 | 低：文件/本地台与多用户Web不同 | 低：Go/MySQL/Redis另起一套 | 无需搬栈 | 不建议：许可限制，且底层有差异 | 低：画布语义与Python模型应翻译为现有合同 |

事实依据详见五篇子报告的固定commit源码链接。此表不是功能评分或产品成熟度排名：没有部署和同题材实测，不能据此判断谁的成片最好。

## 5. 按仓库提取的重点与反面证据

### 5.1 drama-skills：把创作意图变成可交接合同

建议取：来源覆盖、静态首尾帧和动态表演分离、跨镜净状态变化、知情时机、稳定镜号；审稿问题带位置、证据、影响及局部修法；技术自检与内容资格分开；多题材匿名A/B评测。

关键实现与规范：[来源/引用/时长检查](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama/scripts/creator_markdown_check.py#L2881-L2972)、[分镜合同](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-storyboard/references/stage-contract.md#L11-L41)、[审查分层](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-review/SKILL.md#L45-L72)、[成片测量](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-edit/scripts/edit_tool.py#L4784-L4898)。

不直接取：第二套文件事实源、本地Dashboard、整套命令行付费确认。其软门禁旨在避免启发式误杀，不意味着咱们可以放过已知科学错误、缺失核心演示、声音截断或未知审核。

### 5.2 LingGuo：让阶段推进和交接更清楚

建议取：创意→全剧设计→单集候选→确认→制片的可见阶段；单集版本和修改要求；任务事件说明；长短任务的资源优先级。咱们已有Writing revision/handoff，重点做界面和合同补齐。

反面证据：[画面生成只有Prompt与方图规格](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_frame_image_job.go#L148-L166)、[多图硬截4张](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L392-L420)、[视频提交及轮询](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L501-L581)。有Redis队列不等于外部调用恰好一次；点确认不等于独立审核；不能迁入整批删除旧镜头的重生成方式。许可未明确前不复制实现。

### 5.3 short-drama：做可选的创作知识卡

建议取：题材/受众/基调/结局需求的结构化访谈，人物动机与冲突，开场、钩子、节奏、反派层次和海外文本形式的知识组织。按阶段和体裁加载，不把全部参考塞进每次prompt。

证据：[SKILL.md](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L23-L57)。仓库仅12个跟踪文件，没有后台服务、真实生成引擎或渲染器。状态JSON和导出属于skill指导，不是耐久任务程序。50—100集、固定付费点和某类受众偏好均不能成为本项目全局硬规则；合规清单不能给作品提供法律通过证明，科普内容不使用爽点代替科学查证。

### 5.4 火宝：改善素材引用和生成前反馈

建议独立实现：@人物/地点/道具、#音色等编辑引用；稳定外貌与本场造型分离；素材类型、大小、时长与可达性预检；按服务类型/供应商/配置管理并发；在任务界面区分排队、提交、轮询、下载和待核对。

必须保留的细节：[通道池](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/task-queue.ts#L15-L35)确实是进程内Map，但[视频恢复](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/generation.ts#L739-L805)会绑定原配置、查询taskId或复用resultUrl，并保留submission_unknown。应该取这些边界意识，不能说它没有任何恢复，也不能把内存槽位当成咱们多worker共享配额。因非商业许可，实施应基于本项目重新设计，不复制其代码、UI素材或提示词正文。

### 5.5 Jellyfish：把“连接了”变成“实际输入了”

建议取：来源片段可追溯；候选必须显式采用；参考图按首帧/尾帧/主体/布局/风格等用途编译；一次编译产物用于预检与提交；更换配置或上游产物使basis失效；AI修改先形成局部提案，再对指定基准版本应用；专项检查说明能看见及没看见什么。

关键证据：[compiler](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/compiler.py#L29-L76)、[单节点planner](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/planner.py#L7-L12)、[退役剪辑说明](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/front/reference/retired-scene-edit/README.md)。它的DAG检查不能解释成全图自动批量调度；2fps序列检查也不能证明所有瞬时变化、音轨或音画同步正确。

咱们新资产链已经有编译器和`actualSent/accepted:null`，因此应补通旧路径及用户可见诊断。没有必要为了采用这些机制先造无限画布、迁移Python或引入它的单worker调度器。

## 6. 推荐的统一产品链路

```mermaid
flowchart TD
  A[用户目标 体裁 参考与授权来源] --> B[原文片段与关键事实]
  B --> C[故事规划 单集稿与独立审核]
  C --> D[可拍分镜 来源覆盖 起止态 揭晓时机]
  D --> E[现有资产库 采用版本 造型与实例状态]
  E --> F[模型能力检查与输入编译]
  F --> G[预览差异 预算和本次实际引用]
  G --> H[既有任务worker与供应商回执]
  H --> I[候选 单镜专项审核 显式选用]
  I --> J[现有剪辑 配音 字幕 MP4与剪映]
  J --> K[实际编码文件 技术检查与独立成片复核]
  K --> L[交付包与授权发布后的真实反馈]
  I --> M[定位问题 局部变更提案]
  M --> D
```

原文/稿件、资产、镜头、模型请求、候选、剪辑版本和成片各自保持身份与hash。用户在既有授权范围内的操作继续直接执行，不因借鉴别人的工具新增一轮轮无意义确认；只有素材选用、修改范围和费用范围发生实质变化时，才按本项目既有规则呈现给用户。

## 7. 统一提取清单与优先级

优先级按“当前质量与费用边界→创作收益可测→交互扩展”排序。估时为一名熟悉项目工程师的净开发人日粗估，含针对性测试，不含采购、授权协商、供应商等待、样片制作返工和完整观看；各项有重叠，**不能直接相加当交付工期**。

| 编号/优先级 | 可提取内容与来源 | 复用/接入位置 | 输入 → 输出 | 估时 | 核心验收 |
| --- | --- | --- | --- | --- | --- |
| T01 / P0 | 来源及关键事件覆盖；drama-skills、Jellyfish | `types/drama.ts`、`lib/drama-to-scenes.ts`、`agents/storyboard-table-agent.ts` | 已审稿revision+关键事件 → 镜头覆盖、遗漏/省略原因 | 3–5 | 关键动作和台词不因九格概要或格式归一消失；引用能定位原文。 |
| T02 / P0 | 参考用途和统一预检；Jellyfish、drama-skills | `assets/generation-provider.ts`、`generation/strategy-resolver.ts`、`generation/jobs/` | 冻结绑定+模型能力 → compiled请求、覆盖诊断、actualSent | 4–7 | 必需参考超槽位前停止；旧入口也不静默裁掉关键人物/道具；换模型后旧预检失效。 |
| T03 / P0 | 审核证据范围及最新状态；drama-skills、Jellyfish | 现有review、`continuity-check.ts`、导出预检、编辑器面板 | 版本/hash+实际检查范围 → 通过/拒绝/未知/过期 | 3–5 | 未看音轨不能显示完整听审通过；改正文/媒体后仅相关审核stale。 |
| T04 / P0 | 成片测量及返修定位；drama-skills、Jellyfish | `video-synthesis.ts`、`verify-media.mjs`、既有成片门禁 | MP4 hash+timeline → 技术数值、时间码、帧/声音边界线索 | 3–5 | 缺音轨、越界字幕、错误画幅可检出；抽帧与连续观看结论分开。 |
| T05 / P1 | 角色/观众知情与揭晓台账；drama-skills、short-drama | `series-bible.ts`、`series/chronicler.ts`、`assets/contracts.ts` | 事实+主体+故事时间/分支 → 知情变化与泄露问题 | 4–7 | 现在时/闪回分开；未知不补成已知；有原文或已确认设定证据。 |
| T06 / P1 | 差异提案、锁与局部返修；Jellyfish、drama-skills | `screenplay/store.ts`、分镜编辑器、现有资产绑定 | 基准revision+findings → 有界patch、影响清单、批准后新版本 | 4–7 | 基准变更拒绝旧提案；锁定镜头不被改；修一镜不全片重投。 |
| T07 / P1 | 分层盲评与质量回归；drama-skills | 自有授权fixtures、新离线评测脚本、现有review | 同题面基线/候选 → 匿名A/B及可核查逐维证据 | 2–4框架 | 保留平局和无效评审；模型/预算一致；文本胜出不等于视频通过。 |
| T08 / P1 | 供应商配置级并发和原任务恢复解释；火宝、LingGuo | `generation-concurrency.ts`、现有worker与attempt | user/service/provider/config+task回执 → 配额与恢复动作 | 3–6 | 双worker共用上限；只轮询原任务；UNKNOWN不自动重计费；原配置失效不乱切。 |
| T09 / P1 | 音频/媒体预检贯通；火宝 | `short-video/tts-preflight.ts`、`generation/jobs/video.ts`、媒体安全下载 | 已选真实媒体+模型能力 → 大小/时长/格式/可达诊断 | 2–4 | 预检不发生成请求；签名过期可安全续取；检查用真实字节和ffprobe。 |
| T10 / P2 | 阶段导航、@引用、候选确认；LingGuo、火宝 | `components/assets/`、`DramaScriptPanel.tsx`、Writing UI | 既有状态和资产ID → 下一步、缺失项、显式引用 | 3–5 | 同名资产用ID；删除引用有诊断；点选不自动变成审核通过。 |
| T11 / P2 | 按需创作知识卡；short-drama、drama-skills | `lib/screenplay/tags.ts`、现有prompt模块 | 体裁/受众/风格 → 少量适用技法与禁用项 | 1–3 | 独立短片可无续集钩子；治愈/科普不强行打脸；无来源数据不生成热度承诺。 |
| T12 / P2 | 带证据的交接包；drama-skills | `screenplay/export.ts`、`jianying-draft.ts`、导出路由 | 选定revision+media+review → manifest/hash/资格说明 | 2–4 | 草稿和交付标识清楚；缺文件/篡改可检出；不泄露密钥和其他用户素材。 |

T08的估算以复用现有worker和receipt为前提；跨实例压测、故障注入及发现的调度基础设施缺口需另行评估，不代表从零交付完整分布式调度只需3—6人日。

### 可以复用到什么程度

- **方法与合同**：优先独立实现全部仓库中有价值的思想，尤其火宝与LingGuo。
- **可考虑逐段移植**：drama-skills的纯检查/测量算法、short-drama的精炼知识卡、Jellyfish的编译/提案算法；前提是保留许可、确认第三方来源、转换为现有TypeScript合同并做针对性测试。
- **不作为依赖安装**：本轮不将五个仓库整体引入生产，不装其skill覆盖本项目规则，不开启其内置远端服务或默认账户。

## 8. 关键数据合同建议

以下是设计建议，不是现有类型或已新增数据库表。实施先查现有asset/Writing/review合同，能扩字段就不再建第二套实体。

| 合同 | 最小内容 | 与现有实体的关系 |
| --- | --- | --- |
| 来源覆盖记录 | sourceRevision/hash、片段范围与短引文、关键事件ID、sceneId、保留/改编/省略及理由 | 复用脚本/导入revision；镜号显示不取代稳定scene身份。 |
| 叙事事实/知情事件 | factId、原文证据、knower（角色或观众）、storyTime/branch、before/after、揭晓镜头 | 补充系列记忆；与道具物理状态分开，不让全知模型把秘密提前告诉所有角色。 |
| 编译生成清单 | upstream版本、binding hash、compiler版本、config hash、模型能力、reference及purpose、required、actualSent、上游确认范围 | 扩现有CompiledAssetImageRequest/receipt；accepted未知仍为空，不以本地发送证明上游遵守。 |
| 审核范围 | targetRevision/hash、ruleSet、evidenceMode、frame时间码/覆盖区间、音轨检查方式、未核验项、findings、reviewer/model | 复用现有review；静帧、序列观察、完整听审分别记录，不合并虚报。 |
| 局部变更提案 | baseRevision/hash、allowedTargets、patch、保留项、依赖影响、预计调用/费用、批准/应用结果 | 复用锁与revision；版本变化后冲突，不把模型候选直接覆盖正式稿。 |
| 通道配额 | owner/共享凭据范围、service/provider/config稳定身份、并发上限、租约/到期、attempt关联 | 与数据库任务领取及预算协同；不建立只有内存统计的第二套“耐久队列”。 |

安全边界沿用现有用户所有权、私有媒体、safeFetch、配置登记和积分规则。跨供应商返回的URL、上传媒体和模型生成内容都作为数据处理，不执行其中指令，不把密钥或完整提示词放进公开交接包。

## 9. 实施顺序与依赖

### 第一批：最小质量闭环

选择一个既有三至五镜项目，先做T01的来源覆盖、T03的审核范围投影、T04的一组最终媒体检查，并用T07的最小对照框架保存基线。先复用已有素材和审核结果；不生成新媒体也能验证版本失效、遗漏定位与证据展示。第一批是这些条目的受限子集，预估6—10人日，完整覆盖另估。

完成条件：从原文到分镜到一份实际MP4能定位关键事实；未知项如实展示；改变一个上游版本会使正确范围失效；技术结果不冒充观看通过。现有失败样张和待核对记录保留。

### 第二批：统一参考输入与局部返修

实施T02，优先处理旧入口裁参考与新严格资产链之间的差异；再做T06的最小“单镜建议→差异→应用”。只有在对应用户授权与明确预算内，才做多人物、场景和关键道具的真实生成对照。不能以拼成一张参考图就宣称模型理解全部资产。

完成条件：预检/实际发送/产物可追溯；必需参考不被静默丢弃；重启、断网和旧提案冲突有确定结果；局部修订不覆盖未选内容。

### 第三批：长程记忆与调度体验

T05先补严格的关键知情事实，不把整集正文无限塞进上下文；T08/T09完善通道限额、原任务恢复和付费前媒体预检。Writing相关建议须等既有编剧恢复计划授权推进，不由本研究顺带启用。

完成条件：跨集与闪回不互相污染；两worker共享通道配额；提交结果不明时停止自动重发；音频前检与成片真实边界检查同时成立。

### 第四批：创作体验与交接

T10/T11/T12按真实用户任务改善阶段导航、引用编辑、技法卡及可移交成果。先测找到下一步和单镜修正的难度，再考虑高级画布；不把“无限画布”设为完成以上能力的前置条件。

各批次回滚使用feature flag、保留旧revision和旧媒体；新产物先作为候选，不批量覆写现有项目。涉及新增表时另做迁移设计，回滚不删历史或账单回执。

## 10. 验收样本与收益验证

建议准备六类自有或授权题面：都市反转、悬疑身份、生活喜剧、家庭温情、奇幻动作、生活物理。覆盖双人同框、同名人物、换装、道具交接、同场反打、闪回、字幕长句及一个明确不可生成的复杂动作。六类是试验设计，非统计显著性要求或行业标准。

| 层次 | 必查反例 | 记录内容 |
| --- | --- | --- |
| 数据合同 | 原文片段错位、关键事件遗漏、双持有人、旧基准提案、必需参考超限 | 是否拒绝/定位正确，误报，版本与依赖是否保留。 |
| 恢复与费用 | 提交前/后断开、有taskId/无taskId、下载失败、原配置变化、双worker抢槽 | 外部调用次数、供应商回执、UNKNOWN处理及平台/上游费用各自记录。 |
| 文本盲评 | 同输入随机A/B，喜剧与温情也可胜出，不强迫统一套路 | 开场理解、动机、因果、对白、情绪、兑现、可拍性及逐字证据。 |
| 画面/动作 | 实际生成素材而非prompt：身份、空间、接触、尺度、物件轨迹 | 静帧与序列覆盖范围、未见区间、定位返修与保留亮点。 |
| 最终成片 | 真实编码帧、切点、音轨、字幕/声音边界、封面承诺 | 技术测量与独立观看/听审分别签署；失败和未知均不交付为通过。 |
| 成本与交互 | 同模型/预算、所有失败与人工修订计入 | 每条合格成片总成本、返工次数、人工时间、恢复操作数；不只算首次生成费用。 |
| 发布后 | 仅在用户授权发布并取得真实后台数据后 | 留存、理解反馈、收藏/分享、关注等；缺数据留空，不写预期提升比例。 |

科普另加核心主张绑定可读科学原文、机制图正确性和适用条件。剧情知识卡和流量信号不能替代这些证据；既有新机制图解能力不足时继续待开发，不能换成文字卡凑数。

## 11. 明确不推荐的方向

1. 五仓库各接一套服务、队列、身份和素材库，或为追平功能重写现有编辑器。
2. 把Go/Asynq、SQLite本地状态、Python单worker、进程内Map当作咱们多用户后台的通用替代方案。
3. 复制火宝非商业许可代码，或将LingGuo的README标记视为已完整核实授权。
4. 以“建了资产实体”“写了保持一致”“模型支持多参考”证明真正传入参考或输出一致。
5. 只增加全局评分，把来源、知识泄露、视觉、声音、内容和审美混成一个PASS。
6. 用更密的反转、固定付费点、每镜运镜变化、50—100集规模约束所有题材。
7. 把2fps序列、首尾帧、ffprobe通过、可下载ZIP或存在E2E测试等同完整成片质量。
8. 研究阶段顺带恢复已暂停功能、发布生产、复制外部样片素材或触发付费生成。

## 12. 本轮完成情况与剩余未知

已完成固定五仓库源码快照、五份独立分析、本项目源码基线、跨项目矩阵、许可核对、12项提取清单、接口合同建议、实施顺序和验收方案。关键结论可从各子报告追到固定commit文件及行号，快照可用于后续复查。

交付检查：7份Markdown共120处固定commit引用（112个不重复目标），路径、commit与行范围均对照克隆源码检查通过；71个本地Markdown链接均存在。两路独立复核覆盖综合结论及本项目边界，已修正Jellyfish前端技术栈表述。此检查证明引用可定位，不证明外部服务或生成效果可用。

未完成也未宣称完成：五项目部署/测试复现、模型参数可用性、真实生成成本、示例完整观看听审、用户体验实验、质量提升与流量验证、全部依赖/媒体权属核验。本轮静态研究能支持“先做哪些机制”，效果和收益须由上述受控样片实验提供。
