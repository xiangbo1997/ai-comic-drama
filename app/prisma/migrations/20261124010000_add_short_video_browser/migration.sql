-- CreateTable
CREATE TABLE "SvBrowserSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING_WORKER',
    "version" INTEGER NOT NULL DEFAULT 1,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "loginExpiresAt" TIMESTAMP(3) NOT NULL,
    "frameUpdatedAt" TIMESTAMP(3),
    "validatedAt" TIMESTAMP(3),
    "verifiedDriverVersion" TEXT,
    "validatedArtifactSha" TEXT,
    "automationAllowedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "errorSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SvBrowserSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SvBrowserJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestId" TEXT NOT NULL,
    "operationKey" TEXT,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "result" JSONB,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "submissionStartedAt" TIMESTAMP(3),
    "nextCheckAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "errorSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SvBrowserJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SvBrowserSession_accountId_key" ON "SvBrowserSession"("accountId");

-- CreateIndex
CREATE INDEX "SvBrowserSession_userId_createdAt_id_idx" ON "SvBrowserSession"("userId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SvBrowserJob_operationKey_key" ON "SvBrowserJob"("operationKey");

-- CreateIndex
CREATE INDEX "SvBrowserJob_status_nextCheckAt_idx" ON "SvBrowserJob"("status", "nextCheckAt");

-- CreateIndex
CREATE INDEX "SvBrowserJob_sessionId_createdAt_idx" ON "SvBrowserJob"("sessionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SvBrowserJob_userId_requestId_key" ON "SvBrowserJob"("userId", "requestId");

-- AddForeignKey
ALTER TABLE "SvBrowserSession" ADD CONSTRAINT "SvBrowserSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SvBrowserSession" ADD CONSTRAINT "SvBrowserSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "SvAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SvBrowserJob" ADD CONSTRAINT "SvBrowserJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SvBrowserJob" ADD CONSTRAINT "SvBrowserJob_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "SvBrowserSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

