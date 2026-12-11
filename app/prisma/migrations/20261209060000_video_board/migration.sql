-- 独立画板记录：回退应用时保留表与历史，不删除用户稿件。
CREATE TABLE IF NOT EXISTS "VideoBoard" (
  "id" TEXT PRIMARY KEY,
  "projectId" TEXT NOT NULL UNIQUE REFERENCES "Project"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "document" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "VideoBoardRevision" (
  "boardId" TEXT NOT NULL REFERENCES "VideoBoard"("id") ON DELETE CASCADE,
  "version" INTEGER NOT NULL,
  "document" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("boardId", "version")
);
CREATE TABLE IF NOT EXISTS "VideoCard" (
  "id" TEXT NOT NULL,
  "boardId" TEXT NOT NULL REFERENCES "VideoBoard"("id") ON DELETE CASCADE,
  "currentVersion" INTEGER NOT NULL,
  "archived" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("boardId", "id")
);
CREATE TABLE IF NOT EXISTS "VideoCardRevision" (
  "boardId" TEXT NOT NULL,
  "cardId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "document" JSONB NOT NULL,
  "inputHash" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("boardId", "cardId", "version"),
  FOREIGN KEY ("boardId", "cardId") REFERENCES "VideoCard"("boardId", "id") ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "VideoCardInputRevision" (
  "boardId" TEXT NOT NULL,
  "cardId" TEXT NOT NULL,
  "cardVersion" INTEGER NOT NULL,
  "snapshot" JSONB NOT NULL,
  "issues" JSONB NOT NULL,
  "inputHash" TEXT NOT NULL,
  PRIMARY KEY ("boardId", "cardId", "cardVersion"),
  FOREIGN KEY ("boardId", "cardId", "cardVersion") REFERENCES "VideoCardRevision"("boardId", "cardId", "version") ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "VideoBoardOperation" (
  "boardId" TEXT NOT NULL REFERENCES "VideoBoard"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "action" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "receipt" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId", "boardId", "action", "operationId")
);
CREATE INDEX IF NOT EXISTS "VideoBoard_user_updated" ON "VideoBoard" ("userId", "updatedAt");
