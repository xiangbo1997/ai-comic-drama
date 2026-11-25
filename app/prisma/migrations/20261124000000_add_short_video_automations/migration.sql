-- AlterTable
ALTER TABLE "SvRun" ADD COLUMN     "automationId" TEXT;

-- AlterTable
ALTER TABLE "SvPublication" ADD COLUMN     "automationId" TEXT;

-- AlterTable
ALTER TABLE "SvDiscoveryJob" ADD COLUMN     "automationId" TEXT;

-- CreateTable
CREATE TABLE "SvAutomation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SvAutomation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SvAutomationDay" (
    "id" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "localDate" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SEARCHING',
    "discoveryId" TEXT,
    "allocatedCredits" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorSummary" TEXT,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SvAutomationDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SvAutomationItem" (
    "id" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "dayId" TEXT NOT NULL,
    "slot" INTEGER NOT NULL,
    "topicKey" TEXT NOT NULL,
    "ideaId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCRIPTING',
    "videoId" TEXT,
    "scriptRunId" TEXT,
    "renderRunId" TEXT,
    "publicationId" TEXT,
    "allocatedCredits" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SvAutomationItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SvAutomation_enabled_nextRunAt_idx" ON "SvAutomation"("enabled", "nextRunAt");

-- CreateIndex
CREATE INDEX "SvAutomation_userId_createdAt_id_idx" ON "SvAutomation"("userId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "SvAutomationDay_status_leaseUntil_idx" ON "SvAutomationDay"("status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "SvAutomationDay_automationId_localDate_key" ON "SvAutomationDay"("automationId", "localDate");

-- CreateIndex
CREATE UNIQUE INDEX "SvAutomationItem_automationId_topicKey_key" ON "SvAutomationItem"("automationId", "topicKey");

-- CreateIndex
CREATE UNIQUE INDEX "SvAutomationItem_dayId_slot_key" ON "SvAutomationItem"("dayId", "slot");

-- AddForeignKey
ALTER TABLE "SvRun" ADD CONSTRAINT "SvRun_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "SvAutomation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SvPublication" ADD CONSTRAINT "SvPublication_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "SvAutomation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SvDiscoveryJob" ADD CONSTRAINT "SvDiscoveryJob_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "SvAutomation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SvAutomation" ADD CONSTRAINT "SvAutomation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SvAutomationDay" ADD CONSTRAINT "SvAutomationDay_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "SvAutomation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SvAutomationItem" ADD CONSTRAINT "SvAutomationItem_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "SvAutomation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SvAutomationItem" ADD CONSTRAINT "SvAutomationItem_dayId_fkey" FOREIGN KEY ("dayId") REFERENCES "SvAutomationDay"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

