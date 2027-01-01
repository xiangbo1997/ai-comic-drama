-- CreateTable
CREATE TABLE "ModelCall" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "purpose" TEXT NOT NULL,
    "unit" TEXT,
    "taskKind" TEXT,
    "taskId" TEXT,
    "workspaceId" TEXT,
    "runId" TEXT,
    "projectId" TEXT,
    "configId" TEXT,
    "protocol" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "maxTokens" INTEGER,
    "timeoutMs" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "finishReason" TEXT,
    "inputChars" INTEGER NOT NULL,
    "outputChars" INTEGER,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "reasoningTokens" INTEGER,
    "requestId" TEXT,
    "errorCode" TEXT,
    "httpStatus" INTEGER,
    "errorDetail" TEXT,
    "rejected" TEXT,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModelCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ModelCall_workspaceId_createdAt_idx" ON "ModelCall"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "ModelCall_userId_createdAt_idx" ON "ModelCall"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ModelCall_taskId_idx" ON "ModelCall"("taskId");

-- CreateIndex
CREATE INDEX "ModelCall_createdAt_idx" ON "ModelCall"("createdAt");

