-- 既有导演表可能由早期幂等 SQL 创建，确保交付插入不依赖隐含默认值。
ALTER TABLE "DirectorRun"
  ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
