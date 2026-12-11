# 视频画板存储实施结果（2026-12-09）

## 文件及接口

- `app/src/lib/video-board.ts`：严格输入 schema、最多100卡、引用唯一性、前驱无环、整稿保真。引用schema复用 references agent 的 `VideoBoardReferenceZ`，支持purpose；卡片包含服务端version、sourceSnapshots、起画图与候选数。
- `app/src/services/video-board-store.ts`：`readVideoBoardWorkspace(userId,projectId,db?)`、`saveVideoBoardWorkspace(userId,projectId,request)`、`requireVideoBoardProject`、`readVideoBoardRow`、`lockVideoBoard`、`validateVideoBoardReferences(userId,projectId,document,db?,strict=false)`、`videoBoardCardInputHash`。
- `app/src/app/api/projects/[id]/video-board/route.ts`：GET返回 `{board}`，POST保存/恢复返回 `{board}`。复用 writingApi 的鉴权、Origin防护、限流、no-store、受限body读取。
- `app/prisma/migrations/20261209060000_video_board/migration.sql`：仅新增6张表及索引，未改schema.prisma或生成client。
- tests/lib/video-board.test.ts、tests/services/video-board-store.test.ts、tests/integration/video-board-store.postgres.ts。

board.id采用projectId，首次GET空板version0不写数据库。保存首次建板，后续boardVersion CAS。operation(userId,boardId,action,operationId)持久幂等，同内容返回原回执、异内容409，包括完成后的旧请求重放。历史不可变，恢复历史另存新板版本，卡片只对变化稿件递增自己的version，归档卡片保留历史。hash使用现有stable assetHash，JSONB属性顺序不影响独立卡片版本。

project-scenes→video-board→source Scene排序→asset排序锁。来源Snapshot由服务端读取并固定专属Scene字段、binding版本/hash/epoch/items；普通正文编辑不覆盖已采用来源快照，无来源新卡无需伪Scene。引用出现位置按正文重解析并写入VideoCardInputRevision。

图片保存逐项核对当前拥有权、asset/revision/variant/media/hash和用途审核。缺少具体图片、未审核或未知@可保留草稿，strict=true用于生成准入时阻断。伪造或他人图片直接拒绝。声音检查拥有权及具体voiceId/provider；上传媒体支持独立 `VideoBoardUpload`：mediaId=`upload:`前缀，保存/生成准入按userId/projectId/hash校验，拒绝伪装为asset/revision/variant；不从media服务导入以避免循环依赖。

## 验证

- 4个schema单测、5个服务边界单测通过；单测9/9，加隔离PG组合用例2/2，共11/11。
- 独立PostgreSQL 2个组合用例通过：CAS并发、原子保存/历史、操作重放、独立卡版本、来源快照、恢复历史、归档、项目及媒体权限、hash伪造、审核受阻。
- 修复一次PostgreSQL用例发现的JSON属性顺序导致无关cardVersion递增，改用stable assetHash后通过。
- 定向eslint与prettier、git diff --check通过。独立TypeScript初次未包含项目NextAuth扩展声明，补入后通过；主agent仍需全链路构建与浏览器集成验收。

隔离PG容器 `comic-video-board-store-preview` 127.0.0.1:55441，已初始化当前完整schema和本次新增SQL；env文件 `.codex/artifacts/video-board-store-20261209/test.env`（只在机器使用，不输出凭据）。测试日志同目录 `postgres-test.log`。未修改生产数据库或上线。

不在本agent范围：生成组/attempt/worker、结果媒体、上传与剪辑采用、UI；由主agent与其他分工集成。

- 已按共享补充任务 video-board-store-next.md 接入上传前缀分支；上传所有权、hash不符、有效上传三类测试通过。
- 联合单元与真实隔离PostgreSQL覆盖率：语句92.5%、分支84%、函数91.17%、行94.68%，通过80%门槛。日志 `.codex/artifacts/video-board-store-20261209/combined-coverage.log`。独立TypeScript、eslint、prettier通过。
- 早期仅跑单元的覆盖率不包含数据库保存分支，低于40%曾失败；补真实PG联合覆盖后达到上述门槛，没有调低阈值。
