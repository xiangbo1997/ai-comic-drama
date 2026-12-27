# Toonflow-app 源码分析（分析角色 1–3）

> 采集时间：2026-12-15（UTC）\
> 仓库：<https://github.com/HBAI-Ltd/Toonflow-app.git>\
> 只读快照：`4c38a988cf15864603b322baa1cf23be2e4f1bad`（2026-12-08 11:28:23 +08:00，提交标题 `Update README.md`）\
> 许可证：根目录 `LICENSE` 声明 MIT。第三方素材和依赖在节点 README 中另列许可证，不能仅凭主许可证覆盖。

## 1. 证据边界

本报告基于上述浅克隆快照的 README、`docs/development.md`、Web 路由和工作区代码、节点脚手架、媒体节点 README 及 TrumanMap 导出代码。没有安装 Bun 依赖，没有启动服务，没有进行真实模型调用或浏览器操作。README 中的播放量、素材数量、价格和演示效果属于项目方公开陈述，不能视为本地源码验证结果。

## 2. 产品流程和信息架构

### 2.1 公开定位与主流程（源码事实）

README 将产品定义为开源 AI 短剧、漫剧和视频创作平台，主流程写成「剧本与分镜 → 角色与场景 → 3D 白模预演 → 按镜头生成视频 → 剪辑下载」（`README.md:219-233`）。首页使用侧栏分区切换首页、项目、探索、素材库、插件市场和白模预演（`apps/web/src/pages/home/index.vue`），路由只有 `/hello`、`/home`、`/workspace` 以及多租户管理路由（`apps/web/src/router/index.ts`）。

工作区的基本单位是项目目录和无限画布。画布通过节点连接文本、图片、视频、音频、生成节点、分析节点和 TrumanMap 场景节点。节点可作为独立全屏项目打开，仍由画布工作区负责目录、保存和素材库交接（`packages/nodeScaffold/src/nodeDocument.ts`）。

### 2.2 信息架构的特点

1. **工作台优先。** 首页负责选择项目和扩展入口，具体制作集中在 `/workspace`。项目、素材、生成和编辑通过节点组成同一张画布，减少页面间复制粘贴。
2. **插件即产品边界。** 节点、工具、技能、提供方分别有脚手架和构建产物，扩展通过设置中的插件市场安装。开发文档明确节点是画布交互组件，工具是 Agent 操作能力，技能是创作方法和约定（`docs/development.md:10-23`）。
3. **工作区文件是持久化底座。** `apps/web/src/lib/workspaceFiles.ts` 把列表、读写、快照、导出 ZIP、媒体 URL、重命名、复制和删除统一到 `/api/workspaces/files`，节点数据和生成媒体均落在项目目录内。
4. **独立项目模式。** TrumanMap 这类复杂节点可全屏打开，节点脚手架提供 `chooseAssetFolder` 和 `saveAssets`，把渲染结果写入全局素材库。
5. **多租户和本地部署共存。** 文档把 Web、Server、Desktop、Mobile、MCP 和插件构建放在 Bun workspace 中，模型渠道和多租户网关单独抽象（`docs/development.md:65-143`）。

### 2.3 对本项目的可迁移启示

当前项目已经按 Next.js App Router、剧本、资产、分镜、视频工作区和导出拆分，入口比 Toonflow 更适合服务端持久化。可以选择性吸收 Toonflow 的「工作区统一入口」而不直接照搬无限画布。

- 在现有项目、剧本、分镜、视频工作区之间增加一个**可回读的制作上下文**。上下文记录当前剧本版本、分镜版本、资产集合、模型设置和导出批次，页面刷新后继续显示上次状态。
- 把跨模块交接统一为带版本和来源的引用。剧本正文、角色、场景、镜头和媒体资产之间保留 `sourceVersion`、`sourceLocation`、`derivedFrom`，防止生成结果漂移后仍被误认为当前版本。
- 对复杂子流程继续使用独立工作区页面，统一返回项目和任务状态。TrumanMap 的独立节点模式适合映射到现有视频板、定时分镜和素材创作工作区。

## 3. 技术架构与可复用模式

### 3.1 分层和扩展机制（源码事实）

- **Monorepo。** 根 `package.json` 使用 Bun 1.4.5 workspaces，覆盖 `apps/*`、`packages/*`、`packages/nodes/*`、`packages/tools/*`、`packages/skills/*` 等。
- **前端。** Vue 3、Vite、TypeScript、Pinia、Element Plus、Vue Flow。`apps/web/src` 按页面、组件、stores 和 lib 分层。
- **服务端。** Bun、Express 5、Zod。模型调用和渠道访问由 Server 统一代理。
- **媒体。** Three.js、FFmpeg 和可插拔媒体提供方。节点脚手架透传 FFmpeg、ASR、Server、Model 和工具上下文。
- **扩展构建。** `packages/nodeScaffold/index.ts` 将节点构建为单个 UMD 文件，限制节点和配套工具大小，构建时注入 i18n 与模型定义。工具和节点可分别在 `data/tools`、`data/nodes` 中动态加载。
- **模型网关。** `packages/multiTenant/gateway/types.ts` 为文本、图片、视频、音频定义统一的来源、适配器、模型目录、执行、计价和结算类型。模型执行结果区分 usage、rejected、failed、cancelled 和 unknown。
- **任务查询。** `packages/nodeScaffold/src/nodeAi.ts` 将媒体任务提交与状态查询分离。状态轮询按工作区分组、每批最多 100 个任务，短暂断线保留 90 秒，支持 `resumable` 和 `resume`。

### 3.2 可复用模式

1. **统一上下文注入。** `nodeScaffold` 通过 Vue `provide/inject` 注入节点持久化、独立项目、模型选择、工作区目录和工具注册。这样节点不直接依赖宿主页面实现，便于插件升级。
2. **运行时契约校验。** 节点输入端口按数据类型校验，模型响应由 Zod/协议层验证，工作区文件路径由服务端校验。插件失败不会静默写入未知数据。
3. **可取消和可恢复。** AI 请求、媒体轮询和 FFmpeg 都接收 `AbortSignal`，任务状态可在刷新或短暂断线后继续读取。
4. **成本前置。** `nodeAi.ts` 提供媒体计价请求和缓存，节点生成前可以展示价格提醒。实际账单结算由模型网关的 `ModelOutcome` 决定。
5. **多端一致。** 同一套 Web 应用由桌面和移动端宿主复用，平台差异收敛在 `platform`、文件 URL、原生协议和启动层。
6. **导出是领域能力。** TrumanMap 将每镜关键帧、四视图、白模片段和整片预演的计算放在节点内，导出项、进度、停止和 ZIP 生成共享类型，而不是把导出逻辑散落在 UI。

### 3.3 对本项目的可迁移启示

- 当前项目已有 `services/ai`、生成队列、视频合成、资产服务和 PostgreSQL 持久化。应优先建立一个**媒体能力适配器契约**，把 provider、模型、请求、计价、任务状态、结果、取消和重试字段统一，避免每条 API 路由各自实现。
- 对现有后台任务补齐 `resumable`、`recoverExisting`、`unknown` 和批量轮询语义。任务状态不能只用成功/失败二值，因为外部视频服务可能已提交但回执丢失。
- 将导出、分镜和视频工作区共用一个版本化交接对象。导出结果写入 `ExportBatch` 或等价记录，包含输入版本快照、清单、进度、错误和下载 URL。
- 可以借鉴插件脚手架的边界，把新增模型或提示技能放进声明式能力目录。现有 `app/src/services/ai/providers` 继续作为服务端适配器，页面只读取能力和价格。

## 4. 生成、编辑和导出体验

### 4.1 图片、视频、文本节点

- 图片生成节点支持文本、图片参考和比例/分辨率选择，生成中可停止，结果可下载或放大（`packages/nodes/imageGenerationNode/readme.md`）。
- 视频生成节点支持文生视频、单图、首尾帧和混合参考，输入可含文本、图片、视频和音频，模式、时长、分辨率、比例和音频开关随模型能力联动（`packages/nodes/videoGenerationNode/readme.md`）。
- 文本节点提供 Markdown 原文和富文本编辑，自动保存 `content.md`，磁盘冲突时先查看并复制再重新读取，生成结果替换当前输出但仍可人工编辑（`packages/nodes/textNode/readme.md`）。
- 音频节点支持试听、剪辑、拆分、人声分离、降噪、变声、淡入淡出和配乐压低。处理结果以新节点输出，避免覆盖原始录音（`packages/nodes/audioNode/readme.md`）。
- 逐帧拉片节点先执行本地切镜，再按需启用 AI 分析。AI 失败时保留本地结果，可单独重试归纳或逐镜分析（`packages/nodes/frameAnalysisNode/readme.md`）。

### 4.2 TrumanMap 白模预演

TrumanMap README 明确了「搭景 → 演绎 → 分镜 → 光照 → 导出」的顺序。场景保存在 `assets/<节点ID>/scene.json`。AI 可安排表演和镜头，但节点也提供拖拽、框选、旋转、复制、撤销和重做等人工控制（`packages/nodes/trumanMap/readme.md`）。

导出实现位于 `packages/nodes/trumanMap/src/exportBundle.ts` 和 `exportRender.ts`。

- 导出项按每镜与整场分组。每镜包括分镜图、四视图、白模视频，整场包括场景微缩图、分镜脚本、预演小样、镜头表和 EDL。
- 每个导出条目有明确名称和作用说明，默认只勾选常用项。导出进度包含阶段文本、已完成数、总数和开始时间，并用已耗时估算剩余时间。
- 大图同步编码使用 `toDataURL`，ZIP 采用最小实现并在条目间让出主线程。渲染支持取消信号，白模片段和整片预演共享同一帧渲染结果。
- 四视图会按机位、主体、墙体遮挡和室内空间自动选角度，避免把主体放在墙外或被墙挡住。预演小样叠加镜号、景别、焦段、时间码和台词字幕，干净片段供后续视频生成参考。

### 4.3 对本项目的可迁移启示

1. **导出前置清单。** 在当前导出入口显示「输入剧本/分镜/资产版本、预计耗时、预计费用、输出格式」并允许勾选。完成后把清单和版本绑定保存，便于重新下载和审计。
2. **干净媒体与审阅媒体分离。** 参考视频、带字幕预演、镜头表和剪辑清单分别输出。这样制作团队可直接把无字幕视频送入视频模型，也能把带信息版本交给审片和剪辑。
3. **按镜头并行和可停止。** 当前项目已有视频生成队列和合成服务，可增加每镜状态、失败原因、重试和取消。前端继续保留已完成资产，避免整批失败后重复付费。
4. **文字节点的冲突回读。** 剧本正文与分镜编辑已有版本历史。可以把 Toonflow 的快照读写语义映射到正文、分镜和导出清单，保存时携带 expected revision。
5. **质量证据随产物导出。** 镜头表可增加原文定位、角色/场景引用、模型和参数、生成时间、审核状态，支持制作追溯。

## 5. 优势、风险和边界

### 优势（源码可验证）

- 产品入口、节点连接、资产目录、AI 助手、插件市场和导出包形成完整工作流。
- 生成任务有取消、轮询、断线恢复、价格提醒和结果状态模型。
- 文本、媒体和场景均支持人工修改，AI 结果不会强制覆盖所有原始素材。
- 统一脚手架让模型、FFmpeg、工作区文件和工具能力能够在多个节点复用。

### 风险或限制（基于源码和文档的推断）

- 无限画布和插件生态的学习成本高，首次用户需要理解节点、端口、引用和工作区文件。
- 本地/桌面/移动/多租户同时维护，平台差异和插件版本兼容需要较强发布治理。
- ZIP 导出是浏览器端生成，超大媒体集合仍可能受内存和浏览器生命周期影响。`exportBundle.ts` 已让出主线程，但这不等同于后台导出。
- 模型能力由供应商声明，节点文档明确提示部分模型的图片能力尚未验证，生产流程需要能力探测和失败回执。
- README 的素材规模、播放量和价格等营销信息没有在此快照中独立验证。

## 6. 建议纳入本项目优化路线

| 优先级 | 优化项 | 目标结果 | 对应现有区域 | 验收信号 |
| --- | --- | --- | --- | --- |
| P0 | 统一版本化制作上下文 | 剧本、资产、分镜、视频和导出批次可追溯 | `app/src/services/screenplay`, `assets`, `video-workspaces`, `api/projects` | 刷新后恢复当前版本；旧审核不能写入新稿 |
| P0 | 媒体任务状态契约 | 外部任务丢回执仍可恢复，失败可单镜重试 | `services/ai`, `services/generation/jobs`, `api/generate` | running/unknown/failed/cancelled/resumable 状态可回读 |
| P0 | 导出清单和进度 | 用户知道导出做什么、花费和剩余时间 | `services/video-synthesis`, `api/projects/[id]/export` | 可取消、保留已完成项、重试不重复提交 |
| P1 | 干净参考片与审阅片分离 | 参考视频不带字幕，审片有时间码/镜号/台词 | `components/video-workspaces`, `video-synthesis` | 同批次产物能分别下载且来源版本一致 |
| P1 | 资产引用图谱 | 每镜列出角色、场景、道具和来源定位 | `services/assets`, `screenplay/storyboard` | 资产变更能标记受影响镜头 |
| P1 | 模型能力和价格前置探测 | 比例、时长、参考模式与报价在提交前明确 | `services/ai/providers`, generation UI | 不支持的组合在按钮附近解释并给下一步 |
| P2 | 可选节点式工作区 | 高级用户可组合提示、素材、分析和生成 | 现有 editor/video-board 之上新增可选视图 | 现有表单入口仍可完成同样任务 |
| P2 | 3D 白模预演试点 | 对需要机位和走位的项目提供低成本预演 | `timed-storyboard`, `video-board` | 先导出镜头表和参考视频，再评估 Three.js 集成成本 |
| P2 | 插件/技能声明式目录 | 新模型、提示技能、导出器可独立演进 | `writing-skills`, `ai/providers` | 能力清单、版本和兼容范围可查询 |

## 7. 参考路径

- Toonflow 产品和流程：`README.md:219-345`
- 开发与扩展架构：`docs/development.md:8-154`
- 工作区路由：`apps/web/src/router/index.ts`
- 首页信息架构：`apps/web/src/pages/home/index.vue`
- 工作区文件持久化：`apps/web/src/lib/workspaceFiles.ts`
- 节点持久化与独立项目：`packages/nodeScaffold/src/nodeDocument.ts`
- 模型和计费契约：`packages/multiTenant/gateway/types.ts`
- 媒体任务轮询和恢复：`packages/nodeScaffold/src/nodeAi.ts`
- 文本、图片、视频、音频节点：`packages/nodes/*/readme.md`
- 白模预演与导出：`packages/nodes/trumanMap/readme.md`、`packages/nodes/trumanMap/src/exportBundle.ts`、`packages/nodes/trumanMap/src/exportRender.ts`
- 当前项目架构基线：`ARCHITECTURE.md`、`app/src/services/ai`、`app/src/services/generation`、`app/src/services/video-synthesis`
