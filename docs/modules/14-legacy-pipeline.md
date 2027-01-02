# 14 旧版制作管线

`/editor/[id]` 是最早的逐镜编辑器，另有一条七步自动流程。现在只有镜头存在 `Scene` 里的项目会打开它，主要是外部工具（MCP）和剧本交接建的项目。有视频画板的项目自动转到视频页，规则见 [03](03-projects.md)。页面顶部写明这是以前的做法。这里只修缺陷，不扩展。

## 七步流程

`services/agents/workflow-engine.ts` 依次执行剧本解析、角色设定、分镜、图片、视频、配音和审片，步骤代码在 `services/agents/workflow/steps/`。进度存 `WorkflowRun` 和 `WorkflowArtifact`，页面用事件流显示。扣费按产物逐项执行，重复运行不重复扣。

重启后处于 `RUNNING` 且 15 分钟没有更新的流程会被标为失败，需要用户重新发起，已生成的镜头不会丢。

## 短剧剧本

`DramaScript` 保存从一段原文生成的单集剧本和分镜表。完整的多集写作在剧本写作模块。

## 物理地点

`ProjectLocation` 保存地点描述和参考图，用于同一地点的背景一致。剧情标题和物理地点是两个字段。

## 接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/workflow`、`/api/workflow/[id]`、`/api/workflow/[id]/events` | GET POST、GET DELETE、GET | 自动流程、停止、进度流 |
| `/api/script/parse`、`/api/script/parse/[id]` | POST、GET | 剧本解析 |
| `/api/generate/image`、`/api/generate/video`、`/api/generate/analyze-scene` | POST | 单镜生成 |
| `/api/generate/tasks/[taskId]` | GET | 任务状态 |
| `/api/scenes/[sceneId]/attempts` | GET PATCH | 历史版本、选用 |
| `/api/projects/[id]/scenes`、`/api/projects/[id]/scenes/[sceneId]` | GET POST、PATCH DELETE | 镜头 |
| `/api/projects/[id]/scenes/insert`、`/api/projects/[id]/scenes/reorder`、`/api/projects/[id]/scenes/[sceneId]/duplicate` | POST | 插入、排序、复制 |
| `/api/projects/[id]/characters` | GET POST PUT DELETE | 项目角色关联 |
| `/api/projects/[id]/script-import` | POST | 导入剧本 |
| `/api/projects/[id]/drama-script`、`/api/projects/[id]/drama-script/[scriptId]` | GET POST、PATCH | 单集剧本 |
| `/api/projects/[id]/drama-script/[scriptId]/storyboard`、`/api/projects/[id]/drama-script/[scriptId]/grid-image` | PATCH POST、POST | 分镜表、宫格图 |
| `/api/projects/[id]/drama-research` | POST | 题材检索 |
| `/api/projects/[id]/locations`、`/api/projects/[id]/locations/[locationId]`、`/api/projects/[id]/locations/describe` | GET、PATCH、POST | 地点 |
| `/api/projects/[id]/locations/[locationId]/generate`、`/api/projects/[id]/locations/[locationId]/generate/[taskId]` | POST、GET | 地点参考图 |
| `/api/projects/[id]/continuity-check`、`/api/projects/[id]/continuity-check/[taskId]` | POST、GET | 相邻画面检查 |
| `/api/projects/[id]/suggest-links` | POST PUT | 尾帧衔接建议 |
| `/api/projects/[id]/review-report` | GET | 审片报告 |
