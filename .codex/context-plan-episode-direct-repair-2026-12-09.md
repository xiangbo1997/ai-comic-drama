# 全剧规划与分集直接修复

共用 WritingArtifactEditor 与 WritingReviewPanel。后台由 screenplay/store 和 worker 保存当前版及自动安排本版审核。规划修复沿用分集同步和动态依赖，旧稿保留在历史。改动前定向单测 147 项、隔离 PostgreSQL 73 项、桌面和手机核心 Playwright 4 项通过。
