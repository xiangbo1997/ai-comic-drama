-- 仅新建导演队列，不修改既有画板与流水。与 Prisma 的枚举与 JSON 字段保持一致。
BEGIN;
DO $$ BEGIN
 CREATE TYPE "DirectorMode" AS ENUM ('DISCUSS','INSPECT','PLAN','MUTATE','PRODUCE','REVIEW','RECOVER','DELIVER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
 CREATE TYPE "DirectorStage" AS ENUM ('CONVERSATION','REQUIREMENTS','STORY','WRITING','STORYBOARD','ASSETS','PRODUCTION','REVIEW','DELIVERY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
 CREATE TYPE "DirectorRunStatus" AS ENUM ('PENDING','RUNNING','COMPLETED','FAILED','PAUSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
 CREATE TYPE "DirectorEventType" AS ENUM ('INITIATED','DECISION_MADE','TOOL_EXECUTED','ACTION_TAKEN','RESULT_RECEIVED','CHECKPOINT_SAVED','QUALITY_ISSUE','CORRECTION_MADE','REGENERATE','APPROVED','REJECTED','USER_NOTIFIED','USER_RESPONSE','MODE_CHANGED','STAGE_CHANGED','PAUSED_BY_SYSTEM','RESUMED','COMPLETED_SUCCESS','COMPLETED_FAIL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "DirectorRun" (
 id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 "projectId" text NOT NULL REFERENCES "Project"(id) ON DELETE CASCADE,
 title text NOT NULL, mode "DirectorMode" NOT NULL, stage "DirectorStage" NOT NULL,
 status "DirectorRunStatus" NOT NULL, budget jsonb NOT NULL, plan jsonb, checkpoint jsonb,
 context jsonb NOT NULL, results jsonb NOT NULL, errors jsonb, stats jsonb,
 "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "startedAt" timestamp(3),
 "completedAt" timestamp(3), "updatedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS "DirectorEvent" (
 id text PRIMARY KEY, "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 sequence integer NOT NULL, "timestamp" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 type "DirectorEventType" NOT NULL, title text NOT NULL, message text, context jsonb,
 "actionTaken" text, result jsonb, "nextSteps" jsonb, UNIQUE ("directorRunId",sequence)
);
CREATE INDEX IF NOT EXISTS "DirectorRun_queue" ON "DirectorRun"(status,"updatedAt");
CREATE INDEX IF NOT EXISTS "DirectorEvent_directorRunId_timestamp_idx" ON "DirectorEvent"("directorRunId","timestamp");
ALTER TABLE IF EXISTS "DirectorRun" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
COMMIT;
