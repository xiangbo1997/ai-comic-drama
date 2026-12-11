# 骨架与人物直接修复

入口为 WritingWorkspace、WritingArtifactEditor、WritingReviewPanel。后台由 screenplay/store 和 worker 负责当前稿持久化与下一步入队。报告从 generation 投影到审核维度和原句。复用稿件版本、审核哈希、人工锁、历史和任务轮询。验收包括 screenplay 定向单测、隔离 PostgreSQL 和桌面与移动端组件浏览器。
