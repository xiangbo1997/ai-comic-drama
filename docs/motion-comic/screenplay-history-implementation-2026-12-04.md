# 剧本历史版本与恢复实现记录

日期：2026-12-04（UTC）。状态：开发中代码已完成本记录范围的后端验证，未部署、未执行生产迁移、未调用文字或媒体模型。前端操作和全模块集成验收由总控合并记录，不能从本报告推断生产入口已经启用。

## 1. 行为与接口

新增 [history service](/software/ai-comic-drama/app/src/services/screenplay/history.ts)，在原 [剧本 API](/software/ai-comic-drama/app/src/app/api/screenplays/[...path]/route.ts) 接入：

| 接口 | 输入 | 返回/行为 |
| --- | --- | --- |
| `GET /api/screenplays/:id/history` | `artifactId` 必填；`cursor` 可选；`limit` 默认 10、范围 1—20 | `{revisions,nextCursor}`，按修订号倒序稳定分页。 |
| `POST /api/screenplays/:id/restore` | `{artifactId,revisionId,expectedVersion}` | 返回最新 workspace snapshot；创建新人工修订，旧记录不改写。 |

历史条目：`id`、`version`（revision.number）、`text`、`content`、`contentHash`、`source`、`candidate`、`createdAt`、`isCurrent`，恢复产生的版本另有 `restoredFromRevisionId`。不返回完整 inputManifest、模型凭据或任何审核通过的可写入口。

所有调用复用原鉴权、feature flag、私有 no-store 响应；变更复用来源核对、限流和请求体上限。服务端再次验证所有权、工作区未删除、artifact 属于该工作区，分页 cursor 必须属于同一 artifact。查询条件使用 Prisma 参数化输入；非法页长/版本由 Zod 拒绝。

## 2. 恢复语义

恢复持有既有 workspace 事务锁并校验 `expectedVersion`。同版本并发恢复只允许一次提交，陈旧请求返回冲突，不重复新增稿件。

恢复将原文与旧结构数据保存为一个**新的人工 revision**，记录当前父版本和恢复来源。即使 A→B→A 的内容 hash 与旧 A 相同，新版本 ID 仍不同；不复制旧审核、不将旧 revision 指针直接复活。恢复后的对象加人工锁、取消定稿确认、结构投影标为 stale，需要重新解析和审核。

依赖新版本的其他稿件按当前依赖计算标过时、取消确认；恢复前集正文还会使更晚正文失效。旧原文与旧审核记录保留，历史审核不改写；当前显示按版本/依赖关系失效。工作区进入暂停、runEpoch 增加，旧排队任务取消；在途任务收到停止标记，晚结果只能保留为候选，不能覆盖恢复稿。

`candidate=true` 的未采用稿不允许从历史恢复，继续走已有“采用候选”校验。总控同步修复了采用成功时在同事务将 candidate 分类改为 false，仅改变“尚未采用”的状态标记；其正文、结构、hash、输入依据和创建时间不变。因此曾经正式采用的 AI 稿，后续也可以从历史恢复为新人工版本。

旧规划范围外的单元历史仍可读取，直接恢复返回冲突，避免产生界面不可见的当前稿。恢复全局规划时核对当前规格的单元数量、形态、顺序和 key；例如当前 20 集不能直接恢复旧 40 集规划，提示先调整规格。此核对只保证范围兼容，不等于旧规划文学质量通过；投影仍需要重新解析与审核。

## 3. 验证证据

按先测后实现推进：首次真实数据库测试因 history service 尚不存在失败；新增 API 回归在旧路由返回 404，确认测试可以捕获缺少入口。此后实现服务与路由。

- [真实 PostgreSQL 测试](/software/ai-comic-drama/app/tests/integration/screenplay-history.postgres.ts)：最终 **10/10 通过**。使用现有隔离 runner，只允许本机 `ai_comic_verify` 前缀数据库。
- [API 测试](/software/ai-comic-drama/app/tests/api/screenplay-routes.test.ts)：**8/8 通过**；新增历史分页、私有缓存、参数边界、恢复鉴权/跨站/版本校验。
- scoped ESLint 检查 history service、API 和两份测试通过。
- 独立服务覆盖率：statements/lines/functions **100%**，branches **86.79%（46/53）**。这是本 history service 的数据库测试覆盖率，不代表整个剧本模块覆盖率或内容质量。

最终 DB 命令：

```sh
node .codex/artifacts/screenplay-release-20261204/run-postgres.mjs \
  tests/integration/screenplay-history.postgres.ts \
  --coverage --coverage.include=src/services/screenplay/history.ts \
  --coverage.reporter=text --coverage.reporter=json-summary \
  --coverage.reportsDirectory=/software/ai-comic-drama/.codex/artifacts/screenplay-resume-20261204/history-coverage
```

覆盖率 JSON 见 [.codex 证据](/software/ai-comic-drama/.codex/artifacts/screenplay-resume-20261204/history-coverage/coverage-summary.json)。本次最终单文件 DB 验证用时约 7 秒。

测试覆盖：只读分页；跨用户/跨对象 cursor/删除隔离；A-B-A 新版本与旧审核不复活；并发 CAS；未采用候选/外来版本拒绝；旧任务取消和晚回候选；归档单元拒恢复；采用后历史恢复且不改写载荷；前集恢复使远处后续失效；旧全局规划与当前规格不兼容时拒绝。

中途一次验证遇到机器并行检查造成的负载，Prisma 默认 5 秒事务在查询前已过期。已按现有 worker 事务口径为恢复设置 20 秒超时、10 秒取连接等待；总控停止重复重检查，最终隔离单文件全部通过。另一次采用测试得到 candidate 仍为 true 的预期 RED，随后由总控修复分类并通过。API partial mock 最初误加载真实 Prisma，现改为 mock Prisma 以保留真实参数 schema 而不连接数据库。

## 4. 本次边界

本次没有增加数据库表、删除历史、修改旧稿载荷或触发生产任务；不承诺任意旧方案都可以恢复到不同体裁/集数。用户先调整规格时仍需按现有版本规则重新解析与审核。未采用候选和当前规划外单元的恢复限制是明确行为，不会偷偷绕过。

浏览器实际恢复/对比交互、全模块类型检查/构建和独立工程审查由总控统一执行与记录；本报告不把后端通过写成完整 40 集真实模型验收。
