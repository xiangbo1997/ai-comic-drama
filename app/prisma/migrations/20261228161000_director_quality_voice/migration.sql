BEGIN;
-- 同时防护新旧 worker。保留候选、订单输入摘要和采用门槛，仅更改旧订单的排队策略。
-- 已切到新逻辑的订单有明确 queueVersion，重复执行迁移也不会关掉它们。
LOCK TABLE "VideoBoardGeneration" IN SHARE ROW EXCLUSIVE MODE;
UPDATE "VideoBoardGeneration"
 SET snapshot=jsonb_set(snapshot, '{qualityPolicy}', '"manual-v1"'::jsonb)
 WHERE snapshot->>'qualityPolicy'='v1' AND NOT snapshot ? 'queueVersion';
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
-- 配音任务与逐行回执独立持久化，未知提交不能自动重投。
CREATE TABLE IF NOT EXISTS "VideoBoardVoiceJob" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id),
  "operationId" text NOT NULL, "requestHash" text NOT NULL,
  "sourceResultId" text NOT NULL REFERENCES "VideoBoardCandidate"(id),
  input jsonb NOT NULL, status text NOT NULL DEFAULT 'QUEUED',
  "leaseToken" text, "leaseUntil" timestamptz,
  cost integer NOT NULL, refunded boolean NOT NULL DEFAULT false,
  error text, "resultId" text REFERENCES "VideoBoardCandidate"(id),
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("userId","projectId","operationId")
);
CREATE TABLE IF NOT EXISTS "VideoBoardVoiceLine" (
  "jobId" text NOT NULL REFERENCES "VideoBoardVoiceJob"(id), ordinal integer NOT NULL,
  status text NOT NULL DEFAULT 'QUEUED', "contentHash" text, duration integer, audio bytea,
  PRIMARY KEY ("jobId",ordinal)
);
CREATE INDEX IF NOT EXISTS "VideoBoardVoiceJob_queue" ON "VideoBoardVoiceJob" (status,"createdAt");
COMMIT;
