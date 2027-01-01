-- CreateTable
CREATE TABLE "JimengCanvasLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "jimengProjectId" TEXT,
    "url" TEXT,
    "status" TEXT NOT NULL,
    "message" TEXT,
    "steps" JSONB NOT NULL,
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JimengCanvasLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JimengCanvasLink_userId_sourceKey_idx" ON "JimengCanvasLink"("userId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "JimengCanvasLink_userId_projectId_key" ON "JimengCanvasLink"("userId", "projectId");

