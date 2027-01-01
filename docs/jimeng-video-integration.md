# 即梦官方 CLI 视频接入

把整集剧本、资产和分镜导入即梦画布的方案见 [jimeng-canvas-import-design.md](jimeng-canvas-import-design.md)。

2026-12-10。已发布版本 `jimeng-video-cf157d80dc64`。使用官方 `jimeng-novel 1.0.15` 的 `generate-video --no-canvas`，只调用视频模型。官方安装入口：[novel-cli](https://jimeng.jianying.com/novel-cli)，接口来源见[调研记录](research/jimeng-cli-research-2026-12-09.md)。

## 使用入口

打开作品的视频制作页，点击“即梦视频画板”，视频模型选择 **Seedance 2.0 Fast / 即梦官方视频**。在画板使用“按参考素材构图”，上传或关联已核对的图片后生成。可保存正文和参考关系，刷新恢复后台等待；未知结果只续查原任务。

[打开本次实测视频与画板](https://comic.cloudsentryai.com/editor/cmxgx654c00003p32poyzrbzd?workspace=board)。该作品导入的是本次真实CLI测试结果，导入与后续验证没有再次生成，也未扣站内积分。

站内唯一超级管理员的即梦配置已启用并通过真实授权/模型目录检查，原有默认模型保留。服务器OAuth绑定此账号；其他网站用户不能借用其登录态。

## 实际验证

- 仅提交一次 Seedance 2.0 Fast：4秒、720p、16:9、无声，红球在木桌上向右移动。官方提交和查询回执均保存。
- 先前接口参考价24积分；最终该任务回执 `credits.deducted=1`，实际扣1积分。没有用账号余额差估算，也不能据此承诺后续均为1积分。
- 实际编码 H.264、1280×720、24fps、4.041667秒；整条视频流解码通过，没有音轨。实际8采样帧已独立核对球体/桌面稳定及AI水印完整；未将采样帧说成完整主观听审或真实观众效果验证。
- 项目适配器续查同一任务得到完全相同SHA-256的视频。正式构建后台执行器也恢复该原任务，完成解码、用户私有存储和数据库落盘，没有新生成或重复扣费。
- 正式构建1366px/390px共27项检查通过：真实OAuth目录探测、保存配置、私有视频读取、Range、ZIP哈希、未知任务恢复、输入宽度、真实视频播放和未登录拒绝访问。上线后再次执行已登录播放/下载与入口检查。
- 完整Next生产构建、完整TypeScript与asset-worker打包/self-check通过。单元测试、隔离PostgreSQL与独立工程审核记录见下方证据。
- Seedance 2.5 Flash的目录/参数已核实并提供选项，本次没有另行提交其收费测试。

## 已接入能力与边界

| 模型 | 整数时长 | 普通参考图 | 分辨率 |
| --- | --- | --- | --- |
| Seedance 2.0 Fast | 4–15秒 | 最多9张 | 480p / 720p |
| Seedance 2.5 Flash | 4–30秒 | 最多10张 | 480p / 720p |

来源为已登录后实际 `model describe`。当前固定个人空间 `team_id=0`，仅接图片参考，音频显式关闭，画面由模型按提示词和参考素材构图。视频/音频参考、团队空间、编辑、延长及样片转成片尚未接入网站。

无画布直出命令没有首尾帧参数，不能将普通 `--image` 当固定首帧；服务器会阻止固定首帧和尾帧续接。当前普通逐镜、按段入口未具备完整未知任务恢复，因此本轮只开放视频画板。原逐镜工作台仍为默认入口。

## 服务器配置与任务安全

Web与资产Worker均由root运行，同一用户安装并授权CLI。环境 `JIMENG_CLI_OWNER_USER_ID` 绑定站内授权账号；未指定时只允许显式平台归属账号，两者都没有则禁用。网页不能指定可执行文件、凭据目录或命令。

默认二进制为服务用户的 `~/.local/bin/jimeng-novel`，可由受信服务器环境 `JIMENG_CLI_BINARY` 指定。CLI凭据仍由官方本机OAuth存储管理；数据库认证明确为OAUTH，不填假API Key，也不复制Cookie或刷新凭据。必填密钥列只存加密空字符串，CLI读取不走API密钥解密链。

“检查即梦授权和模型”只读查询状态与目录，不生成或花生成积分；目录可见不等于全部模型已实际出片。`cd app && pnpm exec tsx scripts/check-jimeng.ts` 同样只做可用性检查，返回的 `generationVerified=false` 表示该次检查没有提交生成，不替代本次独立实测证据。

创建只执行一次，先持久化 `thread_id/run_id/team_id` 再续查；浏览器不能任意提交上游任务号。超时、响应未知、下载或持久化失败保留待核对；明确失败进入终态与退款流程，新的生成须由用户发起。

私有参考图沿既有权限链读取，临时文件0600；公网参考通过DNS/重定向守卫，有界读取20MiB，并保留PNG/JPEG/WebP后缀。下载限制128MiB并校验MP4头，画板落库前再完整解码和测时长。结果保存在用户私有目录，鉴权后播放或下载。

## 发布与回退证据

- 最终源码归档：`.codex/artifacts/jimeng-release-20261210/release-source.tar.gz`，SHA256 `4100e27fc0361c08715e55073d7f518800b57eb3f2228a3a896dd52b74ea70f1`。
- 最终部署回执：同目录 `deploy-result.json`；32项本机/公网健康、静态资源及鉴权检查通过。Web和asset-worker的运行进程owner绑定通过，worker只读readiness通过，另两类worker PID保留。
- 只叠加48项必要文件，稳定画板入口未带入未完成的voice/optimize。13张增量表已事务安装，不DROP回滚。
- 完整数据库、环境、旧Web与旧Worker备份：`/backup/jimeng-video-20261210T020819Z`。
- 首次发布因备份校验BufferedReader FD位置错误而自动恢复旧版，未更换构建或应用SQL。原1.189GB备份经fresh unbuffered FD确认可读后硬链接复用，修复脚本并将备份验证前移至停Web前，第二次发布成功。失败与回退记录保留。
- 独立审核：`.codex/tasks/jimeng-release-review-20261210.md`。协同基线：`.codex/tasks/video-board-jimeng-coordination.md`。

回退时持同一部署锁恢复备份的Web、Worker、版本标记和环境；保留新增表、任务回执与视频历史，不DROP或覆盖其他工作区变更。若关闭本次功能，停用新增即梦配置即可。
