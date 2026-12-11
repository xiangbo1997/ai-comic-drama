CREATE TABLE "WritingTagTemplate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tags" TEXT[] NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WritingTagTemplate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WritingTagTemplate_userId_name_key" ON "WritingTagTemplate"("userId", "name");

ALTER TABLE "WritingTagTemplate" ADD CONSTRAINT "WritingTagTemplate_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
