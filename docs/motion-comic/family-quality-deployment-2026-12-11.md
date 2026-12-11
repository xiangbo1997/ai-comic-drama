# 家庭剧质量修复上线 — 2026-12-11

已上线版本 `family-quality-c62d8b8ba8db`，准确基线 `minimax2api-b6b07c2e753d`。6个生产源码文件：原片音轨保留、转场共用时间轴/明确禁音、可选项目范围runner、按MIME下载扩展名、MiniMax长请求响应头时限，以及Kling显式sound on/off（未带入私有图/续查等其他未发布改动）。

以已发布源码归档叠加构建，未整体同步脏工作区。正式生产构建与类型检查、203单测、26隔离PG、46隔离双端预览、36发布检查、29正式媒体检查、17正式UI检查通过；3项Kling未发布功能测试明确排除。真实既有预览MP4/封面鉴权字节哈希、Range、下载扩展名与桌面/手机静音播放推进均通过，不代表完整听审或整集质量。

Web、asset及screenplay bundles更新，PID稳定。独立short-video worker仍旧bundle/PID，本轮修复不覆盖其独立执行路径。Schema、生产env及模型配置不变；12表52项UNKNOWN及关联历史逐项摘要发布前后和浏览器复核后保持一致，没有新生成或收费提交。

第一次切换发现短命手工runner后主动阻断并成功恢复旧版（未替换构建）；自然退出后再次发布成功，未豁免门禁。旧版已有的取消视频流异常通过本机等价对照确认，正常文件读取/Range/health与PID保持正常；此问题保留待修，不称本次已修复。

回退目录：`/backup/family-quality-20261211T075847Z`。旧构建/版本/worker及精确新源码归档保留，无DB数据回退。源码SHA256 `1e724f5a4eca68d2fabc04e46dfd938ba7ce7e7a89e2dc9cc97c105b178bfa15`。完整证据：[final-verification.json](../../.codex/artifacts/family-deploy-20261211/final-verification.json)。

家庭剧完整约90秒制作仍缺C05/C07/C10；当前63.6秒预览仍为preview/draft，不因应用发布变成整集完成。
