# 10 模型配置与 AI 服务

## 用户能做什么

在 `/settings/ai-models` 按文字、图片、视频、配音四类添加密钥，测试连接，选择默认模型，并查看每个模型的实际表现。密钥用 AES-256-GCM 加密保存，接口只返回脱敏结果。

### 页面布局

- 顶部五类：文字、联网搜索、图片、视频、配音。每类下面直接写“已接入”或“没接入”，联网搜索写“可不接”。
- 已接入的服务排在前面，状态写“正在使用”“备用”“已停用”，没测过或连接失败单独标出。常用的“改用这个”“测试连接”“修改”用文字按钮，停用和删除放“更多”。
- 没接入的服务收在“接入其他服务”里，这一类一个都没接时默认展开。自己的中转站也从这里添加。
- 填写窗口先只问密钥和模型。接口格式和中转地址收在“高级”，自己加的服务或填过中转地址时默认展开。
- 连接外部工具（MCP）只从头像菜单进入，命令和能做什么写在页面里。

## 服务商

| 类别 | 协议                                                                      | 状态                   |
| ---- | ------------------------------------------------------------------------- | ---------------------- |
| 文字 | `openai`、`claude`、`gemini`、`grok`、`proxy-unified`，含各种兼容地址     | 已实现                 |
| 图片 | `openai`、`gemini`、`fal`、`replicate`、`siliconflow`                     | 已实现                 |
| 视频 | `runway`、`kling`、`jimeng-cli`、`muse2api`、`minimax2api` 及异步兼容接口 | 已实现                 |
| 视频 | `minimax`（海螺官方）、`luma`（Dream Machine）                            | 已实现，待真实密钥核对 |
| 配音 | `volcengine`、`elevenlabs`、`openai`、`gpt-sovits`                        | 已实现                 |
| 配音 | `fish-audio`                                                              | 已实现，待真实密钥核对 |

“待真实密钥核对”表示请求和响应按官方文档实现，并用模拟服务测过成功、失败和恢复，没有发起过真实付费调用。

即梦走官方命令行，只允许服务器登录账号的主人使用。Seedance 2.0 使用 Muse 通道时不经过即梦。

## 调用流程

1. `lib/ai-config.ts` 读取配置，核对归属，解密密钥，校验自定义地址不指向内网。
2. `services/ai/index.ts` 提供 `chatCompletion`、`generateImage`、`generateVideo`、`synthesizeSpeech`。
3. `services/ai/provider-factory.ts` 按协议选择适配器。协议只允许 `types/ai.ts` 里登记的值。
4. `services/ai/video-capabilities.ts` 声明每个视频模型的时长、画幅、参考图和尾帧能力，提交前据此校验。

异步视频适配器的要求：拿到任务编号立刻回传保存；重启后用编号继续查询；提交阶段的网络错误算结果不明，不自动重新提交；查询阶段的网络错误可以重试。

## Fish Audio

- `POST {地址}/v1/tts`，默认地址 `https://api.fish.audio`，模型放在请求头 `model`。
- 模型 `s2.1-pro`（默认）、`s2-pro`、`s1`。音色是 Fish Audio 的声音编号。在素材库的角色声音里选“Fish Audio 音色”并填编号，保存为 `fish:编号`；角色没有指定时用配置里的默认编号。
- 语速限制在 0.5 到 2.0，返回 MP3。
- 401 提示密钥无效，402 提示余额不足，429 提示请求过快。

## MiniMax 官方视频

默认地址 `https://api.minimax.io`。中国区账号填对应的官方地址。

| 模型                                            | 接口 | 时长                        | 图片       |
| ----------------------------------------------- | ---- | --------------------------- | ---------- |
| `MiniMax-Hailuo-2.3`、`MiniMax-Hailuo-2.3-Fast` | v1   | 6、10 秒，1080P 只支持 6 秒 | 首帧       |
| `MiniMax-Hailuo-02`                             | v1   | 6、10 秒                    | 首帧、尾帧 |
| `MiniMax-H3`、`MiniMax-H3-Highspeed`            | v2   | 4 到 15 秒                  | 首帧、尾帧 |

v1 完成后返回文件编号，再换取一小时有效的下载地址。v2 直接返回地址。两者都马上转存。视频画板和逐镜生成都可以使用，图片以数据形式提交，不需要公网地址。官方 Key 不再需要填写 Group ID。`minimax2api` 是另一条自建通道，两者互不影响。

## Luma

- `POST {地址}/dream-machine/v1/generations`，默认地址 `https://api.lumalabs.ai`。
- 模型 `ray-2`、`ray-flash-2`，时长 5 或 9 秒，支持首帧和尾帧。
- 图片必须是公网能访问的地址。本地地址会在提交前拒绝，并提示配置对象存储。

## 可灵

`kling-v3` 接受 3 到 15 秒整数时长，`kling-v2-6` 和 `kling-v2-5-turbo` 只接受 5 或 10 秒。三个型号都走官方图生视频接口，只开放首帧。默认仍是 `kling-v2-6`。多镜头、角色元素和声音控制没有接入。`kling-v3` 的参数按公开接口资料接入，还没有用真实账号生成过。

## 协议纠正

火山引擎、ElevenLabs、Fish Audio、Runway、Luma、MiniMax、可灵、Fal、Replicate 的官方地址只认自家协议。设置页以前会把部分服务商存成 `openai`，导致请求发错格式。现在没有自定义地址时按服务商纠正，填了自定义地址则保留用户选择。实现在 `lib/native-provider-protocol.ts`。

## 连接测试

`/api/ai-models/test` 和 `/api/ai-models/configs/[id]/test` 优先用不产生费用的接口核对密钥。图片模型和部分语音通道只有真实生成才能确认可用，测试会生成一张小图或一小段语音，页面在测试按钮附近写明供应方可能计费。其余没有免费接口的服务商，页面写明“只能在首次生成时验证”。

测试通过后 30 分钟内原样保存，配置直接标为已通过，不用再测一次。凭证由服务端签名，绑定账号、服务商、密钥、地址、协议、模型和附加参数，改动任意一项都要重新测试。

## 实际表现

页面显示每个模型最近 30 天在本账号的真实任务结果，帮助选模型和发现通道异常。

- 数据来自图片、视频、配音、资产图和画板候选的已结束记录，不额外调用服务商。
- 样本数、成功率、耗时中位数和 P95，以及失败原因分布。失败原因分为限流、余额、鉴权、超时、内容限制和其他。
- 只统计记录了模型的任务。这个版本之前的逐镜任务失败时没有记录模型，用成功记录反推会让成功率虚高，所以不计入。
- 逐镜任务只保留 30 天，选 90 天时以画板和资产图为主，页面有说明。
- 用户取消和执行中的任务不计入。结果不明单独计数，不算成功也不算失败。
- 样本少于 10 条时标为“样本不足”，不给好坏结论。
- 供应商没有返回质量分，页面不显示画质分数。

`GET /api/ai-models/metrics?days=30`，天数可选 7、30、90，只读本人数据。实现在 `services/provider-metrics.ts`，分类复用 `lib/provider-health.ts`。

## 观测

配置 Langfuse 后，文字调用会记录脱敏的模型、耗时和用量。私有写作内容只记元数据。没配置时不发送任何内容。

每次文字、看图和联网搜索请求另在本站数据库的 `ModelCall` 表留一行，只有用途、模型、上限、字数、结束原因和耗时，不含提示词和回复。规则见创作 Agent 主文档 A8“每次文字模型调用都留记录”，查询见 17.9。实现在 `services/ai/model-call.ts`。新增文字调用时传 `purpose`，在后台任务入口用 `withModelCallContext` 带上任务和剧本编号。

## 接口

| 接口                                                        | 方法                      | 说明                           |
| ----------------------------------------------------------- | ------------------------- | ------------------------------ |
| `/api/ai-models/providers`、`/api/ai-models/providers/[id]` | GET POST、GET PUT DELETE  | 服务商列表、自建服务商         |
| `/api/ai-models/configs`、`/api/ai-models/configs/[id]`     | GET POST、GET PUT DELETE  | 我的配置                       |
| `/api/ai-models/configs/[id]/test`、`/api/ai-models/test`   | POST                      | 测试已存配置、测试未保存的参数 |
| `/api/ai-models/models`                                     | POST                      | 从服务商读取模型列表           |
| `/api/ai-models/preferences`                                | GET PUT                   | 默认模型和并发偏好             |
| `/api/ai-models/metrics`                                    | GET                       | 实际表现                       |
| `/api/ai-models/search`、`/api/ai-models/search/models`     | GET PUT POST DELETE、POST | 联网搜索的来源设置和模型列表   |

## 接入新服务商

1. 在 `types/ai.ts` 登记协议，在 `services/ai/providers/` 写适配器。
2. 在 `provider-factory.ts` 分派，在 `video-capabilities.ts` 声明能力。
3. 在 `prisma/seed.ts` 增加服务商行，在 `connectivity-test-connection-probes.ts` 增加免费的连接核对。
4. 用模拟响应测试提交、轮询、失败、恢复和密钥不外泄。
5. 更新本文。真实付费核对需要单独确认预算。

已有环境更新服务商列表时运行 `npx tsx prisma/seed.ts --only=fish-audio,minimax,luma,kling`，只改列出的服务商。

## 在用到的地方换模型

- 分镜页、素材页能直接换默认的视频、出图模型，组件是 `components/ai-models/DefaultModel.tsx`，只列启用并测试通过的。视频页按段换。对 Agent 说“出图模型换成……”走 `choose_model`，改的是同一处。
- 模型配置页不再放“一次生成多张时”的设置，它只对旧编辑器有用，旧编辑器的弹窗里能选。接口和数据保留。
