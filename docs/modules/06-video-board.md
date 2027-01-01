# 06 视频生成

## 用户能做什么

在视频画板里编写卡片，挑选人物、场景、道具和声音参考，批量生成视频，审核后加入剪辑。一张卡片对应一次视频生成，卡片内可以包含多个镜头。状态：已实现。

入口有三种：`/video-generation` 新建独立画板，时间分镜里点“打开本集视频画板”，或打开已有项目。

## 数据

- 画板内容在 `VideoBoard.document`，每次保存写入 `VideoBoardRevision`。
- 每张卡片单独有版本。只修改一张卡时，其他卡片的版本不变。
- 通过校验的卡片会留下 `VideoCardInputRevision`，包含参考图、声音、来源版本和内容哈希。生成任务只使用这份快照。
- 从分镜打开的画板记录 `episodeSource`。分镜改动后会列出变化的镜头，由用户决定是否更新，不会覆盖画板上的人工修改。

## 参考素材

- 正文里输入 `@` 选择素材。名称后的序号只用于显示，换素材、调顺序都不会改动其他位置的引用。
- 发给供应商前，服务端把 `@` 引用换成该通道要求的附件编号，并保存对应关系。
- 引用没有对应图片、图片审核失效、数量超限或模型不支持时，按钮附近写明是哪张卡、哪个引用和怎么处理。
- **参考图上限以各模型的能力规则为准**，规则在 `services/ai/video-capabilities.ts` 和各通道适配器里。起始图和参考图合并计数，页面显示的上限和服务端校验使用同一个来源。历史文档写的“9 张”或“10 项”不再作为依据。
- 从分镜导入时，已审核的同名素材自动关联到对应卡片。后来才做好的素材，点“刷新素材”补上：只处理导入时缺的角色、场景和道具，名称唯一对应才关联，已有关联和正文不变。

## 生成

1. 页面先预检，列出每张卡能否提交、预计积分和阻塞原因。
2. 提交时带 `operationId`。重复提交返回原结果。
3. 写入生成请求和候选，扣除积分，由素材后台服务领取，同时执行数由 `VIDEO_BOARD_CONCURRENCY` 决定。
4. 供应商返回任务编号后立即保存。
5. 视频下载到私有目录，核对能否解码、时长和哈希后标为完成。

从分镜导入的卡片会核对连戏，结果分两类：

- **连戏冲突**：前后镜写明的内容互相矛盾，例如同一件道具换了人持有又没有交接。必须先改好，不能跳过。
- **连戏待确认**：缺少站位、机位、人物档案等依据，常见于只按规则排时间、没有做 AI 导演细化的分镜。作者可以回来源分镜细化后重新导入，也可以在提交时确认“按当前提示词生成”。确认的内容随任务保存在 `snapshot.acceptedPending`，重试和修复沿用这次确认。

创作 Agent 自动提交时不能代替作者确认，两类都会拦下。

| 候选状态 | 含义 | 用户能做什么 |
| --- | --- | --- |
| `QUEUED` | 排队 | 等待 |
| `WAITING` | 等上一张卡完成（尾帧衔接） | 等待，或处理上一张卡 |
| `PROCESSING` | 生成中 | 等待，可以离开页面 |
| `COMPLETED` | 完成 | 预览、下载、审核、采用 |
| `FAILED` | 明确失败，积分已退回 | 重试，旧记录留档 |
| `UNKNOWN` | 已提交但结果不明 | 有任务编号时继续查询原任务，不会重新下单 |

## Muse 最终提示词

新导入的 Muse 画板会把导演稿里的运镜、听者反应、镜末变化和音效写进最终提示词，单段拍摄不超过 400 字。已保存的卡片按原写法复算，由生成计划的 `promptVersion` 区分。规则与前后对照见 [最终视频提示词补全导演细节](../muse-final-prompt-fidelity-2026-12-31.md)。

## 审核与采用

系统审核检查能否播放、时长、画幅、黑帧、静止画面、音轨和对白时间，结果写入 `VideoQualityReview`。人工审核逐项确认，有逐镜计划的要逐镜填写。逐项核对的七项表可以先看完整段，再把没有单独标记的项一次填成“通过”，保存前仍可逐项修改。

“采用”把候选加入剪辑时间线。来源镜头已经在时间线里时，页面列出受影响的片段，由用户选择替换或作为独立片段加入。采用后可以撤回，前提是时间线之后没有再变。重新生成不会改动已经采用的片段。

## 配音

`VideoBoardVoiceJob` 按台词逐句合成，再和画面混合成新的产物，见 [08](08-audio-subtitles.md)。

## 导入即梦画布

画板工具区有“导入即梦画布”，只有 `JIMENG_CLI_OWNER_USER_ID` 对应的账号能看到。创作 Agent 对话里说“导入即梦”用的是同一个组件和接口。

1. 先核对已保存的画板：人物图、场景图、素材审核、空场景名、台词和时长。片段时长取镜头合计并向上取整，超过模型上限时要求拆分。没通过时不能开始。
2. 逐步写入剧本、资产图、分镜和顺序，最后读回核对。只导入，不在即梦提交生成，不扣站内积分。
3. 关掉页面会暂停，回来点“继续导入”。内容没变的步骤跳过，不重复建卡。作者在即梦网页上改过的片段不覆盖。
4. 即梦登录失效时停在当前步骤，页面给出授权链接。链接约 10 分钟过期，可以换新，授权后接着导入。

状态：已实现，并用真实即梦账号在测试画布上验证。需要即梦命令行 1.0.27。取回视频尚未开发。方案见[自有剧本、资产、分镜导入即梦画布](../jimeng-canvas-import-design.md)。

## 接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/projects/[id]/video-board` | GET POST | 读取、保存画板 |
| `/api/projects/[id]/video-board/preflight` | GET | 生成前预检 |
| `/api/projects/[id]/video-board/generate` | GET POST | 任务列表、提交、重试、继续查询 |
| `/api/projects/[id]/video-board/quality` | GET POST | 审核记录、取帧、提交审核 |
| `/api/projects/[id]/video-board/adopt` | POST | 采用、撤回 |
| `/api/projects/[id]/video-board/voice` | GET POST | 配音任务 |
| `/api/projects/[id]/video-board/media` | GET POST | 上传和读取参考 |
| `/api/projects/[id]/video-board/optimize` | GET POST | 提示词优化 |
| `/api/projects/[id]/video-board/download` | POST | 打包选定结果 |
| `/api/projects/[id]/video-board/manifest` | GET | 合成清单 |
| `/api/projects/[id]/jimeng-canvas` | GET POST | 导入即梦画布：核对、进度、开始、推进一步、暂停、重新新建 |
| `/api/jimeng-auth` | GET POST | 即梦登录状态、发起授权 |
| `/api/video-board-results/[id]/content`、`/api/video-board-artifacts/[id]/content` | GET HEAD | 播放结果和合成产物 |

## 逐镜视频

`/editor/[id]?workspace=shots` 用于按单个镜头或相邻多镜生成视频，数据在 `Scene` 和 `LibraryAssetRender`。完成后在视频剪辑的素材区加入时间线。

## 代码

`services/video-board-*.ts`、`services/video-quality.ts`、`lib/video-board*.ts`、`components/video-board/`。原始设计见 [视频生成画板功能设计](../motion-comic/video-board-functional-design-2026-12-09.md)。
