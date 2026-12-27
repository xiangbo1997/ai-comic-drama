# video-shotcraft × ai-comic-drama 当前项目集成审计

> 目的：只做设计研究，评估如何把 `video-shotcraft` 的确定性动效、声音、可编辑工作台与当前 AI 漫剧生产链路结合。本文没有修改 `app/src`、Prisma schema 或数据库。
>
> 审计基线：当前项目工作区和本地拉取的 `.codex/artifacts/video-shotcraft`。参考仓库的代码、文档和脚本只作为设计证据，不代表已经接入当前产品。

## 1. 两个项目解决的问题不同

| 维度 | ai-comic-drama 当前项目 | video-shotcraft | 设计含义 |
|---|---|---|---|
| 主目标 | 从剧本、角色和分镜生成漫剧片段，管理版本、资产、任务、配音和整集导出 | 用真实页面截图、动效配方和 Remotion 代码制作确定性的产品宣传片 | 不能把 shotcraft 当成视频生成供应商。应把它视为一种“确定性渲染模式”和一套镜头设计方法 |
| 画面事实源 | `Scene`、时序分镜修订、`VideoBoard` 卡片、视频编辑时间线 | `SHOTS`/`CAPTIONS`/`SFX`/`WORKBENCH` 清单与 Remotion 组件 | 当前项目需要一个可追溯的渲染清单，避免仅靠生成任务或自由文本描述 |
| 媒体生成 | 外部图像、视频、音频模型 + FFmpeg 合成 | 浏览器/Remotion 逐帧代码绘制，页面截图是素材 | 建议通过 `RenderEngine` 适配层接入，默认不改变既有 AI 片段链路 |
| 编辑交付 | 当前已有视频板、单轨编辑时间线、成片导出与剪映草稿 | 多轨浏览器工作台、JSON 工程、Remotion 重新渲染、剪映草稿 | 先引入多轨清单和属性面板概念，再决定是否运行 Remotion 工作台 |

参考证据：`video-shotcraft/README_CN.md` 的“它做什么”“动效工作台”“你会拿到什么”章节；`video-shotcraft/SKILL.md` 的三种创作模式；当前项目 `ARCHITECTURE.md` 的七步流水线说明。

## 2. 当前项目已有的事实层和不可破坏依赖

### 2.1 项目、分镜和剧本版本

- `Project` 保存 `seriesId`、`episodeNumber`、`aspectRatio`、`generationParams`，并与 `Scene`、`WorkflowRun`、`VideoEditTimeline` 关联。见 `app/prisma/schema.prisma:256-293`。
- `Scene` 已保存描述、对白、旁白、时长、镜头语言、地点、人物选取、图片/视频/音频 URL 和三类生成状态。见 `app/prisma/schema.prisma:400-471`。
- `TimedStoryboardRevision` 保存用户和 scope 下的时序分镜版本与 JSON 文档。见 `app/prisma/schema.prisma:1516-1526`。
- `openEpisodeWorkbench` 以当前时序分镜 revision、episodeId 和来源校验为准，使用稳定 operationId 复用同一画板，建立一集一个 `VideoBoard` 项目，并记录 segment 到 card 的回执。见 `app/src/services/episode-workbench.ts:28-181`。

**不可破坏的约束**

1. 一集的制作画板必须绑定明确的剧本/分镜 revision，不能把宣传片的截图工程覆盖到原有 `Scene`。
2. 重入同一版本复用现有画板，新版本必须另建或显式产生新版本，保留已有编辑和历史。
3. 外部媒体 URL 需要经过当前用户、项目、版本和用途校验，不能因为导入 shotcraft 素材而绕过资产门禁。

### 2.2 视频画板和异步生成

- `VideoBoard` 文档以卡片为核心，卡片含 prompt、direction、references、时长、画幅、前驱卡和起画图。schema 同时校验引用去重、起画图来源和前驱循环。见 `app/src/lib/video-board.ts:11-140`。
- 导演设置已经包含意图、站位、道具、景别、机位、运镜、焦段、构图、光线、表演和切点，并支持 stateBefore/stateAfter 与 timed cues。见 `app/src/lib/video-board-direction.ts:13-57`。
- 画板保存有 revision 和 operationId，生成、候选、尝试、重试、优化、上传和 artifact 表已存在。见 `app/prisma/migrations/20261209060000_video_board/migration.sql:1-55` 和 `app/prisma/sql/video-board-generation.sql:1-52`。
- 生成路由采用 GET/POST，提交返回异步状态，前端保存、未知状态和重试均有显式处理。见 `app/src/app/api/projects/[id]/video-board/generate/route.ts:13-77` 和 `app/src/components/video-board/VideoBoardWorkspace.tsx:330-410,719-809`。

**设计结论**：shotcraft 的镜头配方应落在 `VideoBoardCard.direction` 或一个独立的渲染清单中，不能把配方当作新的生成任务类型直接写入 `Scene.videoUrl`。

### 2.3 视频剪辑和导出

- `VideoEditClip` 目前是单轨片段模型，包含 `sceneId`、来源版本、媒体 URL、入出点、变速、对白起点、滤镜和出场转场。见 `app/src/lib/video-edit.ts:46-121`。
- `VideoEditTimeline` 是项目级单行 JSON，带 version。见 `app/prisma/schema.prisma:1543-1549`。
- `updateVideoEditTimeline` 会探测视频/音频、检查资产下游快照、验证对白是否落在片段内，并在并发版本不一致时拒绝覆盖。见 `app/src/services/video-edit.ts:38-70,73-159,221-281,283-430`。
- 成片导出 `exportProjectVideo` 支持音频、字幕、片头尾卡、AI 标识、调色、时间线范围和审核绑定，并以 `GenerationTask` 持久化异步导出。见 `app/src/services/project-video-export.ts:87-228`。
- 剪映草稿组装服务已经能下载并去重素材、探测视频尺寸、生成视频/图片/音频/字幕轨和 BGM。见 `app/src/services/jianying-draft.ts:72-109,162-204,215-260`。它当前面向 `Scene` 和 `VideoEditClip`，不是 Remotion 工程清单。

**当前缺口**：编辑模型没有独立的 `overlay`、`sfx`、`bgm`、`caption` 多轨，也没有可由属性面板驱动的镜头参数 schema。`generationParams` 虽可存背景音乐和导出样式，但缺少与时间段、来源和内容哈希绑定的统一清单。

## 3. 从 video-shotcraft 可借鉴的能力

### 3.1 结构化镜头配方

参考仓库把镜头卡作为“用途、限制、推荐时长、实现源码和样片”的组合。`README_CN.md` 说明有 124 张配方卡、150 个镜头，按 10 类组织。`references/pipeline.md` 要求先做产品简报、视觉方向、功能到镜头映射、分镜，再落地实现。

**适配设计**

- 新增概念 `ShotRecipeRef`，只保存 recipeId、版本、适用模式、时长范围、输入槽位、输出能力和版权/来源信息。
- `VideoBoardCard` 继续保存用户可见的 prompt、direction 和 references。recipeId 作为可选字段，不取代现有字段。
- 对 AI 漫剧，首批只把“节奏、转场、字卡、聚焦、镜头运动”等配方转译为 prompt 约束或后期 overlay。不要把产品宣传片里的页面截图配方强塞进角色连戏镜头。

### 3.2 同源时间线清单

`references/workbench.md:37-80` 定义 `WORKBENCH` 清单，镜头、转场、字幕、overlay、SFX 和 BGM 都由同一份时间表派生，利用 `revision` 或内容哈希判断工程是否为同一版本。

**适配设计**

- 定义项目级 `VideoCompositionManifest` 作为导出前的只读快照，包含 `sourceRevisionId`、`timelineVersion`、`fps`、`width`、`height`、`tracks`、`assetRefs`、`captionCues`、`audioCues`、`renderEngine` 和 `manifestHash`。
- 第一阶段不建新主表。将 manifest 作为 `VideoBoardArtifact.inputSnapshot` 或 `GenerationTask.input/output` 的版本化 JSON，沿用现有 artifact/任务历史。确认字段稳定、查询有需求后再建表。
- 现有 `VideoEditTimeline.clips` 投影为 `visual` track，旧导出路径继续读取它。新多轨字段放在 manifest 中，避免一次性破坏旧 JSON。
- 每次保存或导出记录输入哈希和来源 revision，若来源分镜、资产媒体哈希或编辑版本变化，则旧 render/preview 标记 stale，禁止静默复用。

### 3.3 多轨浏览器工作台

参考仓库 `workbench/GUIDE.md` 描述顶栏工程操作、素材库、预览、属性面板和多轨时间线；`references/workbench.md:20-35` 将可编辑能力分成时间/图层、内容/样式、拆解导入三层。

**适配设计**

- 沿用当前 `VideoBoardWorkspace` 的编辑、素材、预览和任务 pane，增加一个“交付工作台”模式，而不是替换现有视频板。
- 桌面布局建议左侧素材/配方库，中间多轨时间线和预览，右侧属性/质检/任务。移动端沿用当前片段选择框和单列 pane，先编辑单条轨道再展开多轨。
- 第一版只开放安全的语境级属性：文案、颜色、字号、显示位置、音量、开关、片段时长和变速。把缓动曲线、相机路径、模型提示词等“节奏命门”锁在 recipe 内，避免用户调坏已验收动效。
- 保存、生成、渲染、失败、未知和恢复沿用当前 operationId、expectedVersion、lease/任务状态和刷新恢复文案。不能把浏览器临时 JSON 当成事实源。

### 3.4 声音和素材来源清单

`references/sound-design.md`、`references/sfx-sourcing.md` 和 `references/jianying-export.md` 要求 BGM/SFX 与镜头时间线绑定，并记录许可证和署名。参考仓库强调声音在画面时间线锁定后再设计。

**适配设计**

- 扩展 `VideoCompositionManifest.audioCues`，每条包含 track、assetId/objectKey、fromMs、durationMs、volume、peakOffset、license、attribution 和 contentHash。
- BGM 继续兼容当前 `generationParams.backgroundMusic`。新清单只做显式时间段和来源快照，不改变旧项目默认行为。
- SFX 首期只支持已上传或已审库内的音频，禁止将外部 URL 直接写入导出。Freesound 等外部搜索只生成候选和许可证信息，下载后才可进入项目素材库。
- 导出和剪映草稿共享同一 `audioCues`，避免 Remotion/FFmpeg/剪映各自手抄时间点。

### 3.5 确定性渲染和逐帧验收

参考 `references/pipeline.md` 阶段 5 要求时间表单一事实源、固定种子、纯函数、单浏览器静帧检查；`references/workbench.md:131-144` 通过 `parity` 比较原始合成和工作台导入后的关键帧。

**适配设计**

- 当前 FFmpeg 合成继续作为 AI 漫剧默认引擎。新增 `RenderEngine` 接口的设计占位，允许 `ffmpeg`、`remotion` 和 `external` 三种实现，返回 mediaRef、duration、dimensions、contentHash 和 verification。
- 新工作台或宣传片模式可选 Remotion，整集漫剧仍优先走现有 FFmpeg，避免在高并发视频生成路径引入浏览器渲染资源峰值。
- 质量检查至少复用现有 `video-quality`、`export-verification` 和 `export-media-review`，再增加帧级规则：黑屏/停帧、画幅、文字安全区、字幕/overlay 可见性、音频峰值和时间线覆盖率。
- 对 Remotion 工程提供“导入后 parity”检查。对 FFmpeg 路径提供 manifest 与实际媒体的 ffprobe/哈希/时长核对，不宣称像素级一致，除非同一渲染引擎完成对照。

## 4. 推荐的分层架构

```text
剧本/时序分镜/VideoBoard/资产审核
              │  当前 revision + dependency hash
              ▼
VideoCompositionManifest（版本化清单）
  ├─ visual track（投影 VideoEditTimeline / Scene / VideoBoard candidate）
  ├─ caption track（复用 subtitle overrides）
  ├─ overlay track（AI 标识、字卡、贴图、转场）
  ├─ audio tracks（dialogue、narration、BGM、SFX）
  └─ recipe refs + asset refs + provenance/license
              │
              ├─ FFmpegRenderAdapter（当前整集导出）
              ├─ RemotionRenderAdapter（确定性动效/宣传片）
              └─ JianyingDraftAdapter（可编辑草稿）
              │
              ▼
RenderReceipt + VerificationReport + 可恢复任务状态
```

**边界**

- 基础事实仍由项目服务、版本、审核、资产、任务和导出保存，shotcraft 只提供 recipe/manifest/render adapter。
- Agent 负责推荐 recipe、生成候选清单、做镜头映射或质检，不直接写 `Scene` 当前 URL，不绕过人工锁和资产审核。
- `VideoBoard` 仍负责镜头创作和外部视频候选；`VideoEditTimeline` 仍负责现有片段剪辑。Manifest 是二者与导出之间的交接快照。

## 5. 分阶段设计优先级

### P0 设计冻结（不开发）

1. 明确两种模式：`episode-drama`（AI 漫剧，FFmpeg 主路径）和 `promo-deterministic`（真实页面/动效，Remotion 可选）。
2. 冻结 `VideoCompositionManifest` 字段、版本和 stale 判据。
3. 画出 `VideoEditTimeline` → manifest → FFmpeg/Jianying 的向后兼容投影。
4. 选 3 个安全示例做设计验收：单镜字卡、镜头转场、BGM/SFX cue。每个示例必须能说明来源、版本和失败恢复。

### P1 先做交付可靠性

1. 将现有剪辑时间线导出、字幕覆盖、AI 标识和 BGM 统一投影到 manifest。
2. 增加音频 cue、媒体 provenance、license/attribution 和内容哈希。
3. 导出前生成静态 manifest 预览，显示缺片、失效引用、版本冲突、时长超限和未核对任务。
4. 用现有 `GenerationTask`、`VideoBoardArtifact`、`VideoEditTimeline.version` 和 operationId 持久化，不新增平行任务表。

### P2 可视化工作台

1. 在现有 video-edit 页面增加多轨显示和属性面板，先支持字幕、overlay、BGM/SFX，再开放 recipe 卡拖拽。
2. 复用当前的预览和刷新恢复状态，显示“保存中/渲染中/完成/未知/失败”以及作用对象。
3. 支持 manifest JSON 导出/导入，但导入必须重新验证用户归属、资产 hash、来源版本和许可证，不能直接执行。

### P3 确定性动效引擎

1. 为宣传片模式单独建立 Remotion 工程运行边界和资源限额，不与视频生成 worker 共享无上限浏览器并发。
2. 迁移少量经过审计的 recipe 作为 adapter 试点，不直接复制 124 张卡到主应用。
3. 引入关键帧静帧验收与 parity 报告，成功后才开放完整 recipe library。

## 6. 风险和决策记录

| 风险 | 影响 | 设计防线 |
|---|---|---|
| 把宣传片工作流和 AI 漫剧生成混成一条链 | 破坏 Scene/资产/任务依赖，旧项目无法恢复 | mode 分层，manifest 只做交接快照 |
| 直接接入 Remotion 浏览器渲染 | CPU/内存峰值，和现有 FFmpeg 竞争 | 独立 worker/限并发，P3 才评估 |
| 多轨清单与 VideoEditTimeline 双写 | 版本漂移、导出结果不可复现 | Timeline 是旧事实源，manifest 由单一编译器生成 |
| 外部 SFX/BGM 直链 | SSRF、许可和文件消失 | 先进入项目素材库，保存 hash 与许可 |
| recipe 暴露过多参数 | 视觉质量退化，无法复现验收结果 | 只开放语境级 props，节奏参数锁定 |
| 让 Agent 直接改当前媒体 | 绕过人工锁、审核和版本门禁 | Agent 只产候选/报告/计划，写入统一项目服务 |
| 剪映与浏览器工作台都可编辑 | 用户不清楚哪份是最新 | 明确“平台工作台为主版本，剪映为外部单向交付”，导出带来源 hash |

## 7. 设计验收标准

- 能为一集现有漫剧生成一份 manifest，且能回溯到 `Project`、`TimedStoryboardRevision`、`VideoBoard`/`Scene`、`VideoEditTimeline.version` 和每个媒体 hash。
- manifest 变化能明确标记旧预览、生成候选和导出任务为 stale 或需要重新核对，不覆盖原稿和历史。
- FFmpeg 导出、剪映草稿和未来 Remotion 工作台都从同一份 cue/asset 事实生成，至少通过时长、画幅、音轨、字幕和来源校验。
- 桌面和移动端都能看到保存、渲染、完成、失败和未知状态，刷新后恢复同一 operation；失败保留输入并提供重试或回到核对入口。
- 关闭主创作 Agent 后，手动视频板、时间线、导出和失败恢复仍可独立使用。

## 8. 暂不纳入设计范围

- 不把参考仓库的 124 张配方卡直接复制进当前应用。
- 不在本轮新增 Prisma migration、API、React 组件、Remotion 工程或真实模型调用。
- 不把视频生成供应商替换为 Remotion。
- 不实现社交平台发布、Freesound 自动下载、剪映自动安装或生产部署。
