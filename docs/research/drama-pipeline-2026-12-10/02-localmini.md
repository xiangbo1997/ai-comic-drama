# LocalMiniDrama 源码调查

调查日期：2026-12-10。仓库：https://github.com/xuanyustudio/LocalMiniDrama 。固定提交：`bd826f83df548c5d20b07b39b368454c584ba4ba`，当前 package/README 标记 1.2.10。只进行静态源码审阅，未安装依赖、启动服务或调用生成模型，不能据此证明真实出片质量或所有模型均可用。

## 结论

这是一个具有真实角色/场景/道具管理、分镜生图、单镜视频任务和本地合成实现的本地制作工具，适合参考操作编排及资产绑定。它不是“所有文档中列出的接口都已实现”的成熟后端：随仓库提供的 OpenClaw skill 存在严重接口漂移，图片/视频批量接口实际返回空成功，skill 指定的合成入口也只创建数据库记录而不启动处理。不能直接照文档宣称端到端跑通。

角色生成默认是一张工业角色参考表，不是必须采用的标准三视图；当前模板甚至明确禁止 2×2 等分宫格以及侧面全身。角色一般生图和显式四视图生图走同一个四视图命名函数。当前普通角色生成路径没有自动把此参考表裁成正脸/全身后分别传给视频；在配置支持的全能多参考分支，视频会把资产当前主图作为整体参考图提交；不支持的配置有降级路径。

## 证据索引（固定提交 permalink）

| 证据 | 文件及定位 |
|---|---|
| 许可证 MIT，保留版权/许可声明 | [LICENSE](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/LICENSE#L1) |
| 主模型表及关联表 | [migrations/01_init.sql](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/migrations/01_init.sql#L3) |
| 剧本、角色/场景/道具 ID 输入分镜 AI | [episodeStoryboardService.js:1126](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/episodeStoryboardService.js#L1126) |
| AI 输出转换为关联字段 | [episodeStoryboardService.js:430](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/episodeStoryboardService.js#L430) |
| 手动修改角色/道具关联 | [storyboardService.js:90](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/storyboardService.js#L90) |
| 角色默认生图即四视图函数 | [routes/characters.js:97](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/routes/characters.js#L97) |
| 当前实际角色参考表版式 | [promptI18n.js:1240](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/promptI18n.js#L1240) |
| 参考表生图请求 | [characterLibraryService.js:532](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/characterLibraryService.js#L532) |
| 图片引用资产当前主图 | [imageService.js:801](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/imageService.js#L801) |
| 前端全能视频参考图顺序 | [FilmCreate.vue:6149](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/frontweb/src/views/FilmCreate.vue#L6149) |
| 前端真实单镜视频提交 | [FilmCreate.vue:6482](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/frontweb/src/views/FilmCreate.vue#L6482) |
| 后端视频任务及参考图提交 | [videoService.js:583](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/videoService.js#L583) |
| 自带 skill | [openclaw-skill/SKILL.md](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/openclaw-skill/SKILL.md) |

## 架构和数据模型

源码组织为 Electron 桌面壳 `desktop/`、Vue 前端 `frontweb/`、Node 后端 `backend-node/`。前后端 package.json 分别列出 Vue、Vue Flow、Pinia，以及 Express、better-sqlite3、sharp 等依赖。这些是对仓库清单的描述，未额外核实库文档或运行时。

核心关系：

```text
Drama → Episode(script_content) → Storyboard
Drama → Character / Scene / Prop
Episode ↔ Character（episode_characters）
Storyboard.scene_id → Scene
Storyboard.characters JSON → 本剧 Character ID
Storyboard ↔ Prop（storyboard_props）
Storyboard ↔ CharacterLibrary（storyboard_characters）
Storyboard → frame_prompts / image_generations / video_generations
Episode → video_merges
```

这里存在两个角色 ID 命名空间：`characters` 是剧内角色，`character_libraries` 是角色库。`storyboards.characters` 使用前者，而 `storyboard_characters.character_id` 使用后者。更新时按角色姓名匹配角色库，再同步关联（`storyboardService.js:28`）。可借鉴“剧内角色与全局素材库分离”，但不要照搬按姓名隐式映射，否则重名、造型变体、跨项目同名易串。

素材主图位于 `image_url` / `local_path`，旧主图追加进 `extra_images`；不是一个带审核状态及依赖版本的完整资产版本系统。新图替换后后续生成会优先取最新主图，旧镜头任务的精确引用快照应另行设计。

## 剧本到分镜的真实调用链

1. 角色提取：`characterGenerationService.js:35` 读取请求的 `outline`，没有时以项目标题、描述、题材拼成输入；因此调用方必须确保传入实际剧本文本，不能仅凭 skill 的“默认当前集正文”推定服务会读取正文。角色写库时以名称去重，并支持 `episode_characters` 关联；另有后台身份锚点提取与角色参考表提示词预生成。
2. 场景提取：`backgroundExtractionService.js:60` 读取 episode 的 `script_content`，`extractBackgroundsFromScript` 调用文本 AI 取得 location/time/prompt/atmosphere。
3. 道具提取：`propExtractionService.js:20` 读取 episode 正文，再请求结构化道具；保存前软删除本集旧道具。
4. 分镜生成：`episodeStoryboardService.generateStoryboard:1126` 读取本集正文（空时可降级 description），读取整个 Drama 的角色 ID/姓名、场景 ID/地点/时间、道具 ID/名称/类型。第 1258 行将它们和时长/比例/数量约束拼入请求。
5. AI 输出包括镜号、场景 ID、角色数组、道具 ID、景别、机位、运镜、动作、台词、旁白、结果、氛围等。`deriveStoryboardFieldsFromAi:393` 归一化时长，生成首帧静态提示词和视频动态提示词；角色外貌会额外注入视频提示词（433 行）。
6. 流式每积累约 400 字符尝试解析保存；最终 JSON 修复、截断续写最多 3 次，再角色字符串匹配补全（1070 行）。默认 classic，启用 universal 时有独立 `universal_segment_text`。

**顺序含义**：它主要是“剧本先提取资产清单 → 拆分镜时直接关联资产 ID → 按需要给资产出图 → 生成镜头”，不是严格的“分镜写完后再从分镜反推全部资产”。先资产清单、后分镜关联对一致性有益，但无需强制所有资产图片先生成完成才允许拆镜。

**限制**：生成分镜开始时会先将旧分镜软删除（892–894 行）；中途失败可能留下部分新分镜并将任务结果标为 `truncated:true`。这有恢复价值，但 `completed` 不能替代“剧情覆盖完整”的审核门槛，尤其当前项目已有版本绑定和人工锁，不能直接搬此替换策略。

## 分镜关联资产及生图

分镜可手动改 `scene_id`、角色数组和 `prop_ids`；角色数组写 JSON 并同步角色库关联，道具重建中间表。生图时 `imageService.js:801` 自动读取场景、当前显式勾选角色和道具参考图；角色为空数组代表明确不需要角色，不应再靠台词扫出角色。无显式数据的旧记录才走兼容检索。

当前资产主图优先，主图不存在时才尝试历史 `quad_panel_0`（场景）或 `quad_panel_1`（角色）；图像引用会附 `Image N: scene background/character appearance/prop reference` 标签。请求提供的图和自动解析图会合并/去重/截断。

`imageClient.js:1925` 的本仓库上限：kling 分支总参考图 1；其余分支总参考图 4、角色最多 3。它是当前适配代码策略，不能泛化成供应商官方能力上限。因此即便镜头数据库关联 3 人+场景+道具，也不意味着全部素材都已进入最终生图请求。

实际生图在 `imageService.js:1169` 可由文本 AI 二次优化成静态单帧提示词；结果保存 `image_generations`，并由 `storyboardFrameBinding` 绑定当前首/尾帧。四格或九格镜头图是额外的分镜预览/生成模式，与角色参考表不是同一概念。

## 三视图是不是必须一张图

**源码事实**：

- 默认 `/characters/:id/generate-image` 和显式 `/generate-four-view-image` 都调用 `generateCharacterFourViewImage`。函数注释仍称“16:9 四格”，请求尺寸写 `1792x1024`，但当前真正模板 `promptI18n.js:1243` 已改成工业参考表；函数名/注释不能代表当前版式。
- 实际模板原文：`ONE image, single canvas (NOT a 2×2 or 4×4 grid, NOT four equal quadrants)`。
- 左约 1/3：正脸大特写。右约 2/3：正面全身、背面全身、90°侧脸特写、服装细节、材质说明，可选标志道具细节。原文明确 `NO left-profile full-body panel`。
- 因此它不是标准“正面全身、侧面全身、背面全身”三视图，而是兼顾脸部身份和服装的单图角色设定表。
- `imageClient.createAndGenerateImage:1686` 生成后直接把整张图写进角色主图；这条路径没有 `frame_type='quad_grid'`，也没有分割调用。`imageService.js:1532` 的自动四格分割只针对镜头 `quad_grid` 路径，不能据此声称角色工业设定表已被裁出独立脸图/全身图。
- 全能模式 `collectSbOmniReferenceAbsoluteUrls:6150` 仅逐资产取 `assetImageUrl`（主 `local_path` 优先），按场景→角色→道具顺序传给视频。未看到按目标镜头自动选择正脸/侧脸/背影裁图的逻辑。

**针对用户工作流的建议（不是该仓库已实现能力）**：

三视图不必强制合一张。角色实体应有多张具备用途标签的图：正脸/正面全身/侧面/背面/服装变体；一张总设定图用于人工审核与统一设计，单视图用于镜头参考。可先统一生成设定表，经检查后裁出或另生成干净单视图；不能无条件用等分裁切处理这个不规则版式。多人镜头优先按镜头所需角度选图，并确保身份和造型版本相同。

场景应按空间方向、昼夜/灯光状态管理，道具按形态/状态管理，不需把所有资产都变成角色三视图。镜头构图图与资产设定图应区分，减少模型将面板/文字/多个人体误当成要生成的画面布局。

## 视频生成与合成

### 经典模式

前端 `FilmCreate.vue:6482` 检查分镜图，再通过 `videosAPI.create` 单镜创建视频。请求包含分镜 ID、动态视频 prompt、首帧/尾帧、参考图、比例/时长等。经典路线先用资产约束生成分镜图，再将分镜图作为视频参考；并非每次都直接把所有角色设定表送到视频模型。

### 全能模式

仅在 `canUseUniversalOmniVideoApi` 判断当前配置支持的分支，前端收集场景→角色→道具主图，去重后最多取 10 张（这是客户端策略），使用 `universal_segment_text` 作为主视频文案，强调 `@图片N` 位置与引用顺序。`universalSegmentPromptBundle.js` 与前端保持相同引用顺序，并要求多格参考只提取空间或身份，不复刻拼图布局。这种“ID 关联 + 稳定引用顺序 + prompt 槽位映射”值得借鉴。

单镜入口会先检查配置；若不满足多参考分支，用户确认后降级，只取经典分镜首帧或场景参考，不自动发送角色/道具图。因此“切到全能模式”不能保证所有资产参考进入请求，见 [能力分支与降级 L6482](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/frontweb/src/views/FilmCreate.vue#L6482) 与 [场景降级 L6172](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/frontweb/src/views/FilmCreate.vue#L6172)。此判断是仓库当前适配策略，并非本轮核验供应商能力。

后端 `videoService.createGeneration` 保存 `reference_image_urls` 和首尾帧，异步调用 `processVideoGeneration`；后者调用 `videoClient.callVideoApi`，有参考图时对部分协议禁用首尾帧字段，对 DashScope 分支单独保留。返回直接 URL 则落盘完成，返回 provider task ID 则持久化并轮询；支持基于已提交 provider task ID 继续查询，避免失败后重新付费提交。

**不能把“有多参考图字段”推断为所有配置模型都支持相同参考数量、角色一致性和首尾帧组合**；本轮未做模型实测。

### 合成

真实自动合成入口是 `dramaService.finalizeEpisode:792`：按分镜顺序取可用视频，创建 merge 记录后 `setImmediate(processVideoMerge)`。缺视频的镜头会跳过，不会阻止整集合成。`videoMergeService` 尝试 FFmpeg concat，先流拷贝、失败再转码；可做旁白字幕、对白音频等后处理。

严重质量问题：`videoMergeService.js:301` 使用 `mergedRelativePath || mergedUrlFallback`，FFmpeg 不可用或合并失败时会把第一段视频作为整集结果，并把 merge/episode 写为 `completed`，duration 却使用所有片段的计划时长。部分片段下载失败时也只合并能下载的部分。它直接违反本项目“失败/未知保留待核对，不能伪造通过”的产品要求，不能照搬。证据：[合成结束状态与首段回退](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/videoMergeService.js#L301)、[缺镜跳过](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/dramaService.js#L801)。

## 自带 skill 的实际可用性

仓库确有 `openclaw-skill/SKILL.md`、`skill.json`、`tools.json`，版本为 1.1.0。它是调用本地 HTTP 后端的 OpenClaw 操作说明，非独立生图/生视频模型，也不是拿来无需后端即可执行的通用 Codex skill。

必须修订的证据：

| skill 描述 | 当前源码 | 判断 |
|---|---|---|
| Step 10 批量生成图片，POST `/images/episode/:id/batch` | [routes/images.js:88](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/routes/images.js#L88) 直接 `success([])` | 接口是空实现，不能运行批量生成 |
| Step 11 批量生成视频，POST `/videos/episode/:id/batch` | [routes/videos.js:69](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/routes/videos.js#L69) 直接 `success([])` | 同上；真正批量由前端循环单镜 create 实现 |
| Step 12 POST `/video-merges` 即开始合成 | [routes/videoMerges.js:16](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/routes/videoMerges.js#L16) 只调用 create；[create:43](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/videoMergeService.js#L43) 只入库；实际处理在 finalizeEpisode | 文档入口不足以启动任务 |
| 角色提取默认取本集正文 | 服务读取 req.outline，空时使用项目简介；没有直接读 episode 正文 | 调用方需传真实正文，避免从项目简介凭空生角色 |
| “已有剧本，帮我制作”模板先 story/stream 重写 | 与保留原稿的用户任务不一致 | 必须改成导入/保存原文，不能重写已给剧本 |
| 场景/道具早期章节给 extract-backgrounds/extract-props | 标准工作流后半段改用正确实际 routes | 同文件自相矛盾，应以 routes/index.js 为准 |

综上，自带 skill 适合学习实体概念、正确前后依赖和轮询流程，但应作为“需校正的调用蓝本”，不能给出“安装后全流程可用”的结论。

## 对当前项目的取舍

值得优先参考：

1. 镜头的结构化资产关联：场景单选、角色/道具多选，选中即决定后续引用。
2. 静态首帧 prompt 与动态视频 prompt 分离；经典/多参考路线清楚分开。
3. 素材缩略图与 `@图片N` 引用顺序一致，避免 prompt 的人物指错图。
4. 真实 provider task ID 持久化，恢复轮询优先于重新提交。
5. 角色设定表重视脸部特写和服装前后，而非只做很小的三个人体。

不建议照搬：

1. 姓名推断映射角色库；应使用稳定资产 ID、造型 ID 与明确绑定。
2. 当前资产主图隐式替换历史依赖；应冻结生成任务的资产版本、引用文件摘要和最终 prompt。
3. 分镜开始就隐藏全部旧稿、截断结果直接 completed；应保留当前可用版本，候选新稿审核后再切换。
4. FFmpeg 失败回退首段并写 completed；必须失败/待核对，验证实际片数、编码时长及成片内容。
5. 批量空实现和接口漂移；skill 需绑定后端版本并做最小契约验证。
6. README“数据不出本机/离线”不能理解成模型推理不会外发：源码明确调用配置的 AI 服务，视频过程也可能上传参考图至图床。准确说法应是项目/素材可本地存储，推理与上传范围取决于所选配置。

许可证为 MIT，没有在 LICENSE 中发现额外商业禁令；复用需保留版权及许可声明。模型/中转服务的授权、内容权利和费用与源码许可证不同，本报告未替各服务背书。

## 验证范围

已核对固定 commit、许可证、核心 schema、生成/关联/视频/合成调用路径及自带 skill 与路由的差异。未运行测试、安装或真实 API 请求；仓库存在后端/前端测试文件不等于测试已通过。未从样片静态文件推断实际一致性、听感或成片观看质量。
