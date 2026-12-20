-- 只增加审片履历。旧画板与时间线无需改写，原版应用可照常读取。
CREATE TABLE IF NOT EXISTS "VideoQualityReview" (
 id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 "projectId" text NOT NULL REFERENCES "Project"(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('candidate','import')),
 "targetId" text NOT NULL, "contentHash" text NOT NULL, "inputHash" text NOT NULL,
 "operationId" text NOT NULL, status text NOT NULL CHECK(status IN ('queued','running','completed','failed')),
 "leaseToken" text, "leaseUntil" timestamptz, attempts int NOT NULL DEFAULT 0,
 report jsonb, decision jsonb, error text, "createdAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE ("projectId","userId","operationId")
);
CREATE INDEX IF NOT EXISTS "VideoQualityReview_queue" ON "VideoQualityReview"(status,"createdAt") WHERE status IN ('queued','running');
CREATE INDEX IF NOT EXISTS "VideoQualityReview_target" ON "VideoQualityReview"("projectId",kind,"targetId","createdAt" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "VideoQualityReview_single" ON "VideoQualityReview"("projectId",kind,"targetId") WHERE status IN ('queued','running');
