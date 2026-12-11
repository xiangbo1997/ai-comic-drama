# 新版视频画板发布准备

2026-12-09，生产未切换、生产数据库未修改、未运行正式构建（等待主 agent 代码稳定）。

- 当前线上健康回读：storyboard-theme-restore-beee7f306f20。
- 从准确生产源码归档 .codex/artifacts/storyboard-theme-restore-release-20261209/release-source.tar.gz 安全解包，排除public绝对链接，明确链接原发布public目录及当前node_modules。
- 独立候选目录：/tmp/comic-video-board-release.tgfkk6ej。
- 临时候选版本：video-board-a8395d14c4d8。最终代码稳定后必须重拷贝overlay并重新计算版本/sha。
- overlay.files 当前25文件，均属本轮视频画板：新lib/services/components/API、editor page、video-edit schema、downstream/shot-video、asset worker源码及构建脚本、2份新增SQL。未叠加其他工作区修改。
- overlay.sha256 保存候选每个叠加文件哈希。stage.path、version、baseline、prep-state.json 均已落盘。
- 直接本地import依赖检查115处、54个目标，缺失0项；报告 dependency-check.json。
- 核对getUserVideoConfig/credits/video-capabilities/Muse/private-media/authoring/http等关键依赖与生产归档逐字一致，无需带入别的工作区版本。
- 隔离环境 preview.env 已复制到候选根，DATABASE_URL指向127.0.0.1:55441、ai_comic_verify前缀数据库。文件0600，不输出凭据。

## 待主 agent 稳定后

1. 代码仍在修订，请确认审核缺口全部处理再重新同步25个文件。若新增API或服务，更新overlay.files，不盲目glob所有工作区修改。
2. 按之前发布方式 pnpm exec next build --webpack，NODE_OPTIONS=--max-old-space-size=2400；保留完整TypeScript检查。归档Next配置有自定义webpack，默认构建器会报错。
3. 运行 node scripts/build-asset-worker.mjs 构建独立Worker；新增任务领取逻辑需要worker更新，不能仅换Web。
4. 在隔离55441应用 app/prisma/sql/video-board-generation.sql（存储迁移此前已应用）。服务准备与预览使用同一DB，不能用生产DB运行seed/测试。
5. 桌面与手机在生产构建上走通完整多卡、@、上传保存刷新、生成幂等与未知恢复、采用和下载；确认0项真实供应商下单或明确记录实际调用。
6. 冻结release-source.tar.gz并逐文件比较，只允许overlay和.git-commit不同。
7. 生产新增SQL在最后由主agent带备份执行。保持已授权范围，不DROP回滚。持 /backup/.ai-comic-deployment.lock 切换，Web与asset-worker各保留前一构建，其他worker不重启。

## 准备时已知质量门槛

工程初审 .codex/tasks/video-board-generation-review.md 列G1-G10；主agent正在修复，不能把当前候选当最终审核通过。声音仍需如实说明picture-only，不能把未实现后期配音视为全功能通过。

## 16:02 稳定快照构建开始

主agent已授权隔离构建，25个overlay文件已刷新，当前构建版本 video-board-44d5f0f37fe4。Web使用 --webpack、2400MB堆，完整检查未跳过。asset-worker bundle成功，297582字节，--self-check返回ok/noSubmissions。生产未切换。

构建期间检测到工作区 VideoBoardWorkspace.tsx 再次修改，已记录 workspace-after-freeze.json，当前stage保留构建开始时快照。最终发布须同步这处最新代码并重新构建，不能直接发布本次旧快照。
