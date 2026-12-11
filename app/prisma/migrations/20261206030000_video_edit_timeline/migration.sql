CREATE TABLE "VideoEditTimeline" (
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "clips" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "VideoEditTimeline_pkey" PRIMARY KEY ("projectId")
);

ALTER TABLE "VideoEditTimeline" ADD CONSTRAINT "VideoEditTimeline_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
