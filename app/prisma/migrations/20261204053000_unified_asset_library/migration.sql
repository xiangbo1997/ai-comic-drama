-- CreateTable
CREATE TABLE "LibraryAsset" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "currentRevisionId" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetRevision" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "source" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetVariant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "axes" JSONB NOT NULL,
    "parentMediaIds" JSONB NOT NULL DEFAULT '[]',
    "selectedMediaId" TEXT,
    "selectionVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetMedia" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "technicalStatus" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "receipt" JSONB NOT NULL DEFAULT '{}',
    "attemptId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetSelection" (
    "id" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetSelection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetReview" (
    "id" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "scope" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "aiStatus" TEXT NOT NULL DEFAULT 'unknown',
    "note" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetInstance" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "operationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetInstance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetState" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "scriptRevisionId" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "storyBranchId" TEXT NOT NULL,
    "storyTime" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "parentStateId" TEXT,
    "operationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryShotPointer" (
    "sceneId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "currentBindingId" TEXT,
    "currentRenderId" TEXT,
    "epoch" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryShotPointer_pkey" PRIMARY KEY ("sceneId")
);

-- CreateTable
CREATE TABLE "LibraryAssetBinding" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "scriptRevisionId" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "storyBranchId" TEXT NOT NULL,
    "storyTime" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetBinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetPlan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "baseAssetVersion" INTEGER NOT NULL,
    "baseSelectionVersion" INTEGER NOT NULL,
    "planHash" TEXT NOT NULL,
    "request" JSONB NOT NULL,
    "maxCalls" INTEGER NOT NULL,
    "usedCalls" INTEGER NOT NULL DEFAULT 0,
    "runEpoch" INTEGER NOT NULL DEFAULT 0,
    "confirmationKey" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryAssetPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetJob" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "runEpoch" INTEGER NOT NULL,
    "fence" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "stopRequestedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryAssetJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetAttempt" (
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
    "outputMediaId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryAssetAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetRender" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "bindingId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "inputManifest" JSONB NOT NULL,
    "inputHash" TEXT NOT NULL,
    "outputKey" TEXT NOT NULL,
    "outputHash" TEXT NOT NULL,
    "parentRenderIds" JSONB NOT NULL DEFAULT '[]',
    "jobId" TEXT,
    "attemptId" TEXT,
    "scope" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetRender_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetLegacyLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "legacyType" TEXT NOT NULL,
    "legacyId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "authority" TEXT NOT NULL DEFAULT 'legacy_authoritative',
    "writeEpoch" INTEGER NOT NULL DEFAULT 0,
    "migrationVersion" INTEGER NOT NULL DEFAULT 1,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryAssetLegacyLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetAdoption" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "operationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetAdoption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LibraryAsset_userId_kind_updatedAt_idx" ON "LibraryAsset"("userId", "kind", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAsset_userId_operationId_key" ON "LibraryAsset"("userId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetRevision_assetId_number_key" ON "LibraryAssetRevision"("assetId", "number");

-- CreateIndex
CREATE INDEX "LibraryAssetVariant_assetId_revisionId_idx" ON "LibraryAssetVariant"("assetId", "revisionId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetMedia_attemptId_key" ON "LibraryAssetMedia"("attemptId");

-- CreateIndex
CREATE INDEX "LibraryAssetMedia_userId_variantId_createdAt_idx" ON "LibraryAssetMedia"("userId", "variantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetSelection_variantId_number_key" ON "LibraryAssetSelection"("variantId", "number");

-- CreateIndex
CREATE INDEX "LibraryAssetReview_mediaId_createdAt_idx" ON "LibraryAssetReview"("mediaId", "createdAt");

-- CreateIndex
CREATE INDEX "LibraryAssetInstance_projectId_assetId_idx" ON "LibraryAssetInstance"("projectId", "assetId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetInstance_userId_operationId_key" ON "LibraryAssetInstance"("userId", "operationId");

-- CreateIndex
CREATE INDEX "LibraryAssetState_instanceId_storyBranchId_storyTime_idx" ON "LibraryAssetState"("instanceId", "storyBranchId", "storyTime");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetState_instanceId_operationId_key" ON "LibraryAssetState"("instanceId", "operationId");

-- CreateIndex
CREATE INDEX "LibraryAssetBinding_userId_projectId_idx" ON "LibraryAssetBinding"("userId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetBinding_sceneId_version_key" ON "LibraryAssetBinding"("sceneId", "version");

-- CreateIndex
CREATE INDEX "LibraryAssetPlan_userId_status_createdAt_idx" ON "LibraryAssetPlan"("userId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetPlan_userId_confirmationKey_key" ON "LibraryAssetPlan"("userId", "confirmationKey");

-- CreateIndex
CREATE INDEX "LibraryAssetJob_status_createdAt_leaseUntil_idx" ON "LibraryAssetJob"("status", "createdAt", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetJob_planId_ordinal_key" ON "LibraryAssetJob"("planId", "ordinal");

-- CreateIndex
CREATE INDEX "LibraryAssetAttempt_status_createdAt_idx" ON "LibraryAssetAttempt"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetAttempt_jobId_number_key" ON "LibraryAssetAttempt"("jobId", "number");

-- CreateIndex
CREATE INDEX "LibraryAssetRender_sceneId_createdAt_idx" ON "LibraryAssetRender"("sceneId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetLegacyLink_userId_legacyType_legacyId_key" ON "LibraryAssetLegacyLink"("userId", "legacyType", "legacyId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetAdoption_instanceId_number_key" ON "LibraryAssetAdoption"("instanceId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetAdoption_instanceId_operationId_key" ON "LibraryAssetAdoption"("instanceId", "operationId");

-- AddForeignKey
ALTER TABLE "LibraryAssetRevision" ADD CONSTRAINT "LibraryAssetRevision_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "LibraryAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetVariant" ADD CONSTRAINT "LibraryAssetVariant_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "LibraryAssetRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetMedia" ADD CONSTRAINT "LibraryAssetMedia_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "LibraryAssetVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetSelection" ADD CONSTRAINT "LibraryAssetSelection_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "LibraryAssetVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetReview" ADD CONSTRAINT "LibraryAssetReview_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "LibraryAssetMedia"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetInstance" ADD CONSTRAINT "LibraryAssetInstance_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "LibraryAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetState" ADD CONSTRAINT "LibraryAssetState_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "LibraryAssetInstance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetPlan" ADD CONSTRAINT "LibraryAssetPlan_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "LibraryAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetJob" ADD CONSTRAINT "LibraryAssetJob_planId_fkey" FOREIGN KEY ("planId") REFERENCES "LibraryAssetPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetAttempt" ADD CONSTRAINT "LibraryAssetAttempt_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "LibraryAssetJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetAdoption" ADD CONSTRAINT "LibraryAssetAdoption_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "LibraryAssetInstance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
