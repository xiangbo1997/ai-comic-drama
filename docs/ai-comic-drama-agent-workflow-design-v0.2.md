# AI 漫剧项目核心能力与可选创作 Agent 总设计 v0.2

本文是分期实施的设计基线。已发布的操作见下方记录，其余章节描述目标能力。

## 2026-12-19 整集生产工作台上线

正式站版本为 `episode-studio-20261219-ec82fd82`。从时间分镜进入本集制作，同一版可继续编辑，保存片段及其素材引用。支持进度查看、批量操作、连续预览和结果下载。主创作对话框可选。当前工作台手选结果需通过视频剪辑导出，尚未自动交给原有对话导出流程。详见[使用说明和截图](episode-production-workbench.md)。

## 2026-12-19 首批上线功能

首批发布版本为 `writing-production-manifest-20261219-24331c16`。

1. 从[剧本撰写](https://comic.cloudsentryai.com/screenplays)新建或打开作品。可以直接手写骨架与人物、全剧规划、分集大纲、节拍和正文。确认短剧规格后，如果作品还没有任何分集，可以按集数建立空白分集。保存首稿不发起模型请求，解析、审核和修订仍有各自的入口。主创作对话框可以全程不用。
2. 在「分集写作」或「审阅与下载」查看「本集生产清单」。先保存正文，再核对角色、场景、道具及对白估时。展开场次查看动作和台词原文、行号、声音通道及素材入口。点击「核对本集素材」再下载 JSON，文件会附带本次匹配结果。未经核对时 `references` 为 `null`。
3. 已审或符合人工确认条件的当前正文可「打开本集分镜」。重复打开同一版本沿用已保存分镜。正文已过期时可回看原分镜，重新请求分镜导演前会检查来源。可从分镜点击「返回分集正文」。
4. 在[时间分镜](https://comic.cloudsentryai.com/storyboards)的「分镜设置」选择生成段规划上限。通用选项为 5、6、8、10、15、30 秒。即梦 15 秒预设固定段长，使用短段请先切到普通分镜。Muse 单次最长 10 秒，按能覆盖目标的最小档位请求。例如目标 7 秒请求 8 秒，成片仍按实测时长。图片入口合计最多 10 张，起始图占 1 张。

首批素材核对读取个人素材库的已审参考图，角色可复用已有的面部特写与正侧背三视图同卡。核对不会自动生成或改绑素材。后续工作台版本已加入整集可编辑时间线和片段级图片引用。声纹与造型联动、自动质检和完整多 Agent 编排仍属规划。

## 0. 核心结论

### 0.1 项目能力是主系统

对话框里的主创作 Agent 是可选入口。用户可以关闭它，直接使用项目工作区和各阶段操作。

分镜、导演、资产提取、连续性、生产就绪、预算和质检等专业 Agent 属于工作流能力，可以由系统步骤、阶段按钮或后台任务调用。它们不依赖对话框主 Agent 才能运行。

手动入口、主创作 Agent 和专业 Agent 必须写入同一个项目工作区，使用同一套版本、审核、资产、任务和导出服务。Agent 不拥有第二套事实源，也不能绕过项目服务直接修改数据库当前值。

### 0.2 两条入口汇合到同一条生产链

```mermaid
flowchart LR
  U1[手动工作区] --> D[项目领域服务]
  U2[可选主创作 Agent] --> T[受限项目工具]
  U3[专业 Agent 工作流] --> T
  T --> D
  D --> W[版本化工作区]
  W --> R[审核与修订]
  R --> M[单集生产清单]
  M --> S[时间分镜与导演]
  S --> A[资产绑定]
  A --> G[生成计划与媒体任务]
  G --> Q[质检与导出]
```

### 0.3 不新增平行事实源

优先复用以下现有模块。

| 领域 | 复用模块 |
| --- | --- |
| 剧本版本 | `WritingWorkspace`、`WritingArtifact`、`WritingRevision`、`WritingReview`、`WritingJob` |
| 剧本结构 | `WritingSkeletonZ`、`WritingPlanZ`、`WritingOutlineZ`、`WritingBeatsZ`、`WritingScriptZ` |
| 剧本保存 | `services/screenplay/*`、`drama-agent-platform` |
| Agent 编排 | `WorkflowRun`、`WorkflowStepRun`、`services/agents/workflow-engine.ts` |
| 资产 | `LibraryAsset*`、`lib/assets/contracts.ts`、`services/assets/*` |
| 时间分镜 | `TimedStoryboardRevision`、`timedDocumentSchema`、`timedEpisodeSchema` |
| 生成任务 | `GenerationTask`、`GenerationAttempt`、`LibraryAssetPlan/Job/Attempt` |
| 审核 | `ReviewReport`、`review-freshness`、剧本质量审核、连续性审核 |

`BeatUnit`、`RenderSegment`、`CharacterCard` 和 `EpisodeProductionManifest` 是设计层概念。落地时映射到现有 JSON、revision、asset variant、binding 和 task，不默认新建同名主表。

## 1. 用户可以独立完成的项目能力

关闭创作 Agent 后，用户仍然可以完成以下操作。

1. 创建作品或系列，设置题材、平台、画幅、集数、目标时长、风格和安全尺度。
2. 手动输入或导入小说、故事需求、剧本和已有分镜。
3. 手动建立需求基线、人物、故事骨架、全剧规划和分集规划。
4. 手动编辑大纲、节拍和正文，并保存历史版本。
5. 手动提取、补充、审核角色、场景、道具和群像资产。
6. 手动建立角色复合卡、场景板、道具状态和镜头资产绑定。
7. 手动编排时间分镜、镜头、声音、钩子、站位和连续性。
8. 手动选择模型、素材、时长、预算和批量片段。
9. 手动生成图片、视频、配音和合成文件。
10. 手动审核、修订、重试失败片段和导出交付包。

Agent 只能加速这些操作，不能成为完成操作的前提。

## 2. 完整制作阶段

| 阶段 | 主产物 | 手动入口 | 可选 Agent | 放行门 |
| --- | --- | --- | --- | --- |
| G0 规格与需求 | `requirements`、`SourceManifest` | 需求表、原文导入、锁定项编辑 | 需求解析 Agent | 规格、必保项、禁区、版权状态已确认 |
| G1 故事骨架 | `skeleton` | 骨架编辑器 | 故事架构 Agent | 当前骨架审核通过 |
| G2 全剧规划 | `plan` | 五视图规划编辑器 | 全剧规划 Agent | 事件、关系、伏笔、连续性和终局覆盖完整 |
| G3 分集大纲 | `outline` | 分集大纲编辑器 | 分集大纲 Agent | 上集承接、本集目标、结果和集尾钩子成立 |
| G4 分集节拍 | `beats` | 节拍编辑器 | 节拍规划 Agent | 节拍动作、对白意图、道具状态和秒数成立 |
| G5 分集正文 | `script` | 正文编辑器 | 正文 Agent、对白润色 Agent | 当前正文审核通过，原文锁定项无冲突 |
| G6 单集生产清单 | `EpisodeProductionManifest` | 生产清单查看和修正 | Manifest Builder | 来源版本、依赖 hash、演员、资产、声音和阻塞项齐全 |
| G7 时间分镜 | `TimedEpisode` | 时间分镜工作区 | 分镜编排 Agent | 原文覆盖、时长策略、对白、镜头和钩子通过 |
| G8 导演调度 | `direction` | 导演工作区 | 分镜导演 Agent | 轴线、站位、起止状态、道具、光色和空间连续 |
| G9 资产绑定 | `AssetBinding` | 资产库与镜头绑定 | 资产提取/绑定 Agent | 真实 assetId、mediaHash、用途和版本齐全 |
| G10 生成计划 | `GenerationPlan` | 整集生产工作区 | 制片编排 Agent | 模型能力、预算、素材槽位、幂等键和人工锁通过 |
| G11 媒体生成 | `GenerationTask` | 图片、视频、音频任务页 | 现有生成步骤 | 外部任务有真实回执，未知结果先核查 |
| G12 质检与导出 | `FinalReview`、export manifest | 审核和导出工作区 | 视觉质检、声音质检、交付检查 Agent | 技术检查、内容审核、来源和文件完整 |

任何阶段都可以手动完成。主创作 Agent 只针对当前阶段生成候选、局部 patch、审核报告或执行计划。专业 Agent 可以作为正式工作流步骤运行，但仍然只能通过项目服务写入候选、报告、绑定和任务计划。

## 3. 剧本撰写 Agent 设计

### 3.1 规划链

剧本 Agent 先规划，再写正文。

1. 需求规划固定题材、受众、平台、集数、目标时长、必保情节、锁定台词、结局和禁区。
2. 原文解析生成 SourceManifest，记录原文范围、角色候选、事实、事件、待确认项和证据。
3. 故事骨架生成 logline、核心冲突、人物目标、阻力、代价、主线、关系、伏笔和终局。
4. 全剧规划生成 parts、units、events、storylines、relationships、threads 和 continuityRecords。
5. 分集大纲生成开场动作、主体行动、结果、集尾钩子和下一集条件。
6. 分集节拍生成地点、人物、道具、行动、知情变化、对白意图和 `durationSec`。
7. 分集正文生成可表演文本，保留 eventId、characterId、propId 和上游事实。
8. 生成 `EpisodeProductionManifest`，把正文转换为制作事实清单。

### 3.2 Agent 的写入方式

Agent 调用项目工具完成以下动作。

- 读取当前作品和指定版本
- 读取上游已审核产物
- 创建候选 revision
- 保存局部 patch
- 请求审核
- 应用用户选中的修复建议
- 生成生产清单
- 查询后台任务和失败原因

Agent 不能直接覆盖当前版本。候选稿需要用户采用或满足项目配置的低风险自动采用条件。事实、人物关系、结局、锁定台词和作者锁定字段始终需要人工确认。

### 3.3 旧入口兼容

现有旧链路 `parse_script → character_bible → storyboard → images → videos/audio → export` 继续保留，用于兼容历史项目。旧入口生成的内容先投影为草稿 `EpisodeProductionManifest`，要求审核和确认后才能进入付费生成。

旧链路不能绕过新写作工作区的版本来源。旧 `script` artifact 与 `WritingArtifact` 必须分别记录来源类型和 revisionId。

## 4. EpisodeProductionManifest

它是单集生产事实清单，不承担最终镜头语言和生成提示词创作。

```ts
interface EpisodeProductionManifest {
  manifestId: string
  projectId: string
  episodeId: string
  scriptRevisionId: string
  planRevisionId?: string
  specificationRevisionId: string
  dependenciesHash: string
  sourceHash: string
  episode: {
    order: number
    title: string
    targetSeconds?: number
    estimatedSeconds: number
    durationTolerance?: number
  }
  scenes: SceneManifest[]
  cast: CastManifest[]
  locations: LocationManifest[]
  props: PropManifest[]
  audioPlan: AudioManifest
  storyboardSource: StoryboardSourceManifest
  blockers: ProductionBlocker[]
  approvals: ProductionApprovals
}
```

Manifest 必须包含以下证据。

- 正文 revision、全剧规划 revision、需求规格 revision
- contentHash 和 dependenciesHash
- 场次 locationKey、空间锚点、轴线、在场人物、道具和起止状态
- 角色资产、服装版本、声纹引用和 seed 状态
- 场景资产、道具资产、状态链和参考图状态
- 台词块、speaker、估算时长、OS、VO、电话、环境音和动作音
- 原文行号、actionRefs、未覆盖原文和待确认项
- 过时审核、未绑定资产、未知任务、时长超限、人工锁和安全问题

当前 `writingProductionManifest()` 可以作为基础，但必须补上上游 revision 和依赖 hash，避免全剧规划替换后旧清单仍被误判为有效。

## 5. 整集生产工作区

整集工作区是项目核心功能，Agent 可以调用它，用户也可以完全手动操作。

### 左侧资产区

按角色、场景、道具、群像、未分组和当前集分组。每项显示主图、版本、审核状态、已绑定镜头和缺失用途。支持从资产反查镜头，也支持从镜头反查资产。

### 中央片段区

显示选中片段的场景、片段目标时长、片段内镜头、台词、动作、声音、资产引用和提示词。界面可以显示 `@资产名`，提交前必须编译为真实 assetId、mediaHash、槽位和用途。

### 底部整集时间线

显示本集全部片段、目标时长、实际时长、状态、失败原因、选中结果和前后依赖。片段时长由项目配置和供应商能力决定，可以出现 5、6、8、9、10、11 或 12 秒。

### 右侧任务区

显示排队、生成中、已完成、失败、未知和已采用数量。显示预算、等待时间、当前阶段、停止后续步骤、继续任务和失败片段入口。刷新后恢复同一任务状态。

### 整集操作

- 生成本集
- 试拍当前片段
- 试拍最难片段
- 只调整分镜
- 只重新绑定资产
- 继续下一集规划
- 本集完成后继续下一集

每个操作都要显示实际作用对象、预计成本和会影响的下游版本。

## 6. 可配置时长分镜

### 6.1 BeatUnit

`BeatUnit` 是逻辑分镜单元，保存 `durationSec`、对白原文、镜头目的、连续性、声音、资产引用和钩子。项目采用 15 秒时，可以使用 `Beat15` 作为显示名称。项目可以改成 10 秒或其他时长，不需要重建分镜系统。

```ts
interface StoryboardUnitSpec {
  targetDurationSec: number
  minDurationSec: number
  maxDurationSec: number
  dialoguePolicy: "fixed_count" | "rate_based"
  minDialogueBlocks?: number
  maxDialogueBlocks?: number
  hookPolicy: "every_unit" | "episode_end_only"
}
```

当前推荐的 15 秒 Profile 使用 6 至 10 句、每镜推进、每镜钩子、首段冲突和原文逐字保留。其他时长按项目的 dialoguePolicy 和实测语速计算。

### 6.2 RenderSegment

`RenderSegment` 是供应商调用段。它记录目标时长、请求档位、实际媒体时长、素材槽位、提示词、任务回执和覆盖状态。它映射到现有时间分镜 JSON 和 GenerationTask，不默认新建主表。

## 7. 供应商能力与 Muse

每个视频配置都必须有能力表。

```ts
interface VideoProviderCapability {
  provider: string
  model: string
  requestableDurations: number[]
  maxRequestSeconds: number
  actualDurationSource: "media_probe" | "provider_receipt"
  maxReferenceItems: number
  supportsFirstLastFrame: boolean
  supportsMultiReference: boolean
}
```

当前自部署 Muse 约束如下。

- 单次最长请求 10 秒
- 文档档位 5、6、8、10 秒
- 实际成片时长由模型决定，必须探测媒体
- 图片、视频、音频和文档合计最多 10 个参考项
- 起始图占 1 个名额，最多再传 9 个参考项
- 当前路径不支持首尾帧组合

目标逻辑时长 15 秒时，Muse 默认拆为 `10+5`。项目目标时长 10 秒时，可以使用一个 10 秒段。其他供应商使用自己的能力表，不能把 Muse 规则复制过去。

超出参考上限时生成前阻断。系统列出槽位、用途、assetId 和可移除项，不能静默截断或改变图号。

## 8. 角色复合卡与派生参考

### 8.1 CharacterCard 主资产

一张复合角色卡包含：

- 面部特写
- 正面全身
- 侧面全身
- 背面全身
- 配色板
- 服装和材质
- 身高比例
- 身份细节

这张卡适合画布、人工审核、角色锁定和跨镜参考。每个角色的不同服装状态建立独立卡片。

### 8.2 CharacterReferenceSet

从主卡派生单人正面、侧面、背面、面部和局部参考图。供应商支持复合板时可以使用主卡。供应商容易复制宫格布局时，优先使用派生裁图。

角色声纹使用现有 `Character.voiceId`、`voiceProvider` 和音频资产。视觉 seed、声纹 ID 和锁定状态写入现有角色或资产 metadata，并绑定版本。

## 9. Agent 层级与边界

### 9.0 三层对象模型

这里的“创作 Agent”不是一个必须经过的单一节点，而是三类对象的统称。产品设计、权限和验收都按下面三层处理。

| 层 | 对象 | 是否可关闭 | 作用 | 是否能独立完成项目阶段 |
| --- | --- | --- | --- | --- |
| 项目基础层 | 项目领域服务、版本、审核、资产、任务、预算、导出 | 否 | 保存事实、校验门禁、执行真实任务和恢复状态 | 是，提供手动入口 |
| 交互入口层 | 对话框里的主创作 Agent | 是，可替换或不用 | 用自然语言理解意图，读取上下文，调用受限项目工具，返回真实回执 | 否，它是加速入口 |
| 专业工作流层 | 分镜、导演、资产提取、连续性、提示词、预算、质检等专业 Agent | 按阶段启用 | 执行某个明确阶段的分析、编排、审核或计划 | 是，可以由按钮、后台任务或工作流直接调用 |

因此，关闭对话框主创作 Agent 不会关闭任何专业 Agent，也不会影响手动编辑、审核、生成、失败恢复和导出。专业 Agent 也不能要求主创作 Agent 在线才能运行。三层对象都通过同一套项目工具和领域服务写入同一事实源，不能各自维护一份剧本、资产或分镜。

### 9.1 主创作 Agent

主创作 Agent 就是项目中的对话框助手。它负责理解用户短指令、读取当前项目上下文、提出规划建议、调用项目工具和反馈真实回执。它适合“继续第 8 集”“帮我检查这个角色”“先试拍第 2 个片段”这类自然语言入口。

它可以关闭、替换或限制权限。关闭后不影响专业 Agent、手动工作区和后台制作任务。

### 9.2 专业工作流 Agent

这些 Agent 可以作为正式阶段步骤存在，按项目工作流配置运行。

- 需求解析 Agent
- 故事架构 Agent
- 骨架审核与修订 Agent
- 全剧规划 Agent
- 分集大纲 Agent
- 节拍规划 Agent
- 正文 Agent
- 对白表演润色 Agent
- 剧本终审 Agent
- ProductionManifest Builder
- 资产提取与绑定 Agent
- 时间分镜编排 Agent
- 时间分镜导演 Agent
- 连续性监督 Agent
- 提示词编译 Agent
- 生产就绪和预算 Agent
- 视觉质检 Agent
- 声音质检 Agent
- 交付检查 Agent

专业 Agent 的运行入口可以是阶段按钮、批量任务、后台恢复任务或工作流配置。主创作 Agent 只是其中一种调用方式。

### 9.3 必须存在的基础服务

以下能力由项目服务和校验器保障，不能依赖某个 Agent 是否在线。

- 版本、revision、contentHash 和 dependenciesHash
- 人工锁、审核绑定和过时状态
- 资产版本、媒体哈希和镜头绑定
- 供应商能力表和参考槽位预检
- 预算计算、幂等键和未知结果恢复
- 权限隔离、内容安全和导出完整性
- 手动编辑、保存、回滚和后台任务恢复

### 9.4 创作阶段 Agent

- 需求解析 Agent
- 故事架构 Agent
- 骨架审核与修订 Agent
- 全剧规划 Agent
- 分集大纲 Agent
- 节拍规划 Agent
- 正文 Agent
- 对白表演润色 Agent
- 剧本终审 Agent

### 9.5 生产阶段 Agent

- ProductionManifest Builder
- 资产提取与绑定 Agent
- 时间分镜编排 Agent
- 时间分镜导演 Agent
- 连续性监督 Agent
- 提示词编译 Agent
- 生产就绪和预算 Agent
- 视觉质检 Agent
- 声音质检 Agent
- 交付检查 Agent

图片、视频、配音和导出优先复用现有 workflow steps，不重复拆成同名 Agent。专业 Agent 负责判断和编排，生成步骤负责调用真实服务和保存回执。

### Agent 禁止事项

- 直接修改项目当前版本
- 绕过人工锁和审核门
- 直接创建外部付费任务
- 在未知结果后自动重复提交
- 在资产提取阶段凭空补写外貌、材质和剧情
- 修改用户锁定台词、事实、关系和结局
- 读取其他用户或其他项目内容

## 10. 版本、审核与失效

每个产物绑定：

- `revisionId`
- `contentHash`
- `dependenciesHash`
- `sourceRevisionId`
- `createdBy`
- `operationId`
- `status`

状态包括 `draft`、`candidate`、`review`、`approved`、`locked`、`stale`、`failed_retryable`、`unknown_external_result` 和 `blocked_manual`。

上游修改使用 `story-dependencies.ts` 计算影响范围。骨架改变角色或事实时只让受影响事件和分集失效。全剧规划改变故事线时沿因果链失效后续内容。当前集正文修改时只让当前集 Manifest、时间分镜、资产计划和生成计划失效。

旧稿、旧报告、旧资产和旧任务保留，恢复操作创建新版本，不删除历史身份。

## 11. 质量门禁

| 门 | 条件 |
| --- | --- |
| G0 | 需求基线和规格确认 |
| G1 | 当前骨架审核通过 |
| G2 | 全剧规划五视图一致，终局兑现承诺 |
| G3 | 当前集大纲、节拍、正文审核通过 |
| G4 | Manifest 来源、依赖、资产、声音和阻塞项有效 |
| G5 | 时间分镜按当前 StoryboardUnitSpec 通过，原文覆盖、台词、动作、钩子和连续性有效 |
| G6 | 导演和生产预检通过，模型能力、预算、槽位和幂等键有效 |
| G7 | 成片技术、内容、安全和导出完整性通过 |

技术通过、内容通过、人工待看和外部未知必须分别显示。

## 12. 项目当前缺口与实现顺序

### MVP-A 项目核心创作能力

- 需求基线和规格保存
- 骨架、全剧规划、分集大纲、节拍和正文手动编辑
- 逐阶段审核、修订、历史和人工锁
- 完整 `EpisodeProductionManifest`
- 规划变更影响分析

### MVP-B 生产转换能力

- Manifest 到时间分镜的适配
- 可配置 `StoryboardUnitSpec`
- 角色、场景、道具、声纹和 seed 绑定
- 整集片段时间线
- 刷新恢复和失败重试

### MVP-C 视觉生产能力

- CharacterCard 复合角色卡
- 场景四视图、俯视布局和 SceneMaster
- 道具状态链
- 导演空间图、轴线和连续性检查
- 提示词槽位编译

### MVP-D 生成和质检能力

- 供应商能力表
- Muse 10 秒和 5/6/8/10 档位
- 参考素材 10 槽位预检
- GenerationPlan、预算闸门和未知结果恢复
- 图片、视频、配音、剪辑和导出质检

### MVP-E 主创作 Agent 与专业 Agent 接入

- 对话框主创作 Agent 读取项目上下文
- 主创作 Agent 生成候选或局部 patch
- 专业 Agent 作为阶段工作流运行
- 所有 Agent 调用同一项目工具保存和审核
- 所有 Agent 显示真实操作回执
- 所有 Agent 支持停止、失败续跑和历史回看

基础项目功能必须先于 Agent 自动化完成。主创作 Agent 关闭后，专业 Agent 和所有核心工作区仍可用。

## 13. 验收范围

### 单元和服务

- 手动编辑与 Agent 候选写入同一 revision
- 人工锁阻止越权修改
- 旧审核在依赖变化后变 stale
- Manifest 绑定正确的上游版本和 hash
- BeatUnit 时长策略按项目配置工作
- 供应商能力表阻止非法时长和参考超限
- Muse 结果按真实媒体时长判断覆盖状态
- 未知外部任务不会自动重提

### PostgreSQL

- 版本、审核、资产绑定和任务状态持久化
- 并发保存采用 CAS 或等价保护
- 失败恢复不覆盖新版本
- 项目和用户权限隔离
- 影响分析只使必要下游失效

### 桌面与移动端

- 375px 和 1440px 的手动工作区
- Agent 可关闭且不影响手动操作
- 保存、审核、生成、失败和恢复状态明确
- 整集时间线可滚动和定位
- 资产与分镜双向跳转
- 刷新后恢复后台状态

## 14. 最终产品原则

1. 项目核心功能优先，主创作 Agent 自动化随后。
2. 手动、主创作 Agent 和专业 Agent 使用同一套项目工具。
3. 每个阶段都能停下来人工修改。
4. 每个生成任务都能追溯到原稿、规划、资产和提示词版本。
5. 每个外部失败都保留原输入和真实状态。
6. 每个供应商都使用自己的能力表。
7. 15 秒只是默认 Profile，项目时长由配置决定。
8. 复合角色卡是主资产，单视角图按供应商用途派生。
9. 质量报告绑定版本证据，过时报告不能继续放行。
10. 导出完整、技术通过、内容通过和人工看完分别表达。
