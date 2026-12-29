-- 剧本画布先于拍摄项目建立。仅创作运行允许没有 Project，仍强制绑定账号。
ALTER TABLE "DirectorRun" ALTER COLUMN "projectId" DROP NOT NULL;
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname='director_scope_required' AND conrelid='"DirectorRun"'::regclass) THEN
 ALTER TABLE "DirectorRun" ADD CONSTRAINT director_scope_required CHECK ("projectId" IS NOT NULL OR
   (COALESCE(context->>'kind','')='creation-v2' AND COALESCE(context->>'creationId','')<>''));
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS "DirectorPlanItem" (
 "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 target text NOT NULL, dependencies jsonb NOT NULL, "doneWhen" text NOT NULL,
 status text NOT NULL, reason text NOT NULL, "updatedAt" timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY ("directorRunId",target)
);
CREATE TABLE IF NOT EXISTS "StoryBible" (
 "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 version integer NOT NULL, source text NOT NULL, content jsonb NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY ("directorRunId",version)
);
CREATE TABLE IF NOT EXISTS "SceneIntent" (
 "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 "revisionId" text NOT NULL REFERENCES "WritingRevision"(id), scene text NOT NULL, version integer NOT NULL,
 content jsonb NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY ("directorRunId","revisionId",scene,version)
);
CREATE INDEX IF NOT EXISTS "SceneIntent_revision" ON "SceneIntent" ("revisionId",scene,version DESC);
CREATE TABLE IF NOT EXISTS "ArtifactDependency" (
 "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 source text NOT NULL, version text NOT NULL, target text NOT NULL, stale boolean NOT NULL DEFAULT false,
 PRIMARY KEY ("directorRunId",source,version,target)
);
CREATE TABLE IF NOT EXISTS "DirectorMemory" (
 id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 "directorRunId" text REFERENCES "DirectorRun"(id) ON DELETE CASCADE, scope text NOT NULL,
 content text NOT NULL, source text NOT NULL, model text, version integer NOT NULL DEFAULT 1,
 "updatedAt" timestamptz NOT NULL DEFAULT now(),
 CHECK((scope='author' AND "directorRunId" IS NULL) OR (scope IN ('work','experience') AND "directorRunId" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "DirectorMemory_user" ON "DirectorMemory" ("userId","directorRunId","updatedAt" DESC);
