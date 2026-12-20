# video-shotcraft × ai-comic-drama 优化设计

日期：2026-12-20
状态：设计评审稿，P1 首批增量开发已落地
参考仓库：`https://github.com/Vincentwei1021/video-shotcraft.git`
固定参考提交：`3401409b9aba10977b2c37f432e45200b35ea815`
本地副本：`.codex/artifacts/video-shotcraft`

## 0. 设计结论

当前项目适合增加一层“分集镜头工作台协调层”。这一层负责把剧本、时序分镜、角色/场景/道具资产、视频候选、声音、质量报告和导出产物组织成同一份可回读的制作清单。

现有事实源继续承担核心职责。

- `TimedStoryboardRevision` 负责时序分镜版本。
- `VideoBoard` 负责镜头导演设置、提示词、参考图和视频候选。
- `VideoEditTimeline` 负责当前剪辑顺序、裁剪、变速、滤镜和转场。
- `video-synthesis`、`exportProjectVideo` 和剪映服务负责合成与导出。
- `GenerationTask`、`operationId`、资产快照和审核服务负责后台任务、幂等、权限和恢复。

video-shotcraft 的方法和能力进入协调层，形成四个可复用模块。

1. **阶段放行**：高成本生成前先做方向、输入、能力、成本和依赖预检。
2. **镜头配方**：提供适合漫剧的导演手法元数据、限制和安全可调参数。
3. **统一时间线**：把镜头、字幕、对白、旁白、BGM、SFX、转场和叠加层投影到同一版本清单。
4. **证据化交付**：质量检查、关键帧、音频 cue、来源哈希和导出文件都绑定到清单版本。

主体漫剧继续以供应商视频和 FFmpeg 为主。Remotion 作为 `promo-deterministic` 模式或片头、字卡、转场、标识等低风险层的可选渲染适配器，进入后续评估。

## 1. 证据与边界

### 1.1 参考仓库事实

| 能力 | 证据 | 对当前项目的迁移方式 |
| --- | --- | --- |
| 先做产品理解、视觉方向、功能到镜头映射、分镜放行，再进入制作 | `references/pipeline.md` 阶段 0–7 | 把方向性问题和高成本任务分开，增加生成前预检 |
| 自主创作、共同创作和模板路线分流 | `SKILL.md` 的调用范围和模式说明 | 保留手动入口，增加受控的镜头规划入口和 Agent 建议 |
| 镜头配方卡包含用途、限制、时长、参考实现和样片 | `README_CN.md` 镜头库、`references/shots/` | 建立漫剧导演手法目录，先做元数据和静态预览 |
| `Project → Track → Clip` 多轨工作台、预览、属性面板、撤销重做和工程导出 | `workbench/GUIDE.md`、`references/workbench.md` | 复用现有视频编辑入口，保存仍以服务端版本为准 |
| `SHOTS`、字幕、SFX、BGM 从同一份清单派生 | `template/src/workbench.ts`、`references/workbench.md` | 设计 `VideoCompositionManifest`，消除导出层重复抄时间点 |
| BGM 节拍网格、SFX cue、渲后回测和音频偏移记录 | `references/music-beat-sync.md`、`references/sound-design.md` | 先做只读分析、cue 表和对齐提示，保留对白优先策略 |
| plate、成片、字幕/音频轨和剪映草稿分层交付 | `references/jianying-export.md` | 扩展当前导出清单，明确烘焙层与可编辑层 |
| 独立终检按镜头和帧号给证据 | `references/final-review.md` | 技术、内容、连戏、声音和合规报告分开保存 |

### 1.2 当前项目事实

- `openEpisodeWorkbench` 已把分镜版本和集数绑定到独立视频画板，重复进入使用稳定 `operationId`，换版本保留历史。
- `VideoBoardCard` 已包含导演设置、参考图、起画图、前驱卡、来源快照和版本号。
- `EpisodeTimeline` 已能区分待保存、生成中、待核对、失败、已完成和可播放结果。
- `VideoEditClip` 已包含来源版本、入出点、变速、对白起点、滤镜、嵌入音频和转场。`VideoEditTimeline` 已有项目级版本号。
- 导出服务已有字幕、BGM、SFX、AI 标识、调色、片头尾卡、范围导出、媒体检查和剪映草稿路径。
- 当前编辑模型对独立 overlay、SFX、BGM、caption 轨道和 schema 化属性的表达仍不统一，适合先通过 manifest 读模型聚合。

### 1.3 设计边界

本设计不引入新的生成供应商，不改写已有 `Scene.videoUrl`，不绕过资产审核、人工锁、预算门禁、外部任务核对或权限检查。浏览器临时存档只能作为未提交草稿缓存，服务端版本和任务状态仍是生产事实源。

P1 首批实现保持上述边界。当前只读编译 `VideoCompositionManifest`，并在现有视频画板中增加生成前预检摘要。清单和预检分别通过现有鉴权边界提供读取接口，未新增持久化表、生成供应商、Remotion worker 或付费任务入口。

参考仓库为 Apache-2.0。Remotion、Freesound 音效、BGM 和剪映工具各有独立许可与实测边界。任何资源进入主项目前都要完成许可证、来源、哈希和平台兼容审查。

## 2. 目标架构

```text
剧本 revision / 时序分镜 revision / 资产审核
                    │
                    ▼
      VideoBoard 镜头卡与候选结果
                    │
                    ▼
      VideoCompositionManifest（版本化交接快照）
        ├─ visual track：VideoEditTimeline 投影
        ├─ caption track：字幕与台词覆盖
        ├─ overlay track：片头尾卡、AI 标识、贴图、转场
        ├─ audio tracks：对白、旁白、BGM、SFX
        ├─ recipe refs：导演手法与安全参数
        ├─ provenance：来源版本、媒体哈希、许可证
        └─ verification：预检、质量报告、导出回执
                    │
        ┌───────────┼───────────┐
        ▼           ▼           ▼
 FFmpeg 合成   可选 Remotion   剪映/剪辑清单
                    │
                    ▼
       RenderReceipt + VerificationReport
```

`VideoCompositionManifest` 首期作为 `VideoBoardArtifact.inputSnapshot` 或 `GenerationTask.input/output` 的版本化 JSON 生成。字段稳定、查询量和历史回读需求明确后，再评估独立数据表。

### 2.1 两种制作模式

| 模式 | 主画面来源 | 默认渲染器 | 适用入口 |
| --- | --- | --- | --- |
| `episode-drama` | 供应商视频、图片、配音和现有镜头结果 | FFmpeg | 时间分镜、整集制作、视频画板、视频剪辑 |
| `promo-deterministic` | 真实页面截图、素材卡、程序化动效 | Remotion 可选 | 产品宣传片、片头、字卡、转场、品牌片 |

两种模式共享版本、资产、任务、预检、质量和导出契约。模式字段用于选择渲染适配器和可用 recipe，避免让产品宣传片假设渗入漫剧生成路径。

## 3. 设计数据合同

下列对象是设计接口，不代表当前已经落库。

### 3.1 `VideoCompositionManifest`

| 字段组 | 内容 |
| --- | --- |
| 身份 | `projectId`、`episodeId`、`mode`、`manifestRevision`、`manifestHash` |
| 来源 | `scriptRevisionId`、`storyboardRevisionId`、`videoBoardVersion`、`timelineVersion` |
| 画布 | `fps`、`width`、`height`、`aspectRatio`、`targetDurationMs` |
| 镜头 | 每镜 `shotId`、`sceneId`、起止时间、源版本、当前候选、前驱/尾帧依赖、状态 |
| 轨道 | visual、caption、overlay、dialogue、narration、BGM、SFX |
| 资源 | `assetId`、`mediaId`、`mediaHash`、用途、来源、许可证、署名 |
| 预检 | 模型能力、时长、参考槽位、积分估算、缺项、未知任务、版本冲突 |
| 验证 | 关键帧、ffprobe 结果、音频 cue、质量报告、导出回执 |
| 引擎 | `ffmpeg`、`remotion` 或 `external`，加版本与运行限制 |

生成、编辑、预览和导出都接收 `manifestRevision + manifestHash`。上游变更后旧预览、旧质量报告和旧导出标为 `stale`，用户可以查看历史或以当前版本重新开始。

### 3.2 `ShotRecipeRef`

- `recipeId`、`recipeVersion`、分类和适用模式
- 叙事目的、适用景别、适用画幅和推荐时长
- 输入槽位，例如角色主图、地点、道具、起画图、尾帧、字幕和音频
- 可调参数，例如文案、字号、颜色、位置、音量和片段时长
- 固定质量参数，例如镜头动作弧、缓动、关键节奏和安全区
- 失败案例、替代手法、静态预览、来源和许可证

首批目录使用“起镜、人物入场、关系反应、道具特写、地点建立、动作衔接、情绪转折、对白字幕、收尾”九类。网页宣传片中的具体名称和代码只作为运动语法研究材料。

### 3.3 `ShotCard`、`MediaVariant`、`QualityReport`

`ShotCard` 保存脚本证据、计划/实际时长、导演意图、镜头语言、台词/旁白、字幕策略、资产引用、候选、当前采用版本和阻塞原因。

`MediaVariant` 保存候选类型、`sourceRevisionId`、`inputHash`、供应商/模型、`operationId`、尝试次数、媒体哈希、探测时长/画幅、质量报告和替代关系。

`QualityReport` 保存检查项、证据帧/时间码、输入哈希、技术状态、内容状态、连戏状态、声音状态、合规状态、阻断级别和建议动作。报告只读，修复必须生成新版本。

### 3.4 `BeatMap` 与 `AudioCue`

`BeatMap` 保存音频 revision、BPM、相位、拍点、强弱段、置信度和分析版本。`AudioCue` 保存镜头归属、动作说明、目标时间、峰值偏移、裁切、音量、来源哈希和许可证。

节拍线先作为建议层。对白、旁白和人工锁定镜头拥有优先级，自动吸附只在用户明确执行时发生。镜头时长或顺序变化后，相关字幕和 SFX cue 标为需要重新对齐。

### 3.5 `ExportManifest`

导出清单至少列出审阅片、干净片、字幕文件、音频 cue/轨道、镜头表、媒体哈希、AI 标识状态、剪映草稿或剪辑清单、失败项和下载回执。所有产物引用同一 `manifestRevision`。

## 4. 用户流程与页面设计

### 4.1 入口和预检

入口沿用时间分镜、整集制作和视频剪辑页面。进入后先展示当前剧本版本、分镜版本、制作版本、画幅、目标时长、资产状态、已完成镜头、预计积分和阻塞项。

主要动作使用明确对象名。

- “开始镜头规划”
- “继续当前制作版本”
- “只查看已完成镜头”
- “去补齐第 3 镜首帧”
- “核对第 5 镜未知任务”
- “重新运行连戏检查”

预检不提交模型任务。缺资产、过期审核、时长越界、参考槽位超限和未知回执要在动作附近说明原因与可执行处理。

### 4.2 镜头计划页

- 左侧按场次显示镜头，支持“下一处待处理”“只看缺参考”“只看失败”“只看过期”。
- 中央显示静态分镜卡、当前候选和预览。
- 右侧显示导演设置、素材引用、提示词证据、连戏依赖和历史版本。
- 镜头卡显示镜号、原文证据、计划时长、景别、机位、运镜、台词/旁白、首帧/尾帧和候选状态。
- 顶部动作使用“保存镜头计划”“保存并进行预检”“撤销本次编辑”。

镜头属性只开放语境字段。模型敏感参数、节奏常量和质量门禁保留在 recipe 或服务端白名单中。

### 4.3 低成本试剪与候选比较

先提供静态首帧/尾帧、已有配音、字幕和 BGM 的试剪，必要时再提交单镜低清视频。每镜最多并列三种候选，显示输入版本、参考图顺序、供应商/模型、实际时长、积分、任务状态和质量报告。

候选动作包括“预览候选”“并排比较候选”“选为当前版本”“保留为历史版本”“重试当前镜头”。采用候选后，依赖该镜头尾帧或时长的后续镜头显示受影响范围。

### 4.4 音画时间轴

时间轴分为三层。

1. 叙事层：场次、镜头、对白、旁白和字幕。
2. 声音层：BGM、环境声、SFX 和音频峰值。
3. 辅助层：节拍线、切点建议、连戏依赖、质量标记和版本边界。

预览、审阅片、FFmpeg 合成和剪映清单都从同一 cue 表派生。工作台不把旧时间码静默复制到新版本。

### 4.5 质量与交付

左侧按镜头列出技术、内容、连戏、声音、版本和合规检查。中央显示证据帧、时间码、日志和输入摘要。右侧提供“重新生成当前镜头”“采用上一版候选”“重新核对尾帧”“打开字幕编辑”等动作。

导出按钮说明作用对象。

- “导出当前整集 MP4”
- “导出带时间码审阅片”
- “导出干净片”
- “导出剪映工程”
- “下载本集字幕”

等待时按钮持续显示动作和加载状态。失败时保留输入内容，显示是否可能扣费、失败原因和下一步。刷新后从服务端恢复状态。

### 4.6 移动端

375px 视口采用“镜头列表 → 编辑 → 素材 → 预览 → 质检”的单列切换。时间线默认只展示当前镜头和前后邻镜，打开“展开整集时间线”后再滚动查看全局。任务状态和阻塞动作固定在当前镜头入口附近。

## 5. 镜头状态机

```text
DRAFT
  -> PREFLIGHT_BLOCKED       缺素材、版本冲突、能力越界或过期审核
  -> READY_FOR_PREVIEW       输入完整，可执行低成本试剪
  -> PREVIEWING              试剪或候选生成中
  -> CANDIDATE_REVIEW        已有结果，等待采用或质检
  -> ADOPTED                 用户选定当前候选
  -> QUALITY_BLOCKED         技术、内容、声音或连戏未通过
  -> READY_FOR_EXPORT        当前镜头通过必检
  -> EXPORTED                已进入导出清单

PREVIEWING -> UNKNOWN        已提交但回执未知
UNKNOWN -> VERIFYING         只查询原 operationId
VERIFYING -> CANDIDATE_REVIEW | FAILED
FAILED -> RETRYING           错误分类允许重试
RETRYING -> PREVIEWING | FAILED
ADOPTED -> STALE              来源或依赖版本变化
STALE -> DRAFT               以当前版本重新规划
```

整集只有在必检镜头全部处于 `READY_FOR_EXPORT` 或 `EXPORTED`，且不存在 `UNKNOWN`、`QUALITY_BLOCKED`、`STALE` 和缺媒体时，才显示可交付。

## 6. 分期路线

### P0：冻结设计和只读预检

设计交付物：模式分层、manifest 字段、来源/哈希/stale 规则、页面信息架构、状态词典、预检回执、桌面和移动端线框。此阶段不增加生成能力。

### P1：统一交接清单和镜头证据

把现有 `VideoEditTimeline`、字幕覆盖、AI 标识、BGM、SFX、资产快照和导出记录投影为 manifest。加入生成前能力/成本/引用预检和镜头级证据抽屉。优先复用 `VideoBoardArtifact`、`GenerationTask`、`operationId` 和现有版本字段。

### P2：候选比较和工作台

在现有视频编辑入口增加多轨视图、镜头卡、属性面板、候选比较、采用/历史/过期状态和服务端保存。首期开放字幕、overlay、BGM/SFX、裁剪、变速和转场，确保旧时间线继续可读。

### P3：音画节奏与质量门禁

加入 BGM 只读分析、AudioCue、对白优先吸附、逐镜技术/内容/连戏/声音报告、关键帧证据和整集交付门禁。节拍自动重排留到证据充分后评估。

### P4：交付包和受控动效预设

统一生成审阅片、干净片、字幕、音频清单、镜头表、哈希和剪映工程。先引入少量经过许可和验证的片头、字卡、转场 recipe，再评估 `promo-deterministic` 的独立 Remotion worker。

## 7. 验收设计

### 7.1 用户体验

- 首次进入工作台能看到脚本/分镜/制作版本、未处理镜头数、阻塞原因和下一步。
- 所有保存、预检、生成、采用、质检、渲染和导出按钮都显示作用对象与加载状态。
- 刷新、关闭页面和 worker 重启后恢复服务端真实状态，不重复提交。
- 失败提示回答失败原因、扣费可能性和下一步动作，并保留已输入内容。
- 1440px 与 375px 都能完成查看镜头、比较候选、采用结果和返回整集。

### 7.2 数据与可靠性

- 快速重复提交只产生一个 `operationId` 和一次扣费动作。
- 未知回执只查询原操作，确认后再决定成功或失败。
- 新剧本/分镜/资产版本保留旧候选和旧报告，当前指针不被静默覆盖。
- 上一镜尾帧变更只使受影响的后续镜头过期。
- 对白变化只使相关字幕、音频和依赖镜头失效。
- 导出中断保留已完成文件，失败镜头可以单独重试。

### 7.3 质量门禁

- 每镜都有输入摘要、媒体哈希、质量报告和版本号。
- 技术、内容、连戏、声音和合规状态分别展示。
- 质量报告与 `mediaVariantId + inputHash` 绑定，输入变化后旧报告过期。
- 审阅片、干净片、剪辑清单和剪映草稿都引用同一时间线。
- 参考仓库的 parity 思路用于同一渲染引擎的对照。FFmpeg 路径以 ffprobe、哈希、时长和轨道检查为准，不把不同引擎宣称为像素级一致。

## 8. 关键风险与决策

| 风险 | 设计决策 |
| --- | --- |
| 宣传片模式混入漫剧生成路径 | 用 `mode` 分层，统一交接契约，分开渲染资源限制 |
| 多轨清单和现有时间线双写 | `VideoEditTimeline` 继续作为现有编辑事实源，manifest 由单一编译器生成 |
| 浏览器本地存档丢失历史 | 服务端版本是生产事实源，本地只缓存未提交编辑 |
| 外部 SFX/BGM 链接失效或越权 | 外部资源先入项目素材库，保存哈希、许可证和署名 |
| recipe 参数过多导致品相漂移 | 只开放语境参数，动作弧、缓动、相机路径和门禁参数固定 |
| Remotion 与 FFmpeg 竞争 CPU/内存 | Remotion 进入独立 worker 和限并发评估，当前主路径保持 FFmpeg |
| 静帧或解码通过被误认为剧情通过 | 技术、内容、连戏、声音报告分开，交付门禁汇总而不替代证据 |
| 剪映平台差异 | 以目标平台和版本记录兼容状态，先做冒烟，再宣称支持 |

## 9. 本轮设计产物与下一步

本轮已经完成：

- 参考仓库拉取与固定提交。
- 参考仓库能力审计：`.codex/artifacts/video-shotcraft-audit.md`。
- 当前项目集成审计：`.codex/artifacts/current-project-integration-audit.md`。
- 产品与 UX 草案：`.codex/artifacts/shotcraft-product-ux-design.md`。
- 本总设计文档。

本轮没有修改 `app/` 业务代码、Prisma schema、依赖或数据库，没有安装参考仓库依赖，没有运行真实供应商调用。当前工作区开始前已经存在大量未提交业务改动，设计审计保留这些改动，未执行重置或覆盖。

进入开发前需要先评审四个产品决策：

1. 是否确认 `episode-drama` 与 `promo-deterministic` 两种模式共用 manifest 但分开渲染资源。
2. 是否把 P1 的只读 manifest 和预检作为第一开发批次。
3. 首期可视化轨道是否只开放字幕、overlay、BGM/SFX 和片段级编辑。
4. 剪映草稿与 Remotion worker 的目标平台、许可证和资源上限。
