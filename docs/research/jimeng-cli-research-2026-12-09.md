# 即梦视频模型接入调研（2026-12-09）

结论：官方即梦短剧 CLI 有用，1.0.15 已提供独立视频生成入口 `generate-video --no-canvas`。仅把即梦用作视频模型时，无需迁移本项目的剧本流程，也无需创建即梦画布。它是依赖本机官方 CLI 和即梦用户授权的通道，与火山方舟 API Key 通道的配置、模型目录和计费分别管理。

## 已核实依据与验证范围

- 官方安装入口：<https://jimeng.jianying.com/novel-cli>，本轮安装脚本指向 1.0.15 发布包。
- 官方发布包：<https://lf3-static.bytednsdoc.com/obj/eden-cn/psj_slcvu_hupthlyk/ljhwZthlaukjlkulzlp/jimeng-novel/versions/1.0.15/scm-1.0.0.751/general/package.tar.gz>。
- 随包文档：`skills/jimeng-drama/SKILL.md`、`references/ops/cli-and-canvas.md`，当前安装位置 `/root/.codex/skills/jimeng-drama/`。
- 实际执行本机 CLI 的 `--help`、`generate-video --help`、`query-result --help`、`credit estimate --help`、`node create/run/result --help`、`login --help`，均返回成功。
- 本调研没有执行登录、读取凭证、创建画布、提交生成或扣费。登录和真实出片是否成功须以主任务后续回执为准。
- Context7 无相关库；Exa 搜索返回 401，已改读官方发布包和官方文档原文，没有以搜索摘要代替证据。

## CLI 的最小视频接入路径

1. 由运维在运行生成 worker 的同一系统用户下安装官方 CLI，完成 `status`、非交互发起授权、用户浏览器确认及 `login --wait`。看到授权页面、退出码 0、用户表示已授权，均不能代替 CLI 的已登录回执。
2. `model list --type video -j` 获取真实目录，以返回的原始模型 ID 调用 `model describe`，校验时长、分辨率、比例和参考素材限制。
3. `credit estimate --model <模型ID> --param duration=<秒> --param resolution=<分辨率> -j` 无需建节点即可获取报价。未知价不能按 0 计；活动或目录参考价不能证明免费。
4. 报价和实际参数一致后，使用 `generate-video --no-canvas --model <模型ID> --prompt <原文> --duration <秒> --ratio <比例> --resolution <分辨率> -j` 提交一次，保存返回的 `thread_id`、`run_id` 和空间信息。
5. 使用 `query-result --no-canvas --thread-id <ID> --run-id <ID> -j` 查询；成功后 `--out` 下载到私有存储并核验实际编码媒体。轮询超时只继续查询，不再次执行 `generate-video`。

命令以上均为语法说明，其中生成命令会消耗即梦积分，本轮调研没有执行。正式接入应通过参数数组调用可执行文件，不能拼接 shell；限制可执行路径和输出目录，保留 CLI JSON 回执，避免将 token 或本地凭据复制进项目配置。

`generate-video` 支持重复传入 `--image`、`--video`、`--audio`，分别接受本地路径、HTTPS URL 或 `resource:<assetId>`，还支持 `--generate-audio`、`--task-type`、`--seed`。`--task-type` 的实际可用值取决于模型，不能仅凭 CLI 参数存在认定某模型支持。

## 必须保留的能力边界

- **首尾帧**：1.0.15 的 `generate-video --help` 没有 `--first-frame`、`--last-frame`，`--generate-type` 标明“未适配”。不能把本项目首帧要求静默降为普通参考图并称已支持首帧模式。
- **需要首尾帧时**：`node create` 提供首尾帧参数，但需要画布节点；先由 `model describe` 确认支持，首尾帧不可与普通 `--ref` 混用。若本轮仅实现无画布通道，应先禁用不受支持的首尾帧操作并给出原因。
- **未知提交**：无画布一次性生成每次调用都会提交新任务。收到 `running` 或中途超时，保留原回执继续 `query-result`。若连任务 ID 都未取到，需保留未知状态核对，不能自动重提。
- **结果判定**：JSON 顶层成功可能只表示查询请求成功；还要读取 `data.status` 和 `data.error_message`，包括模型仅会员可用、积分不足或业务失败。
- **同机账户**：CLI 采用本机授权态，生产 worker 与交互终端若使用不同系统用户，不能假定登录态自动共享。多租户产品不能将一个管理员即梦账号隐式当成每个用户账号。
- **会员和余额**：只根据当前账号查询与服务端实际拒绝判断。登录失败、空间权限、积分不足、网络故障不可统一归因为会员限制。

## 与官方火山方舟 API 的区别

| 项目 | 即梦官方 CLI | 火山方舟 Seedance API |
| --- | --- | --- |
| 入口 | 官方本地 `jimeng-novel` | HTTP API |
| 授权 | 即梦用户浏览器授权，本机 CLI 保存登录态 | 方舟 API Key；须开通对应模型 |
| 最小提交 | `generate-video --no-canvas` | `POST /api/v3/contents/generations/tasks` |
| 查询与取回 | `query-result`，支持下载 | `GET /api/v3/contents/generations/tasks/{id}` 返回视频 URL |
| 画布 | `--no-canvas` 无需画布；节点路径另选 | 无需画布 |
| 配额与费用依据 | CLI `credit estimate` 与实际积分回执 | 火山方舟账户和该通道现行计费规则 |
| 适合用途 | 用户明确使用即梦账号、先完成现有产品的视频通道 | 以 API Key 管理的服务器模型调用 |

方舟官方创建文档明确支持 API Key 鉴权、异步创建与查询，并按模型区别文生视频、首帧、首尾帧及多模态参考能力。两条通道虽然使用 Seedance 模型，但不能互换 CLI 模型 ID、参数合同、登录方式或余额。当前官方查询文档说明视频 URL 有效期 24 小时，必须及时转存；这一规则不能未经验证直接套用到 CLI 通道。

官方原文：

- 创建任务：<https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh>
- 创建任务 Markdown：<https://docs.volcengine.com/docs/zh/ark/create-video-generation-task-api.md>
- 查询任务：<https://docs.volcengine.com/docs/zh/ark/get-video-generation-task-api.md>
- API Key 管理：<https://ark.volcengine.com/region:cn-beijing/apiKey>

建议本项目先将官方 CLI 无画布模式接入为独立 provider，完成用户登录和实际模型目录检查；以真实服务端返回决定开放能力。通过一次真实生成、查询恢复、文件下载和媒体核验，才能称“真实出片接入成功”。仅安装和帮助命令通过应称“CLI 已安装，生成待验证”。

## 登录后只读补核

主任务完成 CLI 授权后，本调研只读执行两个 `model describe`，服务端返回如下：

| 参数 | `Seedance_2.5_flash` | `seedance2.0_fast_vision` |
| --- | --- | --- |
| 展示名 | 即梦 Seedance 2.5 Flash | 即梦 Seedance 2.0 Fast VIP |
| 时长 | 4–30 秒，默认 10，步长 1 | 4–15 秒，默认 10，步长 1 |
| 分辨率 | 480p、720p；默认 720p | 480p、720p；默认 720p |
| 比例 | 16:9、21:9、9:16、4:3、3:4、1:1 | 同左 |
| 提示词上限 | 15000 | 5000 |
| 参考数量 | 图片 10、视频 5、音频 5；另有 total=50 | 图片 9、视频 3、音频 3 |
| 模型首帧 / 尾帧 | true / true | true / true |

目录的首尾帧能力不表示无画布生成参数已支持首尾帧。`priceHint` 仅是参考价，不能代替当前批次报价，也不能证明账号有提交权限。

`schema get --command generate-video -j --full` 和 `schema get --command query-result -j --full` 只给命令 flags、notes、文字 returns，未提供生成响应 JSON Schema 或实际成功样例。随包 Skill/scripts 也未发现消费 `thread_id`、`run_id` 的例子；只有节点路径 `localPath` / `localPaths` 的交付说明。因此无画布 `videos[].url`、`videos[].path` 等字段仍需以真实回执确认，不能凭节点接口类推。首次同时传两次 `--command` 被 CLI 合并为未知命令并拒绝；分开调用两次后成功，本过程未生成付费请求。
