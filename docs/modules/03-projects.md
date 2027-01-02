# 03 项目

## 用户能做什么

作者看到的是作品和集数，不再单独有“项目列表”“项目总览”两页。每一页左边都能选作品和集数。状态：已实现。

## 旧地址（2027-01-01）

| 旧地址 | 去哪里 |
| --- | --- |
| `/projects` | `/video-generation`，没有剧本的项目在左边“以前单独做的”里，可以打开、删除 |
| `/projects/[id]` | 有视频画板的去视频页，传视频来剪的去剪辑页，只有旧镜头的去旧编辑器 |
| `/editor/[id]` | 规则同上。地址后面带的参数原样保留 |
| `/editor/[id]?legacy=1` | 有旧镜头时打开旧编辑器，没有时按上面的规则走 |
| `/editor/[id]?workspace=shots` | 逐镜视频页已去掉，规则同上 |

规则写在 `services/project-home.ts`，所有旧地址都用它。找不到的项目显示“没有找到”。

原来两页里的内容这样处理：

- 进度、下一步、卡在哪里：Agent 创作的进度线和“各集进度”已经有，按作品看，不按项目看。
- 任务中心：每一页在原处显示自己的任务、失败原因和重试，不再另做一份汇总。
- 制作预检：视频页的“先报价”和“逐项核对”用的是同一份检查。
- 发布后的播放数据：在剪辑页的“更多”里，按集填，见下一节。
- 项目助手：旧编辑器里仍能打开。

## 发布后的播放数据

作者把平台后台的数填进来，系统指出最大的掉点，和同一集上一次比较，给一处修改建议。写下一集正文时，会把前几集的数据交给写作模型，所以这份数据直接影响后面的剧本。

- 入口：剪辑页“更多”里的“发布以后的播放数据”，导出过成片才显示。Agent 创作“更多设置”里有每一集的链接。也可以直接对 Agent 说“第 1 集看完比例 32%，3 秒播放率 61%”。
- 两个入口都走 `services/performance-review.ts`，存在这一集画板项目的 `generationParams.performanceReviews`，最多留 30 条。
- 看完比例、3 秒以上播放率、平均停留时长、综合互动率、转发率和留存曲线都可以留空，至少填一样。
- 不会登录平台，也不会自动发布。

## 数据和规则

- 项目是 `Project`，系列里的每一集也是一个 `Project`，用 `seriesId` 和 `episodeNumber` 关联。
- `lib/video-workspaces.ts` 规定编号前缀。`video-generation-` 是独立画板，`video-edit-` 是独立剪辑，`video-generation-episode-` 是从分镜打开的单集画板。外部工具（MCP）、剧本交接和从分镜建的项目没有前缀，镜头存在 `Scene` 里，用旧编辑器打开，否则会看到空画板。
- 删除项目会一并删除分镜媒体文件，删除后不能恢复，删除前要再问一次。
- `generationParams` 保存导出、字幕、配乐等设置。修改时带上读到的原值 `generationParamsBase`，两处同时修改不同字段会合并，改同一字段返回冲突。

`lib/task-status.ts` 把各模块的状态统一成待确认、排队、提交中、处理中、等待回执、完成、失败、待核对和取消。

## 上传

`POST /api/upload` 接收文件，`PUT /api/upload` 申请直传地址。校验类型、大小和项目归属。没有配置 R2 时保存到本机。

## 接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/projects` | GET POST | 列表、新建 |
| `/api/projects/[id]` | GET PATCH DELETE | 读取、修改、删除；`view=video-edit-settings` 只读剪辑设置 |
| `/api/projects/[id]/cover` | POST | 生成封面 |
| `/api/projects/[id]/performance` | GET POST DELETE | 读取、录入、删掉填错的发布后的播放数据。记录格式在 `lib/performance-review.ts` |
| `/api/projects/[id]/production-proof` | POST | 生成制作过程证明 |
| `/api/video-workspaces/[kind]` | POST | 新建独立画板或剪辑 |
| `/api/upload` | POST PUT | 上传文件、申请直传 |
| `/api/download` | GET | 经服务端下载已授权的媒体，单个文件最大 200 MB |

## 代码

`services/project-home.ts`、`services/performance-review.ts`、`components/creation-agent/PerformancePanel.tsx`、`components/video-board/VideoPicker.tsx`。
