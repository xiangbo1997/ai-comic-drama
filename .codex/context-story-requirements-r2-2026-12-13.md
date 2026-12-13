需求版本由 WritingArtifact 和 WritingRevision 保存，项目设置及确认基线位于 WritingWorkspace.settings JSON。写作任务的模型与 Skill 快照沿用 WritingJob.snapshot，AI 建议使用候选修订。已有工作区包含未提交改动，继续在现有实现上修改。

正式发布基线已核对为 screenplay-requirements-028cbff3e7e3。上次发布的保留源码提供隔离构建，使用本轮 16 个应用源码文件，沿用现有数据库结构。同步切换 Web 和剧本 worker，失败恢复上一版制品。
