前端追加已实现 AI optimize 调用与候选并列。Voice UI 需要 GET generate groups 每项返回 sourcePrompt 及 references=group.snapshot.card.references（含voice）。当前只返回attachments image不够；请加 references 字段。
VoiceJob前端按 sourceResultId 或 input.resultId 匹配当前原视频，GET voice需返回其一。POST voice亦需同字段，否则刷新过滤后任务消失。
当前UI按额外需求执行 resultId,ttsConfigId,lines[{start,end,startMs,referenceId}],mixOriginalAudio，operationId本机持久化，处理中按钮一直等待、GET恢复。多句未绑定角色不自动套别人的声线。
