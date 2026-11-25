# 每日任务与个人号扫码接入上线记录

2026-11-25，用户明确授权上线。应用版本 **ba80230** 已从2048587切换至 https://comic.cloudsentryai.com 。

入口：[每日任务](https://comic.cloudsentryai.com/short-videos/automations)、[发布账号与本人扫码](https://comic.cloudsentryai.com/short-videos/accounts)。个人号浏览器通道标记EXPERIMENTAL，不代表官方发布API或真实账号投稿已验收。

## 已开放的操作

在发布账号中勾选本人扫码与加密保存登录状态的同意项，点击“生成绑定二维码”，用自己的抖音App扫码并在手机确认。账号连接后，选择已完成的成片，明确同意上传保存草稿，再执行草稿验证。无需发送密码、验证码、Cookie或Token。

每日任务页面可配置时间、时区、数量、模型、预算、抖音账号及策略。每日任务运行入口和扫码接入开关已启用，**原付费模型提交开关保持false，浏览器公开发布开关也保持false**。不会因上线自动收费生成或公开投稿；实际自动生成、账号自动发布与受控真实投稿需在用户授权和账号验收后启用。详情见[每日自动运营](daily-automation.md)及[浏览器接入](browser-publishing.md)。

## 版本、迁移与运行配置

- 精确候选 `/tmp/comic-browser-build-z8r_52td`，1096个源码/输入SHA与提交前后逐项核对，未复制生产环境。Web完整类型及71页构建、worker构建通过；BUILD_ID `x2FqHZ6N87eDKF7zkUHQ-`，worker SHA256 `1bb5d80e1ff030bacf01fc6009614f457f1a4eac06c328382e32b268d116ca6c`。
- 正常Git提交前执行格式/lint钩子。系统pnpm指定版本入口缺失，通过临时PATH指向已缓存的pnpm10.28.1完成钩子，没有跳过检查或改全局配置。运行依赖只增加playwright-core1.61.1，锁文件仅新增3行直接依赖引用。
- 切换前和停服务后再次确认各类在途任务为0。应用两份增量迁移 `20261124000000_add_short_video_automations`、`20261124010000_add_short_video_browser`，增加5张独立表及可空关联，不重写或删除旧数据。9份迁移的收据与SQL校验和匹配。
- 数据库自定义格式备份已恢复至本机独立测试容器中的临时库并核对数量，随后删除恢复库与临时dump、停止隔离容器。没有在生产运行测试、db push或reset。
- 新配置：`SHORT_VIDEO_AUTOMATION_ENABLED=true`、`SHORT_VIDEO_BROWSER_ENABLED=true`，公开发布false；Chromium固定在 `/opt/ai-comic-browser/chromium-1228/chrome-headless-shell-linux64/chrome-headless-shell`，Web/worker共享私有二维码目录 `/var/lib/ai-comic-browser-frames`（700/600）。其余既有环境键值逐项保持一致。
- 主机拒绝非特权用户命名空间，故本次由部署操作者明确选择浏览器关闭Chromium内部沙箱，沿用现有root worker，并增加ProtectHome、PrivateDevices、内核/控制组保护及空CapabilityBoundingSet。原PrivateTmp、NoNewPrivileges、ProtectSystem继续保留。相同隔离属性的临时systemd服务已成功启动Chromium并打开about:blank，未访问账号。浏览器版本149.0.7827.55；后续可迁移至支持沙箱的独立运行环境。
- 保留旧静态chunk和21首音乐；切换耗时74.03秒。Web与worker均active/running，NRestarts=0，启动日志无错误匹配。没有触发自动回退。

## 验收

开发回执：2671项全量单元、138项隔离PG、10项组件浏览器通过；新增浏览器逻辑21项定向，行覆盖92.71%、分支80.72%、函数85.39%，不是全库覆盖。

线上349项内外网健康/权限/API/新旧JS/素材/配置/worker心跳检查通过。公网375px及1280px检查扫码同意前按钮禁用、同意后可启动、每日任务控件与能力说明、无横向溢出、无页面JS错误。所有非GET/HEAD请求被阻止，仅本地勾选表单，没有创建二维码会话、草稿、任务或发布；临时运维JWT只在内存使用，不创建用户或持久会话。

上线验收时业务数量不变：1用户、11项目、237分镜、275积分流水、7模型配置、19角色、5短视频作品、4短视频任务、0发布记录、0发布账号。新增每日任务/浏览器会话/浏览器任务均为0。真实抖音扫码、上传草稿、公开发布与回执仍待用户账号验收。

首次备份目录清单读取因pg_restore提前关闭stdin出现EPIPE，但dump与schema已生成；改为在独立容器读取备份文件并完整恢复验证通过。首次线上素材检查只查顶层目录，未覆盖音乐子目录；改用递归枚举后349项全部通过。两者均未改变生产业务数据。

## 备份与回退

私有备份目录 `/backup/short-video-browser-20261125T035815Z`（700）保存数据库dump/schema、恢复验证、旧.next、旧worker、版本标记、受限env备份、迁移日志、精确候选回执、只读验收与截图。

回退脚本 `tools/switch.py --rollback` 先停止Web/worker并核对进程，恢复旧构建/env/版本，移除本次新增的指定worker隔离drop-in，然后验证旧版本健康；需操作者先核对在途操作，并显式设置 `BROWSER_ROLLBACK_REVIEWED=true`。新增表、任务记录与外部回执保留，不执行down SQL或整库恢复。此脚本已做语法与路径检查，未为演示回退健康线上版本。

## 同日二维码修复

应用 **593881e** 修复抖音扫码组件异步出现和图片选择器不匹配：等待真实码图加载，排除只有logo的占位，显示加载中及明确超时错误。24项定向、2项页面回归和Web/worker完整构建通过。实际未登录官方页取码成功，随后线上已有绑定请求的鉴权二维码端点返回200、有效PNG与no-store，匿名请求401；未扫码登录、上传、收费或投稿。

刷新“发布账号”页面查看原绑定记录；码过期时点击“刷新扫码登录”，无需重复添加账号。二维码需本人用抖音App扫描并确认。

本次无迁移或环境调整；切换60.08秒，两服务运行、重启计数0，18项追加线上检查通过。旧静态资源保留，原业务数量不变。备份 `/backup/short-video-qr-fix-20261125T052808Z` 保留ba80230的Web/worker/版本与精确构建和验收回执；回退只恢复应用版本，不撤销数据库和账号记录。
