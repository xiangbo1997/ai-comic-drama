# 当前项目完整工作流审计快照

日期为 2026-12-21。用户要求并行梳理当前项目并写出完整工作流。

## 并行审计

- 架构审计覆盖 `ARCHITECTURE.md`、`app/package.json`、`app/src`、Prisma、CI 和部署脚本。
- 产品链路审计覆盖剧本工作区、G0-G12、生产清单、时间分镜、本集工作台、资产绑定、主导演和视频质检。
- 验证运维审计覆盖 package scripts、Vitest、Playwright、隔离 PostgreSQL、CI、worker、systemd、备份和回滚。

## 当前事实

- 主应用是 Next.js 16.3.4、React 19.2.3、TypeScript、Prisma PostgreSQL。
- 手动工作区、主创作 Agent 和专业 Agent 共享项目服务与事实源。
- 剧本阶段为故事需求、骨架与人物、全剧规划、分集写作、审阅与下载。
- `writingProductionManifest()` 当前返回 schema v2，包含工作区版本、正文 revision、content hash、dependencies hash、需求版本、上游版本和审核状态。
- `openEpisodeWorkbench()` 按来源版本和稳定 operationId 幂等创建本集画板，记录脚本 revision、依赖哈希、匹配警告和片段到卡片映射，单集最多 100 个制作段。
- 当前主生成路径同步调用供应商并写入 `GenerationTask`，页面轮询任务状态。资产和剧本存在独立 worker。Redis 仍用于缓存、限流和事件广播，未配置时按代码降级。
- 生产部署使用 `app/deploy/deploy.sh`，服务器无 Git，生产 schema 变更使用 `SCHEMA_CHANGED=1` 执行 `prisma db push`，部署后必须检查 health、版本、systemd、worker 和鉴权边界。

## 冲突与边界

- 参考槽位在文档中有最多 9 张参考图和合计最多 10 个参考项两种口径，需统一能力表和请求编译结果。
- 手选工作台结果当前仍需经过视频剪辑才能进入原有导出流程。
- CI 未覆盖 PostgreSQL 集成、组件浏览器、worker 自检和覆盖率门槛。
- `docs/stage3-test-report.md` 属于历史测试报告，不能直接当作当前命令或完成证据。
- 当前工作树存在未提交文件，发布前必须固定基线，不能把未经审计的 dirty 改动带入生产。
- mock、隔离数据库、健康 200 和局部测试都不能单独证明真实付费生成或成片主观质量。

## 交付物

- `docs/ai-comic-drama-current-workflow-2026-12-21.md`
- 本文件及 `.codex/reasoning.md`、`.codex/plan.md`、`.codex/operations-log.md`、`.codex/verification.md` 的追加记录
