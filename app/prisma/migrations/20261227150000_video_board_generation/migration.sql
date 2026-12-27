-- 新增画板持久任务，不修改或删除现有生产表。
CREATE TABLE IF NOT EXISTS "VideoBoardGeneration" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id), "operationId" text NOT NULL,
  "requestHash" text NOT NULL, "cardId" text NOT NULL, "cardVersion" integer NOT NULL,
  snapshot jsonb NOT NULL, status text NOT NULL DEFAULT 'QUEUED',
  error text, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("userId", "projectId", "operationId", "cardId")
);
CREATE TABLE IF NOT EXISTS "VideoBoardCandidate" (
  id text PRIMARY KEY, "groupId" text NOT NULL REFERENCES "VideoBoardGeneration"(id),
  ordinal integer NOT NULL, status text NOT NULL DEFAULT 'QUEUED',
  "upstreamTaskId" text, "leaseUntil" timestamptz, "leaseToken" text,
  "outputKey" text, "contentHash" text, "mimeType" text, duration integer,
  cost integer NOT NULL, "charged" boolean NOT NULL DEFAULT false, error text,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("groupId", ordinal)
);
CREATE INDEX IF NOT EXISTS "VideoBoardCandidate_queue" ON "VideoBoardCandidate" (status,"createdAt");
CREATE TABLE IF NOT EXISTS "VideoBoardUpload" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id), name text NOT NULL,
  "objectKey" text NOT NULL, "contentHash" text NOT NULL, "mimeType" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "VideoBoardAdoption" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id), "operationId" text NOT NULL,
  "requestHash" text NOT NULL, receipt jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(), UNIQUE ("userId","projectId","operationId")
);
CREATE TABLE IF NOT EXISTS "VideoBoardArtifact" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id), "objectKey" text NOT NULL,
  "contentHash" text NOT NULL, "mimeType" text NOT NULL, "inputSnapshot" jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE "VideoBoardCandidate" ADD COLUMN IF NOT EXISTS "attemptNumber" integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS "VideoBoardAttempt" (
  "candidateId" text NOT NULL REFERENCES "VideoBoardCandidate"(id), "attemptNumber" integer NOT NULL,
  snapshot jsonb NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(), PRIMARY KEY ("candidateId","attemptNumber")
);
CREATE TABLE IF NOT EXISTS "VideoBoardRetry" (
  "candidateId" text NOT NULL REFERENCES "VideoBoardCandidate"(id), "operationId" text NOT NULL,
  "attemptNumber" integer NOT NULL, PRIMARY KEY ("candidateId","operationId")
);
CREATE TABLE IF NOT EXISTS "VideoBoardOptimization" (
  "userId" text NOT NULL REFERENCES "User"(id), "projectId" text NOT NULL REFERENCES "Project"(id),
  "operationId" text NOT NULL, "requestHash" text NOT NULL, status text NOT NULL,
  prompt text, error text, "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId","projectId","operationId")
);
