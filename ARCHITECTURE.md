# 架构总览与模块导航

AI 漫剧工作台用 Next.js 16 和 React 19 构建，把故事文本做成可以核对的漫剧成片。完整的模块开发文档在 [docs/modules](./docs/modules/README.md)，本文件只提供导航。

## 从哪里看起

| 想了解 | 文档 |
|--------|------|
| 分层、后台进程、请求流程 | [整体架构](./docs/modules/01-architecture.md) |
| 数据表和改表方法 | [数据模型](./docs/modules/02-data-model.md) |
| 某个功能怎么工作、接口有哪些 | [模块目录](./docs/modules/README.md) |
| 创作智能体、剧本写作 | [创作 Agent 完整开发说明](<./docs/创作Agent-完整开发说明 (3).md>) |
| 发布、环境变量、备份 | [部署与运维](./docs/modules/13-deploy-ops.md) |
| 线上现在是哪个版本 | [发布清单](./status/current-release.json) |
| 还没做的功能 | [未完成功能清单](./docs/modules/15-backlog.md) |

## 代码目录

| 路径 | 职责 | 编码约定 |
|------|------|----------|
| `app/src/app/` | 页面和接口 | [app](./app/src/app/CLAUDE.md)、[api](./app/src/app/api/CLAUDE.md)、[editor](<./app/src/app/(dashboard)/editor/[id]/CLAUDE.md>) |
| `app/src/services/` | 业务逻辑 | [services](./app/src/services/CLAUDE.md) |
| `app/src/services/ai/` | 模型服务的统一入口 | [ai](./app/src/services/ai/CLAUDE.md) |
| `app/src/services/agents/` | 七步流程和写作 Agent | [agents](./app/src/services/agents/CLAUDE.md) |
| `app/src/services/generation/` | 图片生成编排 | [generation](./app/src/services/generation/CLAUDE.md) |
| `app/src/lib/` | 基础设施和纯函数 | [lib](./app/src/lib/CLAUDE.md) |
| `app/src/components/` | 界面组件 | [components](./app/src/components/CLAUDE.md) |
| `app/prisma/` | 数据模型、补充 SQL 和种子数据 | [prisma](./app/prisma/CLAUDE.md) |
| `app/scripts/`、`app/deploy/` | 后台服务入口、发布和备份 | [deploy](./app/deploy/README.md) |
| `openspec/` | 单项改动的规格和任务 | |
