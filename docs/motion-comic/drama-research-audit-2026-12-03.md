# 短剧市场研究与剧查查接入审计

> 阶段记录：本文记录此前一轮审计；当前接入状态以后续[剧查查搜索与钩子接入](./drama-search-integration-2026-12-03.md)为准。公开搜索已接入，官方实时接口仍需授权，新写稿已增加独立钩子审核。

日期：2026-12-03。范围：当前仓库短剧写稿、自动生产与已有热点检索代码，以及本轮可读的剧查查官方公开资料。此文记录研究证据和能力边界，不代表已取得剧查查榜单、看过参考剧或验证成片效果。

## 结论与代码证据

当前短剧生成链路没有接入剧查查，也没有自动执行“先查热门短剧再写稿”。全仓专名检索 `剧查查|juchacha|juchach`（排除依赖、构建及私有 artifacts）未发现已有集成。代码具备通用联网搜索能力，不能据此声称某一次短剧生成实际使用了该能力。

| 核查对象       | 可核实行为                                                                             | 代码位置                                                                                                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 短剧写稿 API   | 校验世界观、人物、题材、时长、画幅和风格；组装输入后直接发起编剧，没有热门短剧研究步骤 | [输入校验](../../app/src/app/api/projects/[id]/drama-script/route.ts#L28)、[输入组装](../../app/src/app/api/projects/[id]/drama-script/route.ts#L89)、[调用编剧](../../app/src/app/api/projects/[id]/drama-script/route.ts#L224) |
| 短剧服务       | 直接实例化并运行编剧 agent                                                             | [generateDramaScript](../../app/src/services/drama-script.ts#L51)                                                                                                                                                                |
| 编剧 agent     | 根据输入构造提示词，调用普通 `chatCompletion`；没有榜单服务或搜索工具调用              | [提示词构造](../../app/src/services/agents/drama-script-agent.ts#L112)、[模型调用](../../app/src/services/agents/drama-script-agent.ts#L144)                                                                                     |
| 自动生产解析   | 加载系列记忆后解析已有文本，没有市场调研步骤                                           | [runScriptStep](../../app/src/services/agents/workflow/steps/script.ts#L22)                                                                                                                                                      |
| 既有公开热点源 | 抖音公开热搜、今日热榜快手、小红书公开网页检索                                         | [来源定义](../../app/src/services/short-video/hot-discovery/sources.ts#L11)、[读取与不可得状态](../../app/src/services/short-video/hot-discovery/sources.ts#L240)                                                                |
| AI 热点检索    | 面向抽象短视频选题和原创改编，不等于家庭逆袭短剧榜单研究                               | [实际搜索调用及任务](../../app/src/services/short-video/hot-discovery/store.ts#L281)                                                                                                                                             |
| 助手通用搜索   | 可以按显式查询读取公开资料，未证明某次短剧创作已执行检索                               | [web_search 工具](../../app/src/services/assistant-tools.ts#L75)                                                                                                                                                                 |

[2026-11-19 历史部署记录](../short-video/deployment-shared-model-search-2026-11-19.md)记载共用模型联网搜索实际测试成功，也明确平台官方授权搜索 API 尚未接通。该记录不能作为剧查查使用记录，旧日期的热点快照不能当作本次实时榜单。

## 剧查查公开来源与本轮边界

- 官方来源：[DataEye 国内短剧、小说等全行业数据产品页](https://www.dataeye.com/app.html)。2026-12-03 本轮直接读取 HTTP 200；页面明确写明“剧查查（小程序）”为 DataEye 旗下产品，面向短剧产业链从业者。
- 本轮官方页面提供的是产品介绍，没有取得可用的实时榜单条目、榜单周期、名次、热力值统计口径或开放 API 文档；未进入小程序读取数据。
- 外部检索工具 Exa 因未配置 API key 返回 401；降级使用 Bing RSS 查找来源，再直接读取官方页面。检索摘要用于定位页面，官方正文用于确认产品身份。
- 搜索出现同名网盘兑换网站 `ju-cha-cha.com`。它不能作为 DataEye 剧查查的官方数据来源。
- 本轮没有参考剧的完整观看、原声听审或逐镜分析，没有取得平台留存、收藏、转化等后台数据，不能认定当前“最火的剧”、预测播放量或宣称已拆解其镜头节奏。

## 生成前研究记录最小模板

研究记录应随选题/稿件版本保存。能够读取榜单时保留原始链接、原文口径与快照时间；只能看到标题或二手报道时，将结论限制在实际可核实范围。平台、周期或统计口径不同的指标不直接排序；没有榜单不能补造作品和名次。

```yaml
researchId: "项目/集数/研究版本"
source:
  provider: "例如 DataEye 剧查查；按实际来源填写"
  urlOrLocator: "公开链接，或可复核的小程序页面路径/导出记录位置"
  evidenceFile: null # 可选：实际保存的快照/人工导入记录；不要填不存在的文件
  sourceType: "OFFICIAL_BOARD | OFFICIAL_REPORT | SECONDARY_REPORT | USER_IMPORT"
board:
  name: null # 榜单原名，未取得则留空
  platformAndGenreScope: null # 所属平台、题材/人群和覆盖范围
  metricDefinition: null # 热力值、播放量、投流等原文定义；未知明确标注
  period: null # 日榜/周榜及开始结束时间、来源时区
  publishedOrUpdatedAt: null # 来源声明的更新时间，不能用访问时间代替
  entries: [] # 仅记录实际取得的 { title, rank, metricValue, metricUnit }
access:
  accessedAt: "实际访问时间及其时区"
  status: "AVAILABLE | PARTIAL | UNAVAILABLE | UNVERIFIED"
  unavailableReason: null # 例如只能读取产品介绍、需要登录、未取得统计口径
observations:
  verifiedFacts: [] # 每条绑定来源；注明仅标题/简介/片段/完整观看等观察范围
  unverifiedClaims: [] # 比如未看原剧、不知留存、无播放量证据
creativeDecision:
  audienceProblem: "本项目拟回应的具体观众情绪或问题"
  reusableMechanism: "有依据的冲突、信息顺序或道具叙事方法；注明证据范围"
  originalChoices: [] # 原创人物动机、因果链、场面与道具，和来源事实分开
  rejectedOptionsAndReasons: [] # 同质化、逻辑不成立、无法制作等
  decision: "研究可用 | 需补证 | 暂不采用"
```

数据不可得时仍可开展原创创作，但记录必须保留 `UNAVAILABLE` 或 `UNVERIFIED`，不能描述为“已经参考最新热榜”。有榜单只证明相应作品在特定范围、特定时间和口径下的排名，不能代替原剧观看、剧作分析或科学的流量效果验证。

## 后续接入原则

先形成可复核的研究简报，再决定受众、题材、差异化人物关系和冲突；可用已核实公开报道或人工导入记录起步。自动接入应在取得真实可访问的数据来源、适用权限和字段口径后实现。本次没有新增 API、自动抓取任务或收费调用。

市场研究提供选题依据；镜头时长仍应由本集台词、动作、情绪停顿和因果衔接决定，不应因榜单套路、固定秒数或工具片段长度而强制均分。
