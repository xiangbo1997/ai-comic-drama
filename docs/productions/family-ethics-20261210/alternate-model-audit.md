# 当前项目可选视频模型核查（只读）

2026-12-10。目标：90秒AI真人家庭伦理单集，中文角色对白、多图参考。核查使用当前账号配置在进程内鉴权；没有提交生成、开启上游对话、刷新/改动账号配额、修改源码或配置，没有输出密钥、邮箱或令牌。

**能力最贴合原六段15秒规划的是H3；已有真实多图有声视频与可恢复任务证据最强的是Muse，但当前项目限制Muse单次1–10秒，须先重分段，不能绕过门禁或仅放宽参数表宣称15秒已验证。** 两者原生中文对白的实际表演和可懂度都需用本片正式片段验证，本轮未听审。

## 当前启用通道与证据

当前用户有8条启用的视频配置，均按实际配置检查；Flow/Grok另有本地服务，但没有该用户启用的独立VIDEO配置。

| 通道 | 本轮只读实际证据 | 对本片的适配与边界 |
| --- | --- | --- |
| Muse / muse-video（当前默认） | healthz200、readyz ready；4启用4healthy，浏览器运行；96条历史video任务、78completed；最近两条MP4成功读取和ffprobe | 最多10图；项目画板1–10秒。实际最近两条是5图、请求4秒，输出竖屏720×1280、H264、AAC单声道，均4.000秒；不是15秒和中文对白实证。 |
| MiniMax2API H3 | 配置cmxhrq6s10003le3288s054ko；目录鉴权200，账号池1 active/routable；普通积分缓存350，0条H3视频审计/0媒体 | 项目5–15秒整数、768P/2K、普通多参考图最多10张、原生同期声音。契约最匹配15秒中文剧情，但余额能否支付15秒和真实出片未验证；无本地任务续查API。 |
| MiniMax2API H3 Max | 配置cmxhrq6rk0001le32p7bwn2t8；同一账号池与余额 | 5–15秒，480P/768P，原生声音；只首/尾帧，不接受普通多参考图集合，不能把三人素材直接传成多图模式。 |
| MiniMax2API Hailuo 2.3 | 配置cmxhrq6se0005le32mx2uhy3e；同一账号池 | 768P下6/10秒、1080P仅6秒，单首帧且无声；本片对白与六段15秒规划不直接匹配。 |
| 私有Seedance 2.0 Fast / sd11-seedance-2.0-fast | 配置cmxeexep80041qx32sds14532；实际目录200登记模型 | 当前通道单首帧，画板4–10秒；余额读取尝试/api/user/self返回404，未核实准确可用额度，不能按目录可见宣布生成权限。 |
| vapi / sd20-seedance-2.0-mini | 配置cmx4tk5wz0001xo32frpnw1t1；实际目录200登记模型 | 同上，当前未核实账户余额/原生中文声音与多图能力；不能凭Seedance名称跨通道套用即梦能力。 |
| Kling / kling-v2-6 | 配置cmwk8n1020000af323xgcwoti；真实GET任务列表HTTP200/code0，当前列表为空 | 项目仅5/10秒图生视频；文档不声明原生声与多参考集合。鉴权成功不证明模型权限、余额或实际出片。 |
| 即梦官方 / seedance2.0_fast_vision | 已有真实4秒官方任务，本站落库1条completed；本轮沿用已核实登录态 | 4–15秒、普通多图；当前网站provider强制无声。CLI可原生声需另走其准确参数/计费授权，不能假定站内已接有声。 |

## Muse额度、实际时长与声音证据

账号额度来自本轮GET /admin/status读取的旧缓存，没有为本次擅自点击刷新或占用生成锁。

| 账号（匿名序号） | 周已用 | 额外余量 | 缓存读取日期UTC | 最近保活UTC |
| --- | --- | --- | --- | --- |
| 1 | 100% | 976M tokens left | 2026-12-09 00:56:27 | 2026-12-10 08:46:09 |
| 2 | 0% | 1B tokens left | 2026-12-09 06:09:55 | 2026-12-10 08:46:11 |
| 3 | 0% | 1B tokens left | 2026-12-09 06:20:21 | 2026-12-10 08:46:14 |
| 4 | 0% | 1B tokens left | 2026-12-09 06:23:30 | 2026-12-10 06:16:00 |

四个账号本轮均enabled/ok=true且未过期。这些额度足以说明存在备用池的历史余量，不能直接换算视频条数或保证此刻可生成。实时额度入口是POST /admin/accounts/{id}/quota，它会打开网页设置、占用生成锁并写缓存；本轮未调用。

已完成历史任务 `task_ec64ac8523e6401b9f25`、`task_5196feab664e400e89f5` 仅查任务元数据与媒体编码，不查看剧情画面或研究其他人的作品：两者请求4秒、5图参考，实际均4.000秒；视频H264/720×1280，音频AAC/1声道，语言标签und。**只能证明这些文件存在声音轨，不能证明轨内是中文、有人声、口型正确或已完成听审。** 它们没有中文对白请求标记，不能拿来为本片中文口播背书。

准确duration链路：项目provider `buildPayload` 发送 `duration=Math.ceil(options.duration)`；网关 `VideoRequest.duration` 接收后，`build_video_prompt` 将其转为“时长严格为N秒”的自然语言，并加入“9:16...720x1280”；resolution也仅被拼为“画质规格”。之后浏览器提交给网页助手，未见硬性设置视频时长的模型参数API。因此15只是prompt要求，实际时长必须ffprobe核对；当前网站的1–10秒门禁应保留到实际能力被证明。

## 最小准确调用与任务持久化

优先复用当前站内服务与私有媒体链，不另建代理或复制账号：

- 当前Muse配置id：`managed-local-muse2api-episode-video-owner`，`protocol=muse2api`、`model=muse-video`。Base URL会被 `asyncVideoApiBase` 补成 `http://127.0.0.1:18610/v1`；不要漏掉/v1，漏掉会把正确媒体误判404。
- 创建：**只POST一次** `/v1/videos`。body为 `{"model":"muse-video","prompt":"本段精确动作与逐角色中文台词","images":[{"url":"data:image/jpeg;base64,..."}],"duration":10,"aspect_ratio":"9:16","resolution":"720p"}`。这是语法说明，本轮没有执行。起画图+其他参考合计不超过10张；当前产品只允许1–10秒。
- 正常回执即时包含id/task_id及queued，先在同一个制作操作下保存ID、作品/分镜/版本、准确payload哈希、模型配置快照、参考图哈希与提交时刻，再轮询。provider已在首次poll前调用 `onTaskSubmitted(taskId)`；画板worker据此写入 `VideoBoardCandidate.upstreamTaskId`。
- 查询：GET `/v1/videos/{task_id}`，queued/pending/processing/running继续查询；completed读取result.filename；取片GET `/v1/media/{filename}`或GET `/v1/videos/{task_id}/content`。所有请求使用原配置源站，不向返回的任意媒体域名转发API Key。
- 项目落盘：现有 `generatePrivateShotVideo` 完整解码视频、保存用户私有文件和哈希，画板候选记录实际时长，再由 `adoptVideoBoardResult` 纳入时间线。当前画板trim=false会保留实际生成长度，不会自动剪成请求时长；本片需单独审语音与动作完整性。
- 未知恢复：有upstreamTaskId的UNKNOWN用 `resumeVideoBoardResult` 转回QUEUED，provider传入resumeTaskId时跳过POST创建，只查询原任务。创建断连且没拿到ID，则先用 `/admin/tasks` 按精确提交时间、prompt哈希/片段特征核对；不能自动新POST。该服务创建接口本身没有幂等键。
- 为六段15秒原规划坚持15秒则改用H3；为Muse重分成九段10秒仍满足用户约90秒目标。重分要重新分配逐句台词/动作和衔接，不能把15秒正文直接塞进10秒或加速说话。

## H3价格、一次提交与未知核对的真实限制

来源：`docs/minimax2api-video-integration.md`、`/software/minimax2api/UPSTREAM-VIDEO-CHECK.md`、保存的 `H3-LIVE-TOOL-SCHEMA.json` 与当前网关源码。

- 当前H3账号普通积分缓存350（免费350/购买0），读取时间2026-12-10T16:19:13Z；token plan tier为空，无有效订阅实证。H3/H3Max在适用M Plan周额度能覆盖全条时用周额度，否则用普通账号积分，旧Token Plan不支付H3系列。
- **没有查到15秒/768P的准确预估金额或只读报价API。** 工具原文说由服务计算；不能从350余额、其他模型或前次任务推价。未使用上游信息对话查询“价格”，因为历史核查仅开工具说明会话也实扣30积分。
- H3准确body：`{"model":"minimax-h3","prompt":"精确中文剧情和声音要求","duration":15,"ratio":"9:16","resolution":"768P","image_urls":["data:image/jpeg;base64,..."]}`，POST `/v1/videos/generations`。参考合计请求需低于项目3.9MB阈值/网关4MiB；项目对参数被adjusted、空媒体和下载失败都保留待核对。
- 同步网关当前VideoTimeout为600秒，源码注明慢H3可能15–30分钟；可能返回200/pending、detail自然语言但没有媒体。当前网关没有通用任务查询API，项目也不能从detail猜任务ID后宣称可恢复。H3Max通常更快，但那是契约描述，不是本账号真实生成实测。
- **客户端只POST一次，不等于网关只提交一次。** `VideoGenerations`内部按routing.maxAttempts循环，当前值为3；部分错误会再调用上游Completion。没有Idempotency-Key或X-Request-ID去重实现，不能给“只接受一次”的保证。
- 审计req_id在请求结束时随机生成，不返回用于实时关联的响应header。可用唯一User-Agent并保存本地payload/hash/时间窗做关联，因为审计确实保存userAgent；它是核对标记，不是幂等凭证。审计按模型、请求时段与准确请求体核对，入口 `/admin/api/audits`，画廊 `/admin/api/gallery`。审计不保存上游SessionID，不能把缺失字段当作已具备续查。
- 即使无视频产生，上游对话回合仍可能扣普通积分；“视频明确失败/没生成”不等于“绝对零扣费”。费用只能按本任务真实回执/明细记录，不以账号余额差冒称本剧实扣。

## Flow/Grok补核

- Flow容器运行且healthcheck健康，实际挂载 `/software/flow2api/data`。只读其数据库有3个账号，全部is_active=0，access token时间均在2026年7月已过；缓存余额分别90/0/0，不能把第一个90称当前可用余额。过去有18条completed，但旧账号状态不能证明当前可调度。当前项目亦未启用独立Flow视频配置。
- Grok容器真实数据在Docker volume `grok2api-upgrade_candidate-data/_data/backend.db`，不是源码目录旧accounts.db。只读真实库有117个web active、117个build active及117个console reauthRequired；video_720p配额窗口汇总remaining=0，最新同步2026-12-10 16:23:36Z。目录列有grok-imagine-video能力不代表当前720p额度可用；也未核480p、具体时长/中文原生声。本项目只有Grok图像/LLM/TTS配置，没有启用Grok视频配置。
- 未读取/输出账号邮箱、用户名、JWT或Cookie。没有为尝试这些后备通道改模型配置、重登录或触发生成。

## 证据与失败记录

结构化脱敏记录：`alternate-model-audit-evidence.json`；精确源码哈希在该文件中。Muse初次历史取片因临时脚本漏补/v1得到404，修正为配置源站/v1/media后两条都200并完成ffprobe；这不是生成失败，也未重提任何生成。曾只用filename推断video的中间汇总已补查kind：全部96条确为video，78条completed。未用失败请求或目录成功替代作品质量结论。
