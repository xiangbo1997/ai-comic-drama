ALTER TABLE "WritingTagTemplate"
    ADD COLUMN "description" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "primaryConflictTag" TEXT,
    ADD COLUMN "technique" TEXT,
    ADD COLUMN "storyPositioning" TEXT,
    ADD COLUMN "updatedAt" TIMESTAMP(3);

UPDATE "WritingTagTemplate" SET "updatedAt" = "createdAt";
ALTER TABLE "WritingTagTemplate"
    ALTER COLUMN "updatedAt" SET NOT NULL,
    ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
