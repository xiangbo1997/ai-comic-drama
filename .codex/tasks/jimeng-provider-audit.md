# 即梦视频接入：现有代码只读审计

日期：2026-12-09。范围为当前工作树源码与既有文档，只读审计；未读取凭证、数据库或提交生成任务。唯一新增文件为本报告。

## 结论

当前没有官方 `jimeng-novel` CLI 或火山方舟视频适配器。已有 `sd11-seedance-2.0-fast` 来自第三方网关，不能作为即梦官方 CLI/方舟已接入的证据。仅安装 CLI/Skill 也不会自动让应用的视频下拉框、私有资产链路及后台任务调用它。

若官方 CLI 经过实际命令确认可独立生成视频，可只利用其模型能力，不必调用小说改编、剧本、分镜或画布流程。最终采用 CLI 还是方舟 API，应按账号授权和可调用模型能力选择；本报告不推测官方接口参数。

## 可复用链路

| 责任 | 文件 | 已有行为 |
| --- | --- | --- |
| Provider 接口 | `app/src/services/ai/types.ts` | `VideoProvider.generateVideo(options, config, requestOptions)` 返回持久视频 URL；支持 AbortSignal。 |
| 统一门面 | `app/src/services/ai/index.ts` | 视频生成超时与观测，按 protocol 路由；Muse/异步网关已有各自超时配置。 |
| Provider 分派 | `app/src/services/ai/provider-factory.ts` | 支持 runway/kling/fal/flow2api/muse2api/proxy-unified/openai；无官方即梦协议。未知协议显式失败。 |
| 异步任务 | `app/src/services/ai/providers/async-video.ts` | 第三方 `/videos/generations` 创建、轮询、下载；创建仅发一次。`resumeTaskId` 只续查；`onTaskSubmitted` 先保存上游任务号；未知状态报待核对。 |
| 下载校验 | `app/src/services/ai/providers/async-video-transport.ts` | `requestSignal`、临时网络错误判断、128 MiB 有界读取及 MP4 文件头检查。可复用通用下载校验，但不能复用未证明相同的 HTTP 协议。 |
| 文件型适配示范 | `app/src/services/ai/providers/muse2api.ts` | `generateMuseVideoToFile` 示范生成到临时文件，再由资产路径统一持久化。CLI 最适合提供相同层级的 `generateJimengVideoToFile`。 |
| 私有资产模型门禁 | `app/src/services/assets/shot-video.ts:86` | `resolveAssetVideoModel` 只放行 Muse、指定网关首帧模型与 Flow2API i2v；asset-references 目前仅 Muse。 |
| 私有资产执行 | `app/src/services/assets/shot-video.ts:591` | `generatePrivateShotVideo` 把私有图转成 data URL，支持上一镜尾帧；Muse 多图分支/网关临时授权图分支/Flow2API 分支；最终 FFmpeg 解码、测时长、保存私有派生媒体。 |
| 后台恢复 | `app/src/services/video-board-generation.ts:490` | 传入 `resumeTaskId`；`onTaskSubmitted` 把上游任务号写入 candidate。异常后未知状态保留待核对。 |
| 按段生成 | `app/src/services/storyboard-segment-video.ts:322` | 提交后将上游 ID 写入持久任务输入。 |

## 现有 Seedance 不是官方接入

`app/src/lib/async-video-settings.ts` 将两个 chuangxiangai 网关识别为异步协议，并把 `sd11-seedance-2.0-fast` 和 Grok 限定为白名单私有首帧通道。`isPrivateAsyncFrameModel` 同时校验模型、协议、网关 origin、路径；不能给官方即梦复用这个身份。

`app/src/services/ai/video-capabilities.ts` 当前 Seedance 条目为整数 4–10 秒、单首帧、无首尾帧。此声明只对应当前第三方通道；不能根据模型家族名复制到 CLI 或方舟。既有 `docs/research/seedance-storyboard-ecosystem-2026-12-08.md` 也明确 CLI、方舟、Muse 使用各自接口和配额。

## 最小实施路径

1. 先核实官方 CLI 的 `--help`、独立 video create/status/download、模型能力、授权保存及机器可读输出。创建只执行一次；已有 ID 必须只查原任务；登录失效应在提交前给出可执行提示。
2. 若选择 CLI，新增独立 `jimeng-cli` 视频 protocol 和服务端适配，不通过 shell 拼接用户 prompt，不允许浏览器传入可执行文件路径；采用参数数组/标准输入、受控临时目录和有界输出。账号应由服务进程身份授权；个人 CLI 会话不能默认当作所有网站用户共用账号。
3. 新增 provider factory、协议类型白名单、模型能力表、超时与连接测试。CLI 状态/模型列表检查不能宣称真实生成已成功；默认测试不创建付费视频。
4. **同时修改私有资产入口** `resolveAssetVideoModel` 与 `generatePrivateShotVideo`，显式选择官方即梦分支，复用私有图读取、尾帧提取、落盘视频验证和媒体持久化。只改 factory 无法满足当前视频画板与资产工作流。
5. 更新设置 UI 和配置 API 的认证语义。`app/src/app/api/ai-models/configs/route.ts` 当前强制非空 API Key；`app/src/lib/ai-config.ts` 统一解密 apiKey；CLI OAuth 应显式建模，不能填假 Key 绕过。若仅先做服务端单账号 CLI 验证，应如实标明尚未完成网站多用户接入。
6. 新增官方即梦的模型列表/状态检查，明确已授权、未授权、授权失效、缺权限、余额与实际出片的验证层级。平台计费、候选记录和归属继续沿用现有工作流。

## 定向验证建议

- `app/tests/services/ai/provider-factory.test.ts`：路由到正确 provider；未知协议显式失败。
- 新 provider 单测：参数传递、无 shell 注入、创建一次、提交回调、续查不重建、取消与超时、未知状态、下载校验。
- `app/tests/services/ai/video-capabilities.test.ts`：只登记可读文档和实际命令已证明的能力。
- `app/tests/services/asset-shot-video.test.ts`：私有首帧、多图支持边界、临时文件和媒体归属。
- `app/tests/services/video-board-generation.test.ts` 与隔离 PostgreSQL `app/tests/integration/video-board-generation.postgres.ts`：上游任务 ID 持久化与刷新续查，未知状态禁止重复提交。
- 模型设置/工作台桌面与手机：授权入口附近显示恢复步骤，按钮保持等待状态，失败不丢原始输入。
- 授权后真正完成一条最小视频，检查实际编码、时长、下载和私有落库；成片主观质量另验。

## 待核实

官方 CLI 的独立视频命令、JSON 输出 schema、任务查询及下载恢复语义；账户配额及付费确认机制；服务进程能否隔离多用户授权；官方模型对本地图片/公网图、首尾帧、多参考图、声音与时长的实际支持。以上均不能从当前仓库代码推出。

## 审计结果

已运行 Sequential Thinking，完成源码静态检查。未运行测试（无业务源码变更），未安装 CLI、未授权、未提交生成、未部署。外部 API 事实与安装由主 agent/调研 agent 核实。
