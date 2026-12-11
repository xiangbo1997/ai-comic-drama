# 即梦视频接入发布独立复核（2026-12-10）

范围：发布候选源码与即梦定向测试。主任务负责用户批准的一次 4 秒 / 720p / 16:9 / Seedance 2.0 Fast 真实提交及上线；本审核不调用付费接口、不改生产、不接触凭据。

最终结论：`jimeng-video-cf157d80dc64` 已上线，正式构建、既有官方任务续查、媒体及私有下载、生产 owner 绑定与桌面 / 手机联调证据复核通过。账号隔离、固定首尾帧阻断和未知任务防重投门禁保持有效。真实测试累计仅一次，原任务回执实扣1积分。会员拒绝的准确表达与恢复缺口保留，不能用本次成功账号的出片替代该异常路径验收。下文制作过程中“待回执”是历史状态，以末节最终核验为准。

## 源码门禁复核

1. `getUserVideoConfig` 在 exact 模式及默认 / 平台 fallback 最终协议为 `jimeng-cli` 时，均以请求用户 `userId` 执行 `jimengCliAccessIssue`，其他网站用户不能因平台默认视频配置使用服务器即梦登录态。配置装配保存真实配置所属 `configOwnerId`；provider 另验证该归属。
2. `JIMENG_CLI_OWNER_USER_ID` 优先于 `PLATFORM_FALLBACK_USER_ID`，两者均为空时拒绝。部署回执须证明 Web 和实际消费画板任务的 worker 使用同一系统用户及归属绑定，而非仅交互 shell 有环境变量。网页参数不能控制可执行路径或登录态目录。
3. `resolveAssetVideoModel` 与 `generatePrivateShotVideo` 均要求服务端可信 `workflow=video-board`，画板显式传参。普通逐镜和按段即梦入口受阻；无画布只允许普通图片参考，不能把固定首帧 / 前卡尾帧降为普通参考。
4. 画板存在 UNKNOWN 时，提交新操作也被活动任务检查阻断；retry 仅接受 FAILED；resume 必须同时为 UNKNOWN 且拥有已存原任务 ID。无 ID 的 UNKNOWN 不能自行续查或重复付费提交，只能保留人工核对。
5. 有原任务 ID 时编码包括 `threadId/runId/teamId=0`，查询显式使用原空间。恢复读取服务端持久记录，公开 API 不接受任意用户提供的任务 token。跨用户结果读取、resume、retry 均先校验项目及用户归属。
6. CLI 执行使用 `execFile(..., shell:false)`，二进制仅由服务器环境配置；提示词作为单一参数传递。原始 CLI 错误 / stderr 不直出浏览器，公网参考先走 `safeFetch`、流式限额，临时图片后缀与 MIME 一致。提交显式关闭生成音频。

## 待核对：会员拒绝不能被当成普通未知错误永久锁定

当前命令桥将顶层 error / `SUBMIT_REJECTED` 等统一转成 `CLI_FAILED`；provider 在提交阶段 catch 所有异常后统一输出“未取得任务 ID、结果待核对”。假如真实 CLI 在受理前明确拒绝会员权限，应用仍会成为无 ID UNKNOWN，用户看不到会员原因，也不能在权限补齐后通过现有 retry 流程恢复。

查询阶段的 `data.status=failed` 会转为 `GENERATION_FAILED`，provider 再转已核实失败文案，因此能够 FAILED / 退款 / 显式 retry；但是具体会员原因也被丢弃，当前 UI 只能显示一般失败建议。

这是恢复与错误表达缺口，不应通过把所有无 ID 错误都标失败解决。应依本次实际官方拒绝回执，仅对能证明未受理的拒绝码或明确业务失败识别为已失败，并传递经过限制的可操作原因；超时、无法解析和传输中断仍保留 UNKNOWN。若本次真实请求成功，该缺口仍应如实记录，不能将“账号目录可见”称为会员权限验收。

## 测试与最终回执

本轮重新执行以下模拟测试，不产生供应商调用：

`cd app && pnpm exec vitest run tests/services/ai/jimeng-cli.test.ts tests/services/ai/jimeng-cli-command.test.ts tests/lib/jimeng-cli-settings.test.ts tests/api/jimeng-config.test.ts`

4 文件 87 项通过，退出码 0。前日真实隔离 PostgreSQL 4 项恢复契约已有独立记录，不能代替本轮真实生成或生产环境验收。

待主任务提供：一次提交原始结构的脱敏回执、终态 / 下载 / 编码媒体技术与观看核对、部署文件清单及运行用户 / 绑定环境验证、发布探针和回退位置。审核收到后续回执再补最终结论。

已只读核对主任务生成的中间回执：`jimeng-live-20261210/submit.exit.json` 退出码 0，`submit.stdout.json` 和两份 query 回执均为顶层 `status=running`、`data.status=running`、`completed=false`、`error=null`。命令桥允许此顶层状态，不会把正常 running 判错；当前只证明已提交与仍在生成，尚无成功产物证据。本审核没有代为执行查询或提交。

`jimeng-release-20261210/binding-audit.json` 是部署前基线，两个进程均 `HOME=/root`、默认 CLI 存在，绑定字段为空；此基线不能证明发布后已绑定 owner。该项等待最终发布回执，以不泄露凭据的布尔 / 一致性断言核对。

## 真实终态与独立媒体验证

主任务唯一获批提交的最终回执为 `jimeng-live-20261210/query-1796866539510188660.json`，审核独立读得：顶层 `status=success`、`error=null`，`data.status=succeeded`、`completed=true`，个人空间 `team_id=0`，`canvas.status=skipped`。`videos` 共 1 项，字段为 `assetId/download_url/draft/output_path`。真实无画布回执使用下载地址及输出路径，不能将先前模拟的 `url/path` 字段声称为实测合同。

费用依据为该原任务 `credits`：`deducted=1`、`preDeducted=0`、`returned=0`、`settlementStatus=4`。这是任务实际回执，不通过账号余额差推算，也不把本次实扣推广为其他模型或后续任务定价。

`adapter-result.json` 为 `ok=true/resumed=true/submittedNew=false`。独立计算 `red-ball.mp4` 与 `adapter-red-ball.mp4` 的 SHA-256 完全相同：`49831111b13de811ebd87e07cbd953e7a11d8270c75380666b1165c5bfa952b7`。证明本次适配器续查下载取得同一原任务媒体，未以新生成冒充恢复。

独立执行 `ffprobe` 得到 H.264、1280×720、24 fps、4.041667 秒，仅视频流、没有音频流。独立执行 `ffmpeg -v error -xerror -i adapter-red-ball.mp4 -map 0:v:0 -f null -` 完整解码退出码 0。

已通过 `view_image` 实际查看每 0.5 秒采样的 8 帧 `frames.png`：首个采样画面红球尚未入画，随后红球由画面左侧进入并沿木桌持续向右移动，末个采样接近右侧边缘；可见帧中球形保持圆润，球与桌面接触、阴影及倒影连续，木桌边缘和灰色背景无明显突变。左上“AI生成”和右下“即梦AI”标识保留，未见裁切或遮挡。本检查可支持简单物体运动样片的图像一致性与水印完整性，不证明复杂人物、口型或长段叙事质量。该视频无音轨，本审核未进行听审，也未将静帧采样说成完整动态主观观看。

## 部署候选范围只读核对

当前 stage 为 `stage.path` 指向的隔离目录。独立核对 `overlay-manifest.json` 共 48 项，逐项文件存在且 SHA-256 全部符合 manifest；依赖回执 `sourceFiles=409/missing=[]`。候选以保存的生产源码归档为基线，新增 opt-in `workspace=board` 分支及原工作台入口，不替换默认编辑工作台。

48 项清单未包含 `VideoBoardVoice.tsx` 或 optimize API；逐项搜索本次源码未发现 `VideoBoardVoice`、optimize、voiceover 或语音生成调用。基础 `VideoBoardPrompt` / `VideoBoardWorkspace` 保留既有图片及角色音色候选、引用类型和资产入口文案，这些不构成新增原生声音生成能力；实际画板快照和即梦 CLI 提交仍为 `picture-only` / `--generate-audio=false`。

预览 env 审计表明文件权限 0600、仅本机 55441 的 `ai_comic_verify` 前缀隔离库、`productionDatabase=false`。这是候选预览证据，不代替发布后服务归属 / 环境绑定、健康探针、数据库新增范围及回退材料的最终核验。本审核未修改 stage、未重新生成视频、未执行生产操作。

## 正式构建联调与发布脚本复核

已读 `preview-smoke-round2.json`：25 项通过，桌面 1366px / 手机 390px 覆盖真实 CLI 状态目录、OAuth 无 API Key、原工作台入口、私有 MP4 哈希与 Range 播放、ZIP、缺参考和旧入口受阻、刷新恢复、无横向溢出、无页面异常与匿名拒绝。`preview-worker-result.json` 为 COMPLETED、hashMatches=true、originalTaskRetained=true、newProviderSubmissions=0；ZIP 校验桌面和手机各 2 文件且视频 hash / manifest 一致。这是正式构建配真实 worker 对既有官方任务的续查测试，没有新增付费任务。

空 API Key 解密缺陷的修复已独立读码：`assembleServiceConfig` 仅 `rawProtocol=jimeng-cli` 跳过数据库 API Key 解密，其他协议继续原 decrypt；保存配置的测试路由对已存 CLI 配置同样跳过，不将 OAuth 空字符串误当解密失败。独立运行 `tests/lib/jimeng-config-owner.test.ts` 与 `tests/api/jimeng-config.test.ts`，2文件12项通过，退出码0。

以下是对准备脚本的只读工程审核，并非本审核执行生产：

- `switch.py` 在非阻塞部署排他锁内进行发布；gate 要求同一 version 的构建、冻结源码、worker 自检、正式预览回执和48项源码哈希。先备份 env / version / worker，并保留旧静态资源；Web 停收请求后再次确认活跃任务为0，再停止相关 worker。邻居两个 worker 不切换，并要求发布前后 PID 一致。
- 停止写入相关服务后执行 PG custom dump，确认 PGDMP 文件头并通过 `pg_restore --list` 验证备份目录。两份已冻结 SQL 逐行只含13张画板相关新表、索引和新 `VideoBoardCandidate` 的幂等加列；同一事务施加5秒锁等待与60秒语句限制，没有 DROP / DELETE / TRUNCATE，也没有语音或优化业务表。
- 发布只切换 Web、资产 worker bundle、版本及 owner 环境绑定；内外网检查实际版本、鉴权和入口静态文件 hash；检查两个服务均 root、同应用目录、HOME=/root、运行进程实际 owner 绑定匹配。worker `--check` 是有时间戳的只读 readiness，不冒称持久 daemon 心跳。
- 发生失败按已变更对象恢复旧 `.next`、env、worker、版本并验证旧健康及 hash；新增表和历史保留，不通过 DROP 或恢复整库删除上线期间数据。脚本已有临时目录 + mock 生命周期三项结果，未代替真实失败回退演练。
- `configure-production.ts` 只针对明确 owner，验证 SUPER_ADMIN 和私有 provider 的 slug 归属，新增 OAuth 视频配置 `isDefault=false`，已有配置不覆盖；未切换原默认模型。创建成功记录回执，不存真实 CLI 凭据。
- `production-sample.ts` 只创建 owner 测试项目并导入已核实 `red-ball.mp4` 和原 thread/run ID，snapshot 明确标注 `official-cli-real-generation-test-import`、siteCreditsCharged=0/newProviderSubmissions=0。代码没有生成提交；不是把网站内的新下单伪造成已经测试过。已完成回执可复用；部分导入失败保留项目 ID，应先核对再恢复，不自动再建付费任务。
- `live-smoke.mjs` 使用服务器 AUTH_SECRET / NEXTAUTH_SECRET 签发300秒会话 JWT，只放内存浏览器 HttpOnly / Secure / SameSite=Lax cookie；不改账号密码、不写 token / secret 到文件、不启用 trace / HAR / storageState。认证后检查当前 owner、OAuth 状态目录、媒体 hash、ZIP 和实际浏览器播放，结束关闭 context；只读目录测试不是付费提交。生成的页面截图和 JSON 只记录检查项与版本。

第三轮冻结回执 `jimeng-video-cf157d80dc64` 的 Web / TypeScript 构建成功，worker 自检 noSubmissions=true、源码956文件、清单外改动为空。审核时 `preview-smoke.json` 仍标第二轮 `jimeng-video-5accdc0a14b3`；switch 精确版本 gate 会拒绝这种不匹配，必须取得第三轮同版本预览成功后才满足执行条件。手机标题两处布局修订应以最终截图验证，不能沿用第二轮已发现问题的截图作为通过证明。

## 最终上线证据独立复核

最终 `preview-smoke.json` 已为第三轮同版本 `jimeng-video-cf157d80dc64`、27项通过、submittedJobs=0，原同版本 gate 缺口已关闭。

`deploy-result.json` 为 ok=true，32项探针按本机 / 公网各16项组成：每个 origin 的11项登录 / 路由 / 鉴权检查和5项 JS / CSS hash检查。`live-smoke.json` 为 ok=true、同版本23项检查，覆盖1366px / 390px已登录配置状态与目录、私有视频hash、ZIP、浏览器播放器尺寸及时间推进、可用卡片标题、无横向溢出 / 页面异常、原工作台入口和匿名拒绝。生产联调submittedJobs=0，actualGeneratedTestCount=1。会话沿用已审核的300秒服务器签发JWT，仅内存cookie，不修改用户密码、不落token。

独立只读核对实际发布文件与回执，不仅比较JSON中的自述字段：

- 实际 `app/.git-commit`、deploy/live/frozen版本全部为 `jimeng-video-cf157d80dc64`。
- 实际 `app/.next/BUILD_ID` 等于 frozen 的 `6ywRQczKhOLZGUc5wJirl`。
- 实际 `app/build/asset-worker.cjs` SHA-256 等于 frozen worker 的 `d9d8ee8311bc9482124cf758bcc21bf7cb9993e6a4eb699e80974b0019d69cf6`。
- 发布源码归档重新计算SHA-256为 `4100e27fc0361c08715e55073d7f518800b57eb3f2228a3a896dd52b74ea70f1`，与frozen / deploy一致。
- 两个origin回执中共10项静态hash逐项与实际 `.next` 文件重新计算比较，全部相同。
- 直接只读当前 systemd MainPID 及对应 `/proc/.../environ` 的有限字段：Web与资产worker PID均等于deploy.after，HOME=/root，JIMENG_CLI_OWNER_USER_ID等于 production-config 中目标用户。未打印或保存其他环境凭据。

`workerReadiness.kind=readiness-probe-not-persisted-heartbeat`，probe ok=true、enabled=true、queued=0、noSubmissions=true、有检查时间，pidStable=true / restarts=0。它是只读就绪探针，不是持久后台心跳。两个邻居worker在deploy before/after PID一致。

第一次发布在备份目录校验阶段因Python缓冲文件描述符偏移导致 `pg_restore --list` 读取位置错误，原日志与 `rollback-first.json` 保留；回退ok=true、recoveryErrors=[]，当时next/env/worker均未切换、13张表均未应用、未恢复整库或删除表，旧服务已恢复。随后 `validated-database-backup.json` 记录重新从fresh未缓冲stdin验证原备份目录成功。第二次发布复用该已验证备份，通过流式hash核对后硬链接，不重新写出1.189GB备份。

独立stat确认两次备份数据库文件设备号及inode相同，大小均为1,189,414,450字节；新deploy与validated回执均记录hash `df20d7b9a73f1f6213a7866285c8444072104cb7c0a15e2f21b32e52ac3b2dd4`、restoreListValidated=true。此处独立验证硬链接和长度，hash全文件读取依据主任务流式校验回执，未再次为比较复制或恢复数据库。

最终回退目录：`/backup/jimeng-video-20261210T020819Z`。数据库为13张新增画板表；发布回退保留表及历史，不DROP。`production-config.json` 创建目标owner私有视频provider / OAuth配置、keptExistingDefaults=true；live已验证该配置testStatus=SUCCESS且无API Key暴露。`production-sample.json` 是获批官方CLI结果导入，原hash一致，siteCreditsCharged=0 / newProviderSubmissions=0。

样片页面：<https://comic.cloudsentryai.com/editor/cmxgx654c00003p32poyzrbzd?workspace=board>。已独立查看最终390px截图：卡片名称输入恢复整行宽度，原深色琥珀主题保留、内容未横向溢出。该截图中的播放器显示黑底，不能据此声称已目视确认浏览器内动态画面；浏览器时间推进 / 尺寸有脚本证据，实际编码画面另由前述独立8帧采样核验支撑。无音轨，未声称听审或完整动态主观观看。

最终审核通过本次限定范围：官方即梦图片参考视频在目标owner的视频画板入口可用，原逐镜 / 按段及固定首尾帧入口继续受阻。未新增付费测试、未变更默认模型、不把样片导入说成网站新下单测试。会员明确拒绝路径尚未实测，错误文案与人工核对恢复局限保留。本独立审核只读生产状态与文件，未执行生产写入。

### 最终播放器截图补核

主任务重新运行同版本live-smoke，仍为23项通过、submittedJobs=0，两种视口已将播放检查强化为“actual live MP4 decodes nonblack frame at 1.5s”：滚动播放器至可见、播放后seek至1.5秒并等待seeked，canvas取样平均亮度>10。已独立 `view_image` 查看更新的390px实际截图，播放器内清楚显示灰色背景、浅木桌面及圆形红球，左上AI生成标识仍可见，控制条显示约1秒位置。先前截图黑底的证据缺口已经补齐；结合实际媒体8帧采样、完整解码和浏览器帧核验，可确认本次简单物体视频在手机页面实际可见播放。该补核未新生成或改账号密码，仍不声称音频听审或完整动态主观审片。
