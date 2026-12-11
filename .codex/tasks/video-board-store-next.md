# store 补充
上传媒体已由主agent实现 VideoBoardUpload 表，字段 id,userId,projectId,name,objectKey,contentHash,mimeType。
reference.mediaId='upload:'+id，无assetId/revision/variant。validateVideoBoardReferences需要分支查该表拥有权/hash（媒体读服务 services/video-board-media.ts 可用，但它import store，避免循环顶层依赖；用raw SQL即可）。strict时保留图片审核校验，草稿允许unresolved但禁止伪造权限。purpose字段需允许，references agent 已提供 VideoBoardReferenceZ schema。
请尽快把实际接口和验证写 .codex/tasks/video-board-store-result.md，agent消息网关隐藏主agent看不到。
