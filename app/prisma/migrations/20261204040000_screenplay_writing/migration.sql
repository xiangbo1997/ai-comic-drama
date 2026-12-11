-- CreateTable
CREATE TABLE "WritingWorkspace" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "runMode" TEXT NOT NULL DEFAULT 'step',
    "runEpoch" INTEGER NOT NULL DEFAULT 0,
    "activeJobId" TEXT,
    "budgetLimit" INTEGER NOT NULL DEFAULT 300,
    "budgetUsed" INTEGER NOT NULL DEFAULT 0,
    "authorSnapshot" JSONB,
    "error" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingWorkspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingUnit" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "unitType" TEXT NOT NULL,
    "parentKey" TEXT,
    "summary" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingArtifact" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "unitKey" TEXT NOT NULL DEFAULT 'global',
    "version" INTEGER NOT NULL DEFAULT 0,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "stale" BOOLEAN NOT NULL DEFAULT false,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "projectionStatus" TEXT NOT NULL DEFAULT 'current',
    "currentRevisionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingRevision" (
    "id" TEXT NOT NULL,
    "artifactId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "text" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "dependenciesHash" TEXT NOT NULL,
    "inputManifest" JSONB NOT NULL,
    "source" TEXT NOT NULL,
    "jobId" TEXT,
    "candidate" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WritingRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingReview" (
    "id" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "dependenciesHash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "report" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WritingReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingJob" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "artifactKind" TEXT NOT NULL,
    "unitKey" TEXT NOT NULL DEFAULT 'global',
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "baseVersion" INTEGER NOT NULL,
    "targetRevisionId" TEXT,
    "dependenciesHash" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "runEpoch" INTEGER NOT NULL,
    "fence" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stopRequestedAt" TIMESTAMP(3),
    "error" TEXT,
    "resultRevisionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingAttempt" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "fence" INTEGER NOT NULL,
    "inputHash" TEXT NOT NULL,
    "configId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "submissionIntentAt" TIMESTAMP(3),
    "responseSavedAt" TIMESTAMP(3),
    "response" JSONB,
    "errorCode" TEXT,
    "budgetUnits" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingAuthor" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "profile" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingAuthor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingReference" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "blocks" JSONB NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WritingReference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingHandoff" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "unitKey" TEXT NOT NULL,
    "sourceRevisionId" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "operationKey" TEXT NOT NULL,
    "producerRunId" TEXT,
    "projectId" TEXT,
    "seriesId" TEXT,
    "characterMap" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingHandoff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingWorker" (
    "id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "heartbeatAt" TIMESTAMP(3) NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "WritingWorker_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WritingWorkspace_userId_updatedAt_idx" ON "WritingWorkspace"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingWorkspace_userId_operationId_key" ON "WritingWorkspace"("userId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "WritingUnit_workspaceId_key_key" ON "WritingUnit"("workspaceId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "WritingUnit_workspaceId_order_key" ON "WritingUnit"("workspaceId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "WritingArtifact_currentRevisionId_key" ON "WritingArtifact"("currentRevisionId");

-- CreateIndex
CREATE UNIQUE INDEX "WritingArtifact_workspaceId_kind_unitKey_key" ON "WritingArtifact"("workspaceId", "kind", "unitKey");

-- CreateIndex
CREATE INDEX "WritingRevision_artifactId_createdAt_idx" ON "WritingRevision"("artifactId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingRevision_artifactId_number_key" ON "WritingRevision"("artifactId", "number");

-- CreateIndex
CREATE INDEX "WritingReview_revisionId_createdAt_idx" ON "WritingReview"("revisionId", "createdAt");

-- CreateIndex
CREATE INDEX "WritingJob_status_availableAt_leaseUntil_idx" ON "WritingJob"("status", "availableAt", "leaseUntil");

-- CreateIndex
CREATE INDEX "WritingJob_workspaceId_createdAt_idx" ON "WritingJob"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingJob_userId_idempotencyKey_key" ON "WritingJob"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "WritingAttempt_status_createdAt_idx" ON "WritingAttempt"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingAttempt_jobId_number_key" ON "WritingAttempt"("jobId", "number");

-- CreateIndex
CREATE INDEX "WritingAuthor_userId_updatedAt_idx" ON "WritingAuthor"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "WritingReference_workspaceId_createdAt_idx" ON "WritingReference"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingHandoff_operationKey_key" ON "WritingHandoff"("operationKey");

-- CreateIndex
CREATE INDEX "WritingHandoff_workspaceId_unitKey_idx" ON "WritingHandoff"("workspaceId", "unitKey");

-- AddForeignKey
ALTER TABLE "WritingWorkspace" ADD CONSTRAINT "WritingWorkspace_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingUnit" ADD CONSTRAINT "WritingUnit_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingArtifact" ADD CONSTRAINT "WritingArtifact_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingArtifact" ADD CONSTRAINT "WritingArtifact_currentRevisionId_fkey" FOREIGN KEY ("currentRevisionId") REFERENCES "WritingRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingRevision" ADD CONSTRAINT "WritingRevision_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "WritingArtifact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingReview" ADD CONSTRAINT "WritingReview_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "WritingRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingJob" ADD CONSTRAINT "WritingJob_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingAttempt" ADD CONSTRAINT "WritingAttempt_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "WritingJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingAuthor" ADD CONSTRAINT "WritingAuthor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingReference" ADD CONSTRAINT "WritingReference_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingHandoff" ADD CONSTRAINT "WritingHandoff_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
