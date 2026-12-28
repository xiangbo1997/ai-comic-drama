# 创作 Agent 选题和写作交接

## 入口与授权

新故事讨论中的单题卡允许作者选择偏好，或自己填写新要求。数字选项仍然只表达偏好。服务器核对原问题与回合，自填要求由主模型判断，限于讨论、澄清或作者明确委托的查证。写作、报价和制作各走原有确认流程。旧版卡片不会获得新权限。未建稿的历史讨论可按同会话作者原话补出搜索按钮，打开时不会联网或更新历史。

选题搜索复用剧本撰写的检索、新闻和编剧推荐服务。区分搜索能力咨询、一般热点、选题、受众调查、行业研究和查看上次报告。只向公开查询发送通用词和查找范围。建议模型会读取故事需求。联网模型和文字模型均可能产生用量。无来源时标明独立构思，媒体报道与平台原页分别显示。链接和取回时间不能证明真实播放量、留存或完播率。

## 回执与恢复

- 会话回合保存需求、单集时长、已采用方向和报告。选题子任务使用已有 GenerationTask，关联账号、会话、回合、项目及版本，按操作号去重并校验输入摘要。
- 先保存公开资料，再生成方向。生成建议失败时，可沿用已查资料，仅重做建议。中断恢复优先读取原任务，不自动重放。费用不明时先查服务商用量。
- 已确认方向写入当前对话的需求。单独点击创建写作草稿才创建剧本工作区。未给集数时按 1 集预览，单集目标长度未给出时按 60 秒预览。作者给出的三分钟会保留为 180 秒。已有作品的调研仅用于讨论。
- 同一账号、项目、会话和稿件版本的连载规划可复用公开查询完全一致且带出处的受众调查。有效期为六小时，要求重新查询或禁止联网时不复用。选题报告不能充当受众实测。

## 验收与回退

使用隔离 PostgreSQL 和模拟模型运行验证。浏览器覆盖窄屏和桌面，自填、失败保留、刷新恢复、选题采用、建稿和独立新建页。不得向生产库运行测试初始化。

~~~sh
cd app
pnpm test tests/services/creation-research tests/lib/creation-duration tests/services/creation-conversation tests/services/screenplay-research
pnpm test:postgres creation-research creation-conversation creation-discussion screenplay-research creation-serial
pnpm test:components creation-research.spec.ts creation-conversation.spec.ts screenplay.spec.ts -g '选题研究|主 Agent 提问后由作者选择提交|新建剧本搜索恢复|新项目隔离旧剧'
pnpm type-check
~~~

本次不涉及数据库迁移。回退时核对后台任务，恢复上一版 Web、两个 worker 与版本标记，保留已有报告和工作区。回退后旧界面不展示新增卡片。
