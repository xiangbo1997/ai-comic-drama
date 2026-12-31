-- CreateTable
CREATE TABLE "BillingReview" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "executionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "providerBill" TEXT NOT NULL,
    "providerCost" TEXT,
    "credits" TEXT,
    "note" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BillingReview_userId_idx" ON "BillingReview"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingReview_kind_executionId_key" ON "BillingReview"("kind", "executionId");

