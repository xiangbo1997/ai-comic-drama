# 90 秒家庭伦理真人短剧：只读制作链路勘察

勘察时间：2026-12-10。工程勘察 agent 独立执行，不提交生成、不扣费、不改部署或现有源码。配置有历史成功记录，只读目录检查不等于本轮真实生图、语音或视频通过。

## 当前真实环境

- 本工作区也是生产服务目录：`/software/ai-comic-drama/app`。Next 服务在 `127.0.0.1:3100`；公网 `https://comic.cloudsentryai.com` 和本机入口均 HTTP 200。
- `ai-comic-drama`、`ai-comic-asset-worker`、`ai-comic-screenplay-worker`、`ai-comic-short-video-worker` 均 active。worker 使用 `app/build/*.cjs`；改源码不会自动修改运行中的构建，不能直接把工作区文件存在说成已上线。
- `ffmpeg`、`ffprobe` 可用。官方即梦 CLI 当前登录成功，自动刷新可用；没有重新发起授权或提交生成。
- 数据库存在 VideoBoardGeneration、VideoBoardVoiceJob、VideoBoardVoiceLine、VideoEditTimeline 表。唯一 ACTIVE 超级管理员 id 为 `cmtstl7w10000ud32khgjgyug`。没有读取或输出邮箱、密码、API Key、访问凭据。

## 已配置能力

| 类别 | 默认配置 | 本轮证据边界 |
| --- | --- | --- |
| 图像 | chat2api / gpt-image-2.6，配置 cmtv6fubg0008nv32nlo0ocn6 | 历史 12 月 5 日 SUCCESS；本轮只读 /models HTTP 200 且登记该模型，没有生图 |
| 视频 | Muse 视频（服务器）/ muse-video | 默认值必须由作品明确覆盖，不能误以为站内默认就是即梦 |
| 官方即梦 | Seedance 2.0 Fast，配置 cmxgx5giw0001wb326jn8hs2x，OAuth | 12 月 10 日历史 SUCCESS；本轮只读 status 登录成功 |
| TTS | OpenAI TTS / gpt-tts，配置 cmwgjgsr40000ln32qyxhyr2f | 历史 12 月 8 日 SUCCESS；本轮只读 /models HTTP 200 但未登记 gpt-tts，没有合成语音，当前真实可用性待核对 |
| 备选 TTS | grok / grok-voice-latest | 最近 FAILED，不能选用后宣称可用 |

官方 CLI 的实际已发布通道只支持普通图片参考；首尾帧、视频音频参考不能由参数存在推断网站已接好。

只读目录新证据：图像默认模型 gpt-image-2.6 已登记；TTS 默认模型 gpt-tts 在当前 /models 未登记。目录未登记不能证明接口一定不支持，但历史 SUCCESS 已不足以支撑本轮可用结论。调用中只在进程内解密鉴权，输出仅类别、模型、HTTP 状态和登记结果，没有输出 endpoint 或凭据。

## 最短可执行项目路径

1. 在当前账号创建独立作品，明确 `style=realistic`、`aspectRatio=9:16`，保留剧本原文与版本，避免复用红球测试作品或既有多集作品。项目创建接口为 `POST /api/projects`，参数 `title/description/style/aspectRatio`。
2. 若需要项目内 Scene 与分镜来源，可构造已验证的 TimedDocument，调用 `POST /api/projects/{id}/storyboard-import`，先 `{action:"import",source:{kind:"file",document},preview:true}` 读取预览与确认 token，再携带 token 导入。或复用 `saveProjectStoryboard` 服务；该路径验证对白时长和连戏，不应直接绕过错误。
3. 完整剧本也可用 `POST /api/projects/{id}/script-import` 导入，但此入口会调用已配置 LLM 分析并可能改写、审核，不能把它当零成本原文存储。已完成原创与审核时，保存作品 inputText 和明确的文档原文可避免无意义重复分析。
4. 调用现有 `saveVideoBoardWorkspace(owner,projectId,{operationId,expectedVersion:0,document})` 保存六张 15 秒卡（或最终确定的分段）。卡片至少含 id/title/prompt/references/duration/aspectRatio/sourceSceneIds，明确即梦 videoConfigId。已批准素材通过既有私有素材接口关联，不将私有文件路径当公网URL。
5. 当前网站即梦 provider 强制无声。真人剧需要可听对白与口型。可在报价授权后经官方 CLI 生成有声片段，保存准确 prompt、模型参数、thread_id/run_id 与真实回执，未知结果只查原任务，不能再提交。不得把后配 TTS 自动混入叫成口型已同步。
6. 本项目已有真实 CLI 结果导入先例：`.codex/artifacts/jimeng-release-20261210/production-sample.ts`。仅复用其方法，**不要原样执行**：该脚本专属旧红球项目和旧回执。用 `savePrivateDerivedFile(owner,mp4Path,'video/mp4')` 转入用户私有目录；完整解码与 ffprobe 后，事务写入 VideoBoardGeneration/Candidate，绑定真实任务号、准确卡片快照、实际媒体哈希与时长。completed 仅表示任务和媒体落盘完成，不能当质量审核通过。导入既有结果不产生新的站内或供应商生成扣费。
7. 调用 `adoptVideoBoardResult(owner,projectId,{operationId,resultId,expectedTimelineVersion})` 加入剪辑时间线。此服务自动探测是否有原片音轨；每次读取新版本再采用下一段。设置 sourceSceneIds 以便完整集覆盖检查。
8. 视频结果从 `/api/video-board-results/{resultId}/content` 经鉴权播放；作品入口 `/editor/{projectId}?workspace=board`；剪辑入口 `/editor/{projectId}/video-edit`。站内导出用 `POST /api/projects/{id}/export`，传当前 `videoEditVersion` 与 `videoEditScope:"full"`，不能用 preview 混称完整集。
9. 成片单独保留完整解码、编码帧、字幕安全区与完整听审证据。生产任务 completed、哈希一致、静帧抽查均不能替代作品质量复核。

## 本次真实目标暴露的项目缺口

### P0：默认合成会丢失模型原声

`app/src/services/video-synthesis/merge-clips.ts` 的默认多片合并仅 `-map [outv]`，未合并任何内嵌音轨。`video-synthesis.ts` 在默认 ENABLE_VIDEO_XFADE 不为 0 且有两段及以上时进入此路径，即使转场为硬切也不能据此保证原声保留。最终混音的 voiceLabels 仅取独立 scene.audioUrl，BGM / 音效分支也未纳入原片对白。

实际后果：官方 CLI 有声片段导入与播放正常，站内导出可能成为无声片，或只剩 BGM。includeAudio=true 不能独立修复。

建议最小完善：合并阶段按真实音轨存在性保留、补齐静音并正确处理时间；终混显式把合并片原声加入对白混音与响度链。验证必须使用真实 FFmpeg 有声/无声混合素材，核对时间、两段可辨识音频内容、BGM 下对白、无声音频补齐与转场，不以字符串测试代替。

### P1：即梦原生音频未接网站参数

`app/src/services/ai/providers/jimeng-cli.ts:185` 固定 `--generate-audio=false`。原声策略必须在前端、生成参数、快照、恢复任务和实际参数中一致。若先用官方 CLI 原生有声后导入，可以完成本作品，但不能说网站原生有声生成功能已完成。

### P1：后配音不等同真人口型

虽然源码存在 `video-board-voice.ts`，其能力是逐句 TTS 与混音，不包含可靠的真人口型修复。必须实际核对各角色音色、轮到谁说话、口型与停顿，不应把可播放音轨当表演通过。

### P2：源代码、构建与上线状态要分开

存在大量既有未提交改动；本轮不得覆盖或整体重建发布这些变更。生产服务是否具备某功能，需要以已部署构建和实际入口验证，不能按源码目录推断。
