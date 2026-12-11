# 生活物理科普定时任务

“每日任务”中的现有科普日更现在可以直接修改。选择生活物理种类、选题来源、动画 Skill、脚本模型、目标平台与交付方式，点击“保存修改”。设置供下一批使用，今天的稿件、来源和审核回执保留。原有系统定时任务仍在北京时间09:00开始；更改时间可新建自定义任务。

可选种类：生活物理综合、厨房与食物、衣物与材料、声音与耳机、光学与屏幕、电器与电磁、运动与平衡、出行与天气。另保留抽象搞笑短剧类型。新科普任务默认研究小红书，每批审核三个不同问题；质量不足不凑数。

## 工作流与证据

1. 读取选定平台的公开来源，研究具体问题、可见互动指标、发布时间和原创角度。只比较实际取得的样本，不把搜索排序说成全站最热；未看视频、未读评论、未知指标均须如实记录。定制科普任务未取得所选平台引用时停止，保留待核查。
2. 科学结论另外查证可读原文，逐条绑定主张和原文短引文。选题研究和科学证据分别保存。
3. 大模型原创写稿及独立审核。所选 Skill 及版本写入任务快照，只作表达指导；物理图解必须通过现有 renderer 能力检查。站内 Skill 动画样例不会直接套进每一条成片；尚不能表现的新机制进入待开发。
4. 通过稿件与图解审核后，用已有专用机制动画、云健普通话配音及真实词边界字幕制作。检查实际编码帧、字幕/声音技术边界和封面，独立画面复核通过后交付。静帧审核不代表完整听审、连续动画审查或真实观众验证。
5. 根据所选交付方式生成下载包或创建发布草稿。本人在发布中心核对当前成片后批准与排期。自动通道当前使用视频首帧作为平台封面，需在发布预览核对；下载包仍保留专用系列封面。

## 发布能力

- **下载发布包**：不需要绑定账号，包含成片、封面、文案、字幕、来源与生成凭证。
- **创建发布草稿**：必须选择目标平台自己的账号，稿件和当前成片绑定；草稿没有自动批准或发布。
- **审核后定时自动发布**：使用已有发布中心的摘要审核、排期、凭证去重与未知结果核对。须有已核验且已授权的发布通道。抖音浏览器通道是实验功能，另需逐账号启用；小红书、快手当前未提供自动投稿实现，界面及运行记录明确显示待接入，可改用发布包。创建草稿不等于已发布。

旧任务的 `publishMode: AUTO/REVIEW` 继续兼容为打包；只有新字段 `deliveryMode` 的明确选择才进入新发布流程，不恢复历史自动发布意图。

## 部署与恢复

通用配置保存在已有 `SvAutomation.config` 与每日快照中，无新增数据库迁移。原任务配置在 `/var/lib/ai-comic-science-daily/profile.json`；新增本人鉴权的 `GET/PATCH /api/short-videos/science-daily/settings`。保存会检查版本、运行状态、模型归属、Skill版本与平台账号，不接受运行目录或用户归属字段。状态接口继续不暴露私有路径和模型配置。

部署时同时构建 Web、`pnpm build:short-video-worker` 和 `node scripts/build-science-daily.mjs`。Web需要本人科普状态目录的读写权限与 systemctl 只读查询能力。worker需要现有 Python/Pillow/edge-tts、FFmpeg、`flock`、`timeout` 和可读的科普脚本。基础运行配置默认取已有 profile，可用 `SHORT_VIDEO_SCIENCE_PROFILE` 指向管理员维护的运行环境文件。

新自定义科普批次在 `<stateRoot>/automations/<taskId>/<date>` 保存冻结配置、Skill正文、启动回执、稿件、模型回执与素材。worker启动独立进程后轮询原状态；`flock` 防止同任务并行制作，45分钟进程上限。启动结果未知、进程异常、来源不足或质量拒绝时保留待核对，不因刷新或重启重放收费请求。暂停会在后续模型请求、复核和交付前阻止继续。确定拒绝且需要改片时继续使用现有人工恢复流程。

定向验证命令：

```bash
pnpm exec vitest run tests/lib/science-workflow.test.ts tests/services/science-settings.test.ts tests/services/science-automation.test.ts
COMIC_POSTGRES_TEST_URL=<独立本机ai_comic_verify库> pnpm test:postgres tests/integration/short-video-automation.postgres.ts
pnpm exec playwright test --config playwright.components.config.ts e2e/components/short-video-automation.spec.ts e2e/components/science-task.spec.ts
```
