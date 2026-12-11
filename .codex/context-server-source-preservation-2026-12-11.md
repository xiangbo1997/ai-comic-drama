# 2026-12-11 服务器源码版本保全与闲置工作树清理

用户授权：将应保存的代码提交本地 Git，删除无用目录。未推送远程、未合并 Seedance 研究分支、未进行应用发布或生成操作。

- 已有 Git 工作区的候选源码/文档经过路径筛选、敏感模式检查后，在隔离工作树中提交；保留未跟踪运行数据与媒体。
- 本项目提交 1098f53c0aa9；集成记录 58adba993494，研究记录 9d56f65df354。两个 Seedance 分支及其独有提交仍在共享 Git 中，闲置工作树已正确移除。
- 项目 Prettier/ESLint 预提交检查通过；提交前后并发修改检测无冲突。此任务未重跑应用完整功能测试或构建，不把代码保全视为功能验收。
- Git bundle 完整历史核验通过。源码快照与私有状态恢复方式、提交清单和删除清单在 /root/software-commit-cleanup-20261211/。
- 16 个闲置目录、3 个失效站点入口和 chatupi 旧服务已移除，原有运行容器状态、启动时间和重启计数无变化。
- 发现前次缓存清理误删 pnpm 执行包，已恢复项目锁定 pnpm 10.28.1，钩子实际运行通过；缓存清理脚本改为只扫描内容缓存 files 目录，排除 package-manager links。

工作流：已调用 sequential-thinking；沿用现有 init 状态。AGENTS 引用的 codex-init/taskflow/governance skill 文件在本机搜索未找到，本任务使用显式上下文、检查清单、隔离提交和恢复核验记录；未改全局工具/权限配置。security-review 作为敏感信息筛选的补充。

恢复：从保留的 feat/seedance-pipeline-integration 或 research/seedance2-storyboard 分支新建工作树；本机 Git 故障可从 ai-comic-drama.bundle 恢复。私有运行数据位于权限 600 的独立归档，不在 Git 中。
