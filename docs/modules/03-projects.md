# 03 项目与总览

## 用户能做什么

在 `/projects` 新建、搜索、改名和删除项目，按系列归组查看各集。打开项目总览可以看到每个制作阶段的状态、下一步、阻塞原因、任务和模型状况。状态：已实现。

## 数据和规则

- 项目是 `Project`，系列里的每一集也是一个 `Project`，用 `seriesId` 和 `episodeNumber` 关联。
- `lib/video-workspaces.ts` 规定独立视频工作区的编号前缀。`video-generation-` 是独立画板，`video-edit-` 是独立剪辑，`video-generation-episode-` 是从分镜打开的单集画板。旧项目没有前缀，从视频生成入口打开时进旧编辑器，否则会看到空画板。
- 删除项目会一并删除分镜媒体文件，删除后不能恢复。
- `generationParams` 保存导出、字幕、配乐等设置。修改时带上读到的原值 `generationParamsBase`，两处同时修改不同字段会合并，改同一字段返回冲突。

## 项目总览

`services/project-overview.ts` 汇总已有数据，不额外保存一份状态。

| 来源 | 内容 |
| --- | --- |
| 导演阶段 G0 到 G12 | 每个阶段的状态、说明、是否锁定 |
| 任务 | 通用任务、写作任务、画板生成、项目助手、导出 |
| 画板预检 | 缺素材、模型能力不符等阻塞原因 |
| 模型配置 | 连接测试结果和近 30 天实际表现，见 [10](10-ai-models.md) |

`lib/task-status.ts` 把各模块的状态统一成待确认、排队、提交中、处理中、等待回执、完成、失败、待核对和取消。

## 任务中心

点击总览里的任务数量打开任务中心。

**筛选**：可按进度（全部、进行中、需要处理、已完成）和来源（剧本、分镜与素材、视频画板、项目助手、导出）筛选，两个条件同时生效。每个选项显示数量。没有结果时说明当前筛选条件，并可一键清除。

**详情**：展开一条任务可以看到任务类型、模型、提交时间、完成时间、耗时、积分、重试建议、是否可能已扣费和任务编号。没有记录的项目写“未记录”，不猜测。耗时从开始执行算到完成；没有开始时间时从提交算起，并标明含排队。

待核对和失败的任务归入“需要处理”。总览最多读取最近 100 条通用任务，超过时页面注明只显示最近的任务。

验收：进行中、需要处理、已完成三组相加等于全部；切换筛选后详情保持对应；375 像素宽时筛选可以换行，不出现横向滚动。

## 上传

`POST /api/upload` 接收文件，`PUT /api/upload` 申请直传地址。校验类型、大小和项目归属。没有配置 R2 时保存到本机。

## 接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/projects` | GET POST | 列表、新建 |
| `/api/projects/[id]` | GET PATCH DELETE | 读取、修改、删除；`view=video-edit-settings` 只读剪辑设置 |
| `/api/projects/[id]/overview` | GET | 项目总览 |
| `/api/projects/[id]/cover` | POST | 生成封面 |
| `/api/projects/[id]/performance` | GET POST | 按集录入留存曲线、看完比例、3 秒以上播放率、平均停留时长、综合互动率和转发率，曲线和单项都可以留空，但至少填一样。指出掉点，和同一集上一次的数据对比，给出一处修改建议。记录格式和读取方法在 `lib/performance-review.ts` |
| `/api/projects/[id]/production-proof` | POST | 生成制作过程证明 |
| `/api/video-workspaces/[kind]` | POST | 新建独立画板或剪辑 |
| `/api/upload` | POST PUT | 上传文件、申请直传 |
| `/api/download` | GET | 经服务端下载已授权的媒体，单个文件最大 200 MB |

## 代码

`services/project-overview.ts`、`lib/project-overview.ts`、`lib/task-status.ts`、`lib/task-filter.ts`、`components/project-overview/`、`app/(dashboard)/projects/`。
