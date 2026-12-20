import type { NextRequest } from "next/server";
import { stableHash } from "@/lib/stable-hash";
import {
  normalizeStoryboardAssetName,
  SaveStoryboardAssetsZ,
  storyboardCandidateDefinition,
} from "@/lib/assets/storyboard-intake";
import { assetApi, assetBody } from "@/services/assets/http";
import {
  AssetStoreError,
  assetTransaction,
  createAssetRecord,
  ownProject,
} from "@/services/assets/store";

export function POST(request: NextRequest) {
  return assetApi(request, async (userId) => {
    const { projectId, source, operationId, candidates } =
      SaveStoryboardAssetsZ.parse(await assetBody(request, 4 * 1024 * 1024));
    const identify = (kind: string, name: string) =>
      `${kind}:${normalizeStoryboardAssetName(name)}`;
    const keys = candidates.map(({ kind, name }) => identify(kind, name));
    if (new Set(keys).size !== keys.length)
      throw new AssetStoreError("同类资产名称重复，请合并后保存。", 400);

    return assetTransaction(async (tx) => {
      if (projectId) await ownProject(tx, userId, projectId);
      const lock = `storyboard-assets:${userId}:${projectId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock},0))`;
      const existing = await tx.libraryAsset.findMany({
        where: { userId, projectId: projectId ?? null, deletedAt: null },
        select: { id: true, name: true, kind: true, operationId: true },
        orderBy: { createdAt: "asc" },
      });
      const byName = new Map(
        existing.map((asset) => [identify(asset.kind, asset.name), asset])
      );
      const results = [];
      for (const [index, candidate] of candidates.entries()) {
        const key = keys[index];
        const saveKey = `storyboard:${stableHash({ projectId, operationId, key })}`;
        const prior = byName.get(key);
        const id =
          prior?.id ??
          (await createAssetRecord(tx, userId, {
            projectId,
            operationId: saveKey,
            kind: candidate.kind,
            name: candidate.name,
            definition: storyboardCandidateDefinition(candidate),
            source: {
              kind: "storyboard",
              label: source,
              occurrences: candidate.occurrences,
            },
          }));
        results.push({
          id,
          kind: candidate.kind,
          name: candidate.name,
          existing: !!prior && prior.operationId !== saveKey,
        });
      }
      return { items: results };
    });
  });
}
