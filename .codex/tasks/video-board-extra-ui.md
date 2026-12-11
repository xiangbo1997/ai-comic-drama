# 追加完整功能UI（主agent实现后端）
1. AI提示词优化 POST /api/projects/[id]/video-board/optimize {prompt,references,configId?:string,instruction?:string} => {prompt:string}。等待按钮持续反馈、原稿保留，结果放现有候选并列，作者采用后保存。
2. 多角色配音 POST /api/projects/[id]/video-board/voice {operationId,resultId,ttsConfigId?:string,lines:[{start:number,end:number,startMs:number,referenceId:string}],mixOriginalAudio:boolean} => {job:{id,status,error?,resultId?}}。GET /voice返回{jobs}轮询。
start/end为当前结果sourcePrompt对白文本UTF16范围，startMs为作者设置在视频内的开始时间，referenceId对应已保存voice引用。不得把未绑定角色自动用别人的声音。完成结果旁配音并合成展开，按台词行提取源文原范围、角色提示，作者每行选voice与开始秒。未关联人物给去正文@音色下一步。默认保留环境音开关可选，ModelSelector category=TTS。音轨超出视频时服务端失败保留输入，普通画面生成不强制逐镜时间。
GET job.COMPLETED返回resultId到/api/video-board-results/[id]/content。按钮等待持续到后台结束，刷新GET恢复。
3. 独立产品审核包括这些UI，完成后更新产品报告。后端正在实现，可先mock E2E明确边界。主agent只改新增service/API，不改组件。
