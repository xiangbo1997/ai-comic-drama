CREATE TABLE "SvSkill" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "builtinId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "renderer" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SvSkill_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SvSkill_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SvSkill_userId_builtinId_key" ON "SvSkill"("userId", "builtinId");
CREATE INDEX "SvSkill_userId_createdAt_id_idx" ON "SvSkill"("userId", "createdAt", "id");
