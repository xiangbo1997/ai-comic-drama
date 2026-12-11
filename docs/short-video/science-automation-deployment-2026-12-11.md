# 生活物理定时任务上线 — 2026-12-11

已上线版本 `science-automation-70acf8f1b653`，基线 `family-quality-c62d8b8ba8db`。入口：[抽象短视频 · 每日任务](https://comic.cloudsentryai.com/short-videos/automations)。

从准确生产源码归档叠加37个科普相关文件（含专用制作脚本与四个新服务/工具模块），没有带入其他工作区改动。原任务1可选择八类生活物理、来源平台、动画 Skill 与目标平台。设置位于任务概览之后、历史之前，保存有持续等待提示、版本冲突保护、失败输入保留和重读恢复。完整链路与平台边界见[工作流说明](./science-automation.md)。

正式生产构建与TypeScript通过；67单测、20隔离PostgreSQL、3项组件位置回归、33项真实隔离预览、20项发布检查与25项正式站双端检查通过。实际查看桌面与手机截图。真实保存/等待/冲突/恢复在隔离数据库与私有BindPaths状态副本上验收；正式站本人鉴权检查仅读取，菜单改变未保存，刷新恢复原设置。

Web与short-video worker已切换且PID稳定、零重启；science-daily执行bundle已替换但没有启动科普oneshot。资产与剧本worker的PID及bundle保留。52项UNKNOWN逐行摘要、生产profile、env和schema保持；没有新生成或公开投稿。今天既有的缺图解待开发状态继续保留，不能因应用发布变成成片通过。小红书/快手自动投稿仍待真实接入；目前可生成草稿与发布包。

准确源码归档SHA256：`f11846c3c51921626405237626ecdc37bec0dd82a0a4d9a6da8ceb9b0cb90453`。证据：[final-verification.json](../../.codex/artifacts/science-deploy-20261211/final-verification.json)。失败修复记录：[failure-notes.md](../../.codex/artifacts/science-deploy-20261211/failure-notes.md)。

## 回滚

备份：`/backup/science-automation-20261211T082509Z`，包含旧`.next`、版本、两个执行bundle、原profile备份与新源码归档。持有`/backup/.ai-comic-deployment.lock`，确认无在途生成后停Web及short-video worker，将旧`.next`、`previous-version`、`previous-short-video-worker.cjs`和`previous-science-daily.mjs`恢复到原路径并启动服务，核对本机/公网健康版本。无需DB数据回退，不删除或改写未知模型回执。生产profile本轮未修改，无需替换。
