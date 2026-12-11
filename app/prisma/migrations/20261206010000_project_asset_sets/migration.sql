ALTER TABLE "LibraryAsset" ADD COLUMN "projectId" TEXT;
CREATE INDEX "LibraryAsset_userId_projectId_idx" ON "LibraryAsset"("userId", "projectId");

CREATE TABLE "LibraryAssetSet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "projectTitle" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "members" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LibraryAssetSet_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LibraryAssetSet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "LibraryAssetSet_userId_operationId_key" ON "LibraryAssetSet"("userId", "operationId");
CREATE INDEX "LibraryAssetSet_userId_createdAt_idx" ON "LibraryAssetSet"("userId", "createdAt");
