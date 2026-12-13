# 模块 01 故事需求改造

## 现状与取舍

剧本工作台原有需求表单、审核与修复任务、版本快照、引用分段和任务恢复机制。骨架生成曾读取工作区中的最新要求。需求草稿与可交给下游的正式版本需要独立标记，AI 建议也需要作者选择后再写入。

本次复用 `WritingArtifact`、`WritingRevision`、`WritingReview` 和 `WritingJob`。新增服务器管理的 `requirementsBaseline`，保存确认时的修订号、内容哈希、创作设置、确认时间和参考资料。按需求取消旧项目自动补发基准。

## 正常流程

1. 新建剧本并保存故事想法。初版在历史中保留。
2. 在故事需求中补充规格、核心矛盾、处境、受众、卖点、表达限制和参考资料。可以保留未决定的结局。
3. 运行 AI 分析与完善，对比并选用需要的建议。
4. 审核当前草稿。在审核结果中定位字段，选择需修复的问题并查看建议。采用修复后系统尝试自动复审。
5. 当前版本通过审核后，确认需求基准。随后进入骨架与人物生成故事骨架。
6. 对比或恢复历史也可产生新的需求草稿。确认新版后，受上游版本变更影响的下游审核需要复核，已有稿件与报告可在历史中查看。

故事需求阶段的分集节奏、制作可行性及连续性显示为不适用。明确需要修复的 P0/P1 缺陷和核心证据缺口会阻止确认。P2 优化项或外部核验项可以随有条件通过的报告保存。

## 变更

| 位置 | 文件 |
| --- | --- |
| 故事需求和骨架入口 | `WritingWorkspace.tsx`、`NewWritingWorkspace.tsx`、`WritingSettingsForm.tsx`、`WritingRequirementsPanel.tsx` |
| 资料、审核与历史 | `WritingReferences.tsx`、`WritingReviewPanel.tsx`、`WritingHistory.tsx` |
| 结构与业务规则 | `contracts.ts`、`types.ts`、`story-requirements.ts`、`requirements-suggestions.ts`、`reference-purpose.ts`、`quality-review.ts`、`settings.ts` |
| 写作数据与任务 | `services/screenplay/store.ts`、`history.ts`、`generation.ts`、`quality-review.ts`、`worker.ts` |
| 路由 | `app/api/screenplays/[...path]/route.ts` |
| 数据库 | `app/prisma/schema.prisma`、`20261213090000_writing_reference_purpose/migration.sql` |
| 回归 | 剧本 API、生成和审核单测，需求、写作、范围等 PostgreSQL 用例，剧本桌面和手机 Playwright 用例 |

### HTTP 与数据

| 方法与路径（相对作品） | 请求与结果 |
| --- | --- |
| `POST /jobs` | 新任务类型 `analyze_requirements`。绑定需求修订、模型和资料，保存 AI 候选。 |
| `POST /requirements-suggestions` | 提交 `expectedVersion`、`candidateRevisionId`、`suggestionIds`，采用选中内容。 |
| `POST /requirements-baseline` | 提交 `expectedVersion` 和 `revisionId`，确认已审核的当前草稿。 |
| `POST /restore` | 增加恢复故事需求修订，可恢复该版参考资料。 |
| `POST /references` | 增加逐份资料的 `purpose` 和 `notes`。替换资料保留之前的记录。 |

迁移只在参考资料表添加 `purpose` 和 `notes` 两列。其他版本、审核、作业数据复用现有表。

## 验收范围

20 集家庭伦理样例验证了需求版本、参考资料替换、下游输入固定和新版确认后的影响。AI 返回使用固定样例。资料导入支持粘贴、TXT、MD、DOCX，并保存解析出的正文。PDF、原始二进制文件保存及后台解析仍待实现。

定向单测 182 项、隔离 PostgreSQL 82 项通过。桌面、手机及其他剧本交互共 52 个浏览器用例均已通过整套执行或定向复跑。隔离生产 Web 构建、写作 worker 打包、应用源码 TypeScript 和定向 ESLint 通过。

2026-12-13 04:20 UTC 已上线 `screenplay-requirements-028cbff3e7e3`。正式环境已应用资料用途和备注迁移，公网与本机健康检查、页面鉴权和前端资源校验通过。发布回执及回退备份保存在 `/backup/screenplay-requirements-028cbff3e7e3-20261213T042022Z`。
