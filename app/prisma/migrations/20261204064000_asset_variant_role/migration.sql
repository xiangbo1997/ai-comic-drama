-- Explicit base anchors prevent empty axes or cross-asset references from masquerading as identity anchors.
ALTER TABLE "LibraryAssetVariant" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'derived';
-- Only the original server-created empty main variant of each revision qualifies for backfill.
UPDATE "LibraryAssetVariant" AS variant
SET "role" = 'base'
FROM (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "revisionId" ORDER BY "createdAt", "id") AS ordinal
  FROM "LibraryAssetVariant"
) AS original
WHERE variant."id" = original."id" AND original.ordinal = 1
  AND variant."name" = '主参考' AND variant."axes" = '{}'::jsonb
  AND variant."parentMediaIds" = '[]'::jsonb;
