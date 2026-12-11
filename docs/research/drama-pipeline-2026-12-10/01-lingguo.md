# LingGuo-Drama 源码调查（2026-12-10）

## 范围与结论

- 对象：`LingGuoAI/LingGuo-Drama`，固定提交 `8a6924adf8142678919b4d9a08b9d60c49dcfbed`，浅克隆源码调查；没有安装依赖、启动项目、运行测试或提交生图/生视频。因此以下“已实现”指存在可追踪源码路径，不代表实测成功、外部模型当前兼容或成片质量通过。
- 定位：有项目/分集剧本/资产库/镜头编辑器/任务队列/视频合并的完整工作台骨架。最值得参考的是镜头资产关系、生产任务持久化和结构化镜头信息，不应直接把它视为已经解决角色一致性的成片系统。
- 关键发现：**资产 ID 关联确实存在；分镜生图却没有传入角色/场景/道具参考图；视频只有多图模式才自动附加角色和道具图，场景图没有进入自动参考池。**“关联了资产”与“生成请求实际消费资产图片”是两个不同验收点。
- 三视图：本次追踪的角色模型和生图路径只有一个 `AvatarUrl`，没有 front/side/back 字段，也未发现三视图模板、自动切图或强制三视图流程。该项目不能作为“三视图必须生成在同一张图”的依据。
- 许可证：README 最后声明 MIT；当前 Git 文件清单没有独立 `LICENSE` 文件。可记录“作者声明 MIT，授权正文缺失待核查”，不要等同于已完整核验授权文本。[README](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/README.md#L222)

## 架构与主数据

README 技术栈与文件结构吻合：Go 后端、Vue 前端、MySQL 业务数据、Redis/Asynq 任务、上传目录媒体文件、FFmpeg 合并。API 与 Worker 分开，任务 handler 实际注册而非只有界面描述。证据：[README](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/README.md#L16)、[任务注册](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/registry.go#L9)。

| 对象 | 关键字段/关系 | 对生产链路的意义 |
| --- | --- | --- |
| Project | 项目风格、Settings 中画幅、管理员 ID | 全局视觉设定 |
| Scripts | 项目、集号、Content/ContentJSON、版本、锁 | 结构化草稿发布为可分镜剧本 |
| Characters | Name、AppearanceDesc、VisualPrompt、AvatarUrl、VoiceId | 一名角色只有一个主要定妆图地址，没有造型版本或视图集合 |
| Scenes | Location、Time、Atmosphere、VisualPrompt、ImageUrl | 地点+时间的背景库 |
| Props | Name、Description、ImagePrompt、ImageUrl | 关键道具库 |
| Shots | ScriptId、SceneId、SequenceNo、景别/角度/运镜、动作/对白/结果/氛围、三类提示词、DurationMs | 镜头是生产基本单位 |
| shot_characters / shot_props | Shot ↔ Character / Prop | 真实多对多关系 |
| ShotFramePrompts / ShotFrameImages | ShotId、FrameType | 首帧/尾帧/关键帧/动作序列资源 |
| AsyncTask / AsyncTaskEvent | 类型、payload、状态、进度、结果/错误、时间与事件 | 后台生产状态可查询 |

证据：[Shots 模型](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/models/shots/shots.go#L17)、[角色模型](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/models/characters/characters.go#L10)、[场景模型](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/models/scenes/scenes.go#L10)、[道具模型](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/models/props/props.go#L10)、[任务模型](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/models/async_tasks/async_task.go#L42)。

## 1. 剧本到分镜

真实入口：`POST /admin/v1/tasks/generateShots` → `AiController.GenerateShots` → `TaskService.CreateGenerateShotsTask` → Asynq → `HandleGenerateShots`。

Handler 读取 `Scripts.Content`，并取同项目的角色、场景、道具列表，把每个实体的 ID 和名称交给文本模型；输出结构是 `storyboards[]`，含 `sceneId`、`characterIds[]`、`propIds[]`，同时含 `sequenceNo/title/shotType/angle/cameraMovement/action/dialogue/visualDesc/result/atmosphere/audioPrompt/durationSec`。有 camelCase/snake_case 兼容解析。证据：[handler/契约](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_shots_job.go#L29)、[上下文列表](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_shots_job.go#L115)、[模型输出约定](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_shots_job.go#L173)。

提示词要求：每镜头聚焦单一动作、原台词完整提取、4–12 秒；但落库只处理 `durationSec<1` 时回退 4 秒，没有强制 4–12 秒上界，也没有完整台词覆盖率/剧本覆盖率验证。这里的“100%完整拆解”只是提示词要求，不能当作已被程序证明。证据：[要求](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_shots_job.go#L234)、[落库时长](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_shots_job.go#L425)。

保存分镜在事务内执行：删除当前剧本的旧镜头，再插入新镜头并附加角色/道具关系。**没有镜头版本、已确认镜头锁或选定镜头保留策略**。重跑可能让先前人工修订/图片/视频关系失去当前入口，应借鉴事务原子性但不要照搬“整集删旧重建”。证据：[替换逻辑](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_shots_job.go#L405)。

补充：项目另有 `script_workflows`，包含创意定型、全剧设计、逐集生成、AI交付；步骤/草稿记录输入输出、PromptVersion、ModelSnapshot，分集有历史版本。确认分集后发布到 Scripts，若现有剧本 `IsLocked==1` 则拒绝覆盖。这些能力属于上游剧本工作流，不等于下游分镜已有同等版本治理。证据：[工作流模型](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/models/script_workflows/script_workflows.go#L11)、[发布锁](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/services/script_publish_service.go#L12)。

其剧本质量检查是规则警告：场景 3–5 个、场景时长合计 90–120 秒、有镜头、有结尾卡点。未见依据该检查证明人物因果、可演性或生成视频质量的实现。证据：[ValidateEpisode](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/prompt/script_creator/script_creator.go#L153)。

## 2. 资产提取与生图

实际默认顺序是“剧本 → 项目资产提取 → 资产生图 → 分镜绑定已有资产”，**并不是先分镜再自动根据缺失资产补建**。角色提取页面先读用户选中的剧本内容，把内容作为 `outline` 传给生成角色任务。若没有 outline，后端只用项目标题/简介/类型构造输入。场景和道具各有独立提取任务；没有观察到从镜头反向扫描缺失资产并自动补建的统一执行器。证据：[前端角色提取](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/web/src/pages/projects/detail.vue#L615)、[角色上下文兜底](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_character_job.go#L75)、[任务路由](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/routes/admin.go#L91)。

角色生图：`GenerateCharacterImage` 读取 VisualPrompt，缺失时用 AppearanceDesc；拼项目风格后交给图片任务。图片请求是 `Prompt/N=1/Size=1024x1024`，完成后保存到本地并更新角色 `avatar_url`。这是一张定妆图的生成能力，未强制全身、正侧背三视图或统一比例。证据：[角色生图入口](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/http/controllers/admin/v1/ai_controller.go#L100)、[图片任务请求](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_image.go#L161)、[结果写回](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_image.go#L206)。

场景与道具也有专用生图任务。资产模型没有像“角色→造型→视图→已审核图片版本”这样的层次，因此人物换衣、受伤、青年/老年、物体开合/损坏等状态无法靠独立稳定 ID 精确表达。

## 3. 镜头与资产关联

已实现两条真实路径：

1. 自动绑定：分镜文本模型输出资产 ID；保存时查数据库实体，再用 Association Append 存多对多。
2. 人工绑定：镜头编辑器 `toggleCharacterInShot/togglePropInShot` 修改镜头列表并保存；后端 `ShotsController.Update` 在事务内更新 SceneId、替换角色/道具关系。

证据：[自动绑定](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_shots_job.go#L493)、[人工绑定](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/web/src/pages/projects/scriptEditor.vue#L1365)、[后端替换关系](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/http/controllers/admin/v1/shots_controller.go#L301)。

限制：自动绑定查角色/道具的 SQL 只按 `id IN ?`，没有在该位置加入 `project_id` 约束；提示词说只能选本项目 ID，程序并未独立校验这一点。人工 Update 也直接接收 ID 集合。应在服务层强制校验项目归属和可用版本，不能把模型遵守提示词当作数据完整性保证。

更深一层的问题：关联只到角色/道具实体，没到“角色某造型的某张审核通过图片”。当 AvatarUrl 被后续生图覆盖时，镜头没有被冻结的引用快照；再次生成可取到不同定妆图。这对跨镜头一致性和复现非常关键。

## 4. 分镜图片：最大的资产消费断点

真实路径：`extractPrompt` 读取镜头与场景文本 → 生成 first/last/key/action 帧提示词 → `generateImageByPrompt` → `HandleGenerateFrameImageTask` → 图片 provider。

- 提示词上下文包含画面、场景地点/时间、动作、对白、氛围、景别、角度、运镜；角色段落仅留注释，未加载关联角色外观，未读取角色图。
- 前端发图像任务时只传 `shotId/frameType/prompt`。
- 统一 `ImageRequest` 只有 `Prompt/N/Size`，没有参考图字段。
- Handler 再次只传提示词、1张、1024方图；若不含 `cinematic lighting` 会追加 `realistic,8k` 等词，可能与动漫画风冲突。
- 首帧成功后写入 `ShotFrameImages` 并更新 `Shots.image_url`。保存图片关系是存在的，图片是否像角色没有自动审核。

证据：[提示词上下文](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/extract_frame_prompt_job.go#L314)、[前端请求](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/web/src/pages/projects/scriptEditor.vue#L1647)、[ImageRequest](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/openai/types.go#L27)、[帧生图请求与风格补词](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_frame_image_job.go#L160)、[帧资源写回](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_frame_image_job.go#L214)。

因此它尚未构成可靠的“关联资产 → 资产驱动生成分镜图”。即使前一步角色图很好，当前链路也不能证明该图被分镜生图请求消费。

## 5. 视频：有多模式路径，但资产策略需改

真实路径：前端选择模型/参考模式 → `AiController.GenerateVideo` 验证镜头属于请求项目并以镜头 DurationMs 为准 → 任务队列 → handler 选视频客户端 → 提交 → 轮询 → 下载 → 更新 Shots.video_url。

证据：[前端提交](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/web/src/pages/projects/scriptEditor.vue#L1878)、[入口与时长来源](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/http/controllers/admin/v1/ai_controller.go#L704)、[提交轮询](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L511)、[结果落库](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L576)。

Handler 会预加载 Scenes、Characters、Props，并把角色外观、道具描述、镜头动作、对白、运镜等拼为视频 prompt；加入项目画风/画幅锁，以及上一镜头的文字结束状态。但“保持100%一致”等强词只是文本指令，没有基于实际成片的验证。

参考图行为是关键：

| 模式 | 源码实际行为 | 结论 |
| --- | --- | --- |
| none | 文字 prompt，清空额外 referenceImageURLs | 不消费角色定妆图 |
| single | 使用选定 ImageURL，清空额外参考池 | 若传的是角色三视图拼图，它会作为普通输入图；没有拆成单人画面的预处理 |
| first_last | 使用首尾图，清空额外参考池 | 可参考该模式约束，但不同时自动附加角色资产 |
| multiple | 合并用户选图 + 关联角色 AvatarUrl + 道具 ImageUrl，去重后截断为4张 | 真正自动消费资产图的路径，且后排资产可能被舍弃，代码有日志警告，但未向终端用户明确展示取舍清单 |
| action_sequence | 输入 action 类型帧图时加九宫格解析 prompt | 这是动作序列九宫格，不能与角色三视图混为一谈 |

证据：[加载资产与参考池](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L218)、[模式/截断](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L368)、[传入视频选项](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L448)、[九宫格约束](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/prompt/prompt.go#L839)。

需要明确：场景虽被预加载并贡献文字，`scene.ImageUrl` 没有加入自动参考池；参考图并非“角色、场景、道具都自动发送”。前端的硬编码模型能力表还存在某模型 maxImages=6，而后端统一截断4张的差异。以上仅描述本仓库声明，未核验这些外部模型现在真实支持什么。证据：[前端能力表](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/web/src/pages/projects/scriptEditor.vue#L920)、[后端 maxSlots](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L411)。

视频上游 TaskID 只在 handler 内部使用；成功结果只存本地 URL/镜头/时长，未观察到提交后立即持久化 provider task id 的恢复机制。轮询超时返回错误会进入队列重试路径，有重复上游提交风险；不能把本地 pending/running 去重等同于外部付费请求幂等。任务系统确有基础去重和事件，但查找后创建不是数据库唯一约束保障的原子去重。证据：[上游提交/轮询](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L511)、[任务创建](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/models/async_tasks/async_task.go#L70)。

## 6. 合成与质量门禁

合并任务确实执行 FFmpeg 裁剪、统一参数、拼接/转场，再保存成片地址和时长；不能据此声称有完整的配音字幕生产、镜头质量审核或成片观看验收。证据：[合并任务](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/merge_video_job.go#L27)、[FFmpeg主链路](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/ffmpeg/ffmpeg.go#L76)。

额外发现一处高影响源码风险，尚未运行复现：`downloadVideo` 对本地输入直接返回原路径，`MergeVideos` 将其放入 downloadedPaths 并调用 cleanupFiles，后者对每个路径执行 os.Remove。合成本地原始片段时可能删掉源视频。不要直接复用该清理策略，先建立临时副本归属并测试。证据：[加入待清理列表](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/ffmpeg/ffmpeg.go#L86)、[提前清理](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/ffmpeg/ffmpeg.go#L106)、[本地返回原路径](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/ffmpeg/ffmpeg.go#L332)、[删除](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/ffmpeg/ffmpeg.go#L369)。

## 7. 三视图应怎么理解

以下是基于本项目缺口提出的制作建议，不冒充仓库已有功能：

- 角色设定审核可保留一张正面/侧面/背面同画布的对照图，方便检查脸、发型、服装和身材比例。它是设定资产的一种展示形式，不是所有生成模型的必需输入。
- 系统应同时保存独立视图或从已确认设定图提取的单视图，标明角色ID、造型ID、视图、图片版本和审核状态；图生视频首帧一般优先使用镜头构图图，而不是直接把多个人形并排的设定表当首帧。具体使用方式需按所选模型能力验证。
- 为真人、动漫角色提供单张标准定妆图+补充视角的策略；是否补齐三视图由镜头需求决定，背面戏多时补背面，不应对每个资产强制同一套餐。
- 场景更适合空间关系和机位参考，关键道具更适合形态/开合/损坏状态参考；“所有资产一律三视图”会混淆用途。
- 若目标模型支持多参考图，挑选当前镜头需要的角色视图、场景、道具，有明确顺序/用途；超出上限应提示用户选择或拆镜头，不应静默截断。

## 8. 适合借鉴与落地顺序

可借鉴：镜头显式关联实体、镜头内结构化字段、人工绑定与自动绑定共存、图片帧类型、任务持久化/事件、API/Worker分离、上游剧本版本与锁。

优先修复/补齐：

1. 用审核通过的剧本版本拆镜头，记录 sourceScriptVersion；保留人工锁和已确认镜头，重跑产生新版本。
2. 建立 Character→Look/State→View/ImageVersion，场景和道具同样有版本/状态；镜头绑定具体版本，不能只绑定一个可被覆盖的头像字段。
3. 让分镜生图请求实际携带已绑定参考图片；保存“最终提示词+参考图顺序/用途+模型配置+源版本”的请求快照。
4. 对镜头需要的资产做完整性检查：缺失、未审核、过期、不同项目、参考上限均应在生成入口明确反馈。
5. 视频模式按模型能力适配；自动参考池补场景，用明确优先级及终端用户可见的取舍清单替代硬截断；首帧/尾帧/参考资产分开标注用途。
6. 提交上游后立刻保存 providerTaskID，超时查状态，局部重试不重复付费提交；生成成功后走真实图片/视频质量验收。
7. 合成前后检查媒体技术边界和实际成片，保留失败/未知；首先修掉源文件清理风险。

## 调查证据与局限

- 使用 `git rev-parse HEAD`、`rg --files`、`rg -n` 和定向文件阅读。Git 文件清单只发现两份后端 test 文件，主要覆盖 JSON字段兼容和剧本规则；未发现 E2E/质量评测套件。未运行这些测试。
- 没有 `SKILL.md` 或可安装 skill 目录；该仓库是应用源码，不应作为“拿来直接安装的漫剧 skill”推荐。适合提炼工作流/提示词/关系模型，再形成独立 skill。
- 不对运行可靠性、模型当前兼容、生成成本、成片效果或流量作保证。本报告为静态源码分析，关键风险均标注未动态复现。
