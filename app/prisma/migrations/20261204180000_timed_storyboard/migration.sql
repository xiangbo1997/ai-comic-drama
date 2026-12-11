CREATE TABLE "TimedStoryboardRevision" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimedStoryboardRevision_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TimedStoryboardRevision_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TimedStoryboardRevision_userId_scope_version_key" ON "TimedStoryboardRevision"("userId", "scope", "version");
