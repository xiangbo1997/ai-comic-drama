# 08 配音、字幕与配乐

## 用户能做什么

| 能力 | 状态 |
| --- | --- |
| 单镜对白和旁白配音，情绪和语速调整 | 已实现 |
| 视频画板按台词逐句配音，保留或去掉原声 | 已实现 |
| 自动给角色分配音色 | 部分实现，内置音色按性别轮换，没有年龄区分 |
| 字幕样式、位置、逐字动画 | 已实现 |
| 从视频原声识别字幕 | 已实现，剪辑片段见 [07](07-video-edit-export.md) |
| 内置配乐、分段配乐、上传配乐 | 已实现，曲目文件需在部署时下载 |
| 音效库 | 已实现 |

## 声音是主时间轴

配音比画面长时，按 `lib/av-duration-reconcile.ts` 的规则延长画面，不会把说话加速到听不清，也不会截断台词。对白估时用 `lib/shot-timing.ts`。

## 语音合成

统一入口 `synthesizeSpeech()`，服务商见 [10](10-ai-models.md)。音色编号按服务商区分，换服务商后旧音色不再适用，`lib/tts-voice.ts` 会退回该服务商的默认音色。旁白使用固定的中性音色，角色音色在作品内互斥分配（`lib/voice-casting.ts`）。

`lib/tts-emotion.ts` 把镜头情绪换成各服务商支持的参数。服务商不支持情绪时只调整语速。

## 画板配音

`VideoBoardVoiceJob` 记录结果版本、台词位置、角色和声音。逐句提交前写入检查点，结果不明时暂停等待核对，不重复合成。全部完成后和原视频混合，生成新的产物，原视频不变。声音开始时间修改后只重新混合，不重新合成。

## 字幕

- 每行最多 15 个汉字宽度，单段最短停留 1.2 秒，切分在 `lib/subtitle-segments.ts`。
- 样式在 `lib/subtitle-style-normalize.ts` 统一校验，导出转成 ASS 烧录，剪映草稿保留为可编辑文字。
- 字幕落点避开手机平台的按钮区，见 `lib/safe-area.ts`。
- 整片识别 `/api/projects/[id]/transcribe` 写入镜头台词，用于旧编辑器。剪辑片段识别只写时间线。

## 配乐与音效

- 曲目清单在 `lib/bgm-library.ts`，文件放在 `public/bgm/`，不进仓库。`scripts/fetch-bgm.mjs` 按清单下载，部署脚本会自动执行。
- `lib/bgm-files.mjs` 检查文件大小和 MPEG 帧，避免把错误页当成音乐。
- 分段配乐由情绪推断（`lib/emotion-bgm.ts`、`lib/bgm-segments.ts`）。
- 对白出现时配乐自动压低，默认开启。
- 音效在 `lib/sfx-library.ts`，每条有标签、授权来源和触发方式。

## 响度

成片统一到 -14 LUFS，峰值上限 -1.0 dBTP。人声先单独处理再进入混音，滤镜在 `services/video-synthesis/filters/audio.ts`。

## 接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/generate/tts` | POST | 单镜配音，成功后扣费 |
| `/api/projects/[id]/transcribe` | POST | 整片识别字幕 |
| `/api/projects/[id]/video-board/voice` | GET POST | 画板配音任务 |
| `/api/projects/[id]/video-edit/subtitles` | POST | 剪辑片段字幕识别 |
