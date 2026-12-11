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
