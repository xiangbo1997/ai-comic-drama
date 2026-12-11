# 视频画板全部功能实现，用户已授权实现和上线
参考 docs/motion-comic/video-board-functional-design-2026-12-09.md 1.1。保持原深色琥珀主题，不能把未实现能力说成可用。共享工作区有其他修改，不回退。

## 并行接口约定
lib/video-board.ts 由 store agent 负责，导出：
VideoBoardDocument={name:string, defaults:{duration:number,aspectRatio:'9:16'|'16:9'|'1:1',videoConfigId?:string}, cards:VideoBoardCard[]}
VideoBoardCard={id:string,title:string,prompt:string,references:VideoBoardReference[],duration:number,aspectRatio:'9:16'|'16:9'|'1:1',videoConfigId?:string,sourceSceneIds:string[],predecessorCardId?:string}
VideoBoardReference 从 lib/video-board-references.ts 导入/再导出。可加字段但避免删除约定字段。
VideoBoardWorkspace={id:string,version:number,document:VideoBoardDocument,history:Array<{version:number,createdAt:string}>,assets:AssetSetMember[]}
GET /api/projects/[id]/video-board 返回 {board:VideoBoardWorkspace}；POST 同路径保存 {operationId,expectedVersion,document}，返回 {board}；POST {action:'restore',operationId,expectedVersion,version} 恢复历史。保存事务乐观锁+operationId持久幂等，历史不可变。读取新画板返回 version0 空卡列表而不自动写库，首次保存创建。

lib/video-board-references.ts 由 references agent 负责，纯函数与 zod schema：
VideoBoardReference={id:string,type:'image'|'voice',alias:string,name:string,assetId?:string,revisionId?:string,variantId?:string,mediaId?:string,contentHash?:string,kind?:'character'|'location'|'prop',voiceId?:string,provider?:string,manual?:boolean}
parseVideoBoardMentions(prompt,references) => {occurrences:Array<{start,end,alias,referenceId?:string,type:'image'|'voice'}>,unresolved:Array<{start,end,alias,type}>}
compileVideoBoardPrompt(prompt,references,{startImageReferenceId?:string}?) => {sourcePrompt,compiledPrompt,compilerVersion,attachments:VideoBoardReference[],occurrences,unresolved}; 重复媒体去重；[图N]对应附件顺序；voice标记在请求副本移除但原文不改。
allocateVideoBoardReference(existing,candidate: Omit<VideoBoardReference,'id'|'alias'>) => VideoBoardReference；同资源同用途复用，image稳定 -序号；voice @使用XX的声音。
replaceVideoBoardMention(prompt,references,start,replacement,all=false) => {prompt,references}；单处换图分配不同alias，全卡保留alias映射。已知最长匹配，@林秀兰-1围裙只到-1，未知alias保留待选，UTF16。

## 前端
新组件 app/src/components/video-board/VideoBoardWorkspace.tsx 接收 {projectId:string}，整合上述 endpoint；GET模型复用已有 /api/ai-config? 或核对真实入口；主agent负责插入现有工作台的画板入口。生成接口主agent提供 POST /api/projects/[id]/video-board/generate {operationId,expectedVersion,cardIds:string[]}，GET 同路径 {groups:[{id,cardId,cardVersion,status,error?,results:[{id,status,videoUrl?,duration?,error?}]}]}，轮询恢复。服务端预检问题通过409 error返回；生成前必须保存当前稿件。content URL /api/video-board-results/[resultId]/content，单文件下载可 ?download=1。
采用接口 POST /api/projects/[id]/video-board/adopt {operationId,resultId,expectedTimelineVersion,overlap:'replace'|'append'|undefined}，冲突返回409与error、overlapClipIds；读取剪辑版本 GET /api/projects/[id]/video-edit。
上传接口 POST /api/projects/[id]/video-board/media multipart file 返回 {reference:VideoBoardReference}；参考媒体预览 /api/assets/media/[mediaId]/content (请核对真实已有路径)。
界面支持多卡、粘贴全文、@候选具体图/音色、未解析标记选图、素材池重排删除/单处或全卡替换、卡片复制重排移除、默认参数、保存/自动保存/历史、下载、批量生成、拖放上传/手机按钮、格式帮助、等待失败刷新反馈。提示词优化/站位导演/故事版可用本地结构编辑与候选差异作者采用，不伪称AI能力。

## 分工文件所有权
store agent：lib/video-board.ts, services/video-board-store.ts, migrations新SQL, api/projects/[id]/video-board/route.ts, 对应tests。不改schema.prisma。
references agent：lib/video-board-references.ts 和 tests/lib/video-board-references.test.ts，样例fixture。不改其他。
frontend agent：components/video-board/** 以及对应 browser fixture/tests。不要改旧工作台入口，主agent接入。
主agent：generation、result content、upload、adopt及旧工作台入口/worker集成、发布。
每人先适量有意义测试再实现，汇报文件和验证，不把模拟当真实上线。
