# 即梦 CLI 接入独立工程审核

2026-12-09。范围：`jimeng-cli-settings.ts`、`jimeng-cli-command.ts`、`jimeng-cli.ts`，以及逐镜、按段、视频画板和模型能力增量。只读源码及现有测试；未付费生成。

结论：请求修复。CLI 命令桥使用参数数组、拒绝 shell 拼接；固定首尾帧入口有明确阻断，任务令牌保存空间并续用，未发现本轮公开 API 接收任意 `resumeTaskId` 的路径。但新开放的逐镜与按段生成缺少应用层未知结果阻断，会造成实际重复下单。

## P1：按段生成在未知/下载失败后允许新任务重复提交

位置：`app/src/services/storyboard-segment-video.ts`，`submitStoryboardSegmentVideo` 约 234–258 行、提交回调约 322 行、catch 约 401–412 行；`storyboard-segment-video-plan.ts` 现允许 `jimeng-cli`。

触发：CLI 已受理即梦任务，随后查询失败、下载失败、callback 保存失败，或进程中断。provider 会明确报“原任务待核对”，但段级 catch 一律存 `FAILED`；下一次提交只阻断仍活跃 `PROCESSING`，还将过期 `PROCESSING` 转 `FAILED` 后直接新建任务。已保存的 `input.upstreamTaskId` 没有被恢复查询使用。因此用户按“重试”会再次执行付费 `generate-video`，而原任务可能仍成功运行。

修复：新增持久未知状态与原任务 resume；未知但没有 ID 时同样阻断重投并要求人工核对。若本轮不补全，可先禁用即梦按段通道。验证须覆盖“提交成功后查询失败→刷新→重试”、无 ID 提交超时、租约/进程中断，断言生成次数仍为 1。

## P1：普通逐镜路径也会将未知任务当 FAILED 解锁重投

位置：`app/src/services/generation/jobs/video.ts` 约 567–579、751–783、1053–1074、1088–1101 行。

触发：同上。任务虽然持久化 `upstreamVideoTasks`，但普通手动入口没有读取此记录恢复；异常后 scene 和 generationTask 都置 `FAILED`。`output.unknown` 仅为 `executionRunId` / `shortVideoParent` 设置，普通点击不保留未知标记。下一次仅检查 scene 的 `PROCESSING`，可直接创建新的即梦付费任务。

修复：所有即梦入口共享按原任务续查、未知不重投的持久规则，不能仅靠 provider 文案。若本轮限制为视频画板入口，应在服务器逐镜提交阶段明确阻断，而非仅 UI 隐藏。

## P2：明确失败的生成被降为永久 UNKNOWN

位置：`app/src/services/ai/providers/jimeng-cli-command.ts` 约 114–119 行；`jimeng-cli.ts` 约 146–159 行；`app/src/lib/video-board-generation.ts` 约 33–52 行。

命令桥将 `data.status=failed/error/cancelled/expired` 转成 `JimengCliError(GENERATION_FAILED)`，因此 provider 中检查这些终态的分支实际上不可达。provider 又将全部查询错误包装成同一普通“原任务待核对”错误，画板看到 submitted=true 只会存 UNKNOWN。明确失败的候选无法退款、不能按原流程重试，反复 resume 也会继续 UNKNOWN。

修复：保留结构化已知终态（可屏蔽上游敏感消息），使明确失败和结果未知走不同分支；`expired` 也应按经过核实的终态规则处理。增加桥→provider→画板完整测试，而非分别 mock 命令为直接业务对象。

## 其他已核对边界

- `generateJimengVideoToFile` 新任务拒绝 `imageUrl` / `lastFrameImage`；`generatePrivateShotVideo` 也拒绝固定图及前驱视频，画板预检拒绝起画图/前驱，未将固定首帧静默降为普通参考。
- 恢复路径跳过原生成 prompt/时长/参考校验是只查询的正确行为；外层画板仍对配置身份、项目归属和当前参考做校验。任务令牌不签名，但本轮仅由服务端持久化读取，不接受用户公开提交的任意 token，未发现可利用的新越权入口。
- 空间明确固定个人 `teamId=0` 并持久化到任务令牌、查询时显式传回，不受网页切换空间影响。团队空间未接入，不能声称支持。
- 输出 provider 仅检查大小和 `ftyp` 文件头；逐镜/画板经过 `generatePrivateShotVideo` 后另有 FFmpeg 实际解码。通用 provider 路径的真实媒体可播放性仍需验证。
- 画板快照记录 `soundStrategy=picture-only`，CLI 提交没有显式 `--generate-audio=false`。本轮没核实 CLI 缺省音频行为，交付前需确认实际是否符合画面/音频责任划分，不能由方舟默认值类推。
- 无画布成功 JSON 的 `thread_id/run_id/status/completed` 合同尚无真实生成回执，本轮测试全部是 mock；应把真实出片状态保留为待验证。

## 已执行验证

`cd app && pnpm exec vitest run tests/services/ai/jimeng-cli.test.ts tests/services/ai/jimeng-cli-command.test.ts tests/lib/jimeng-cli-settings.test.ts`：3 文件 30 项通过。无真实模型调用、无积分消耗。现有测试未覆盖上述应用层持久重试与错误类型跨层传播问题。

审核为当时共享工作区快照，父任务可能正在修订；本文件不宣称修复后复核通过。

## 修复后复核与 PostgreSQL 验收

已复核后续补丁：`resolveAssetVideoModel` 和 `generatePrivateShotVideo` 增加仅 `video-board` 工作流可信参数；画板两处调用明确传入该参数，原逐镜和按段调用不具备此参数，即梦在这些入口的服务器路径被阻断。因此上述两项 P1 通过收窄开放范围解决，本轮不宣称逐镜、按段已接入。

provider 查询的 `GENERATION_FAILED` 保留为已核实失败文案，画板已有终态判定可结束并退款；其他传输、下载、持久化故障继续 UNKNOWN，P2 已按代码复核解决。CLI 提交也已显式传入 `--generate-audio=false`，与画板 `picture-only` 快照一致。

新增 `app/tests/integration/jimeng-video-board.postgres.ts`，真实 PostgreSQL 存储，视频 provider 完全模拟，保留真实模型预检、画板服务、任务和积分事务。4 项覆盖：带个人空间的 `upstreamTaskId` 持久化、UNKNOWN 拒绝 retry/新提交、刷新后 resume 传原 ID 且不重扣、无 ID 未知阻断、跨用户拒绝、明确失败幂等退款以及用户显式新 retry 才清原 ID、新建 attempt。

只使用父任务指定的本机 `ai_comic_verify` 前缀隔离库。由 Node 读取测试 env，再通过 `spawnSync` 传入 `COMIC_POSTGRES_TEST_URL`；未输出凭据、未 source env、未修改 schema、未清全库。测试启动检查没有其他可执行画板任务，清理范围限本用例新建项目和账号。

运行记录：第 1 次 3/4 通过，失败为测试误断言接口存在 `canRetry` 字段；核对现有 API 后删除该字段断言，保留真实 retry API 的 409 断言。第 2 次 4/4 通过但测试预先创建多个拒绝 Promise 后串行等待，触发未处理拒绝警告；改为立即并发绑定每个 rejection 断言。第 3 次 4/4 通过、退出码 0、无未处理错误。首次格式检查发生于修改/格式化期间而未通过，随后重新格式化再检查。

复核结论：本次列出的 P1/P2 已解决；PG 持久化及恢复契约通过。真实供应商任务与实际出片仍未调用，不能据此宣称真实生成成功。
