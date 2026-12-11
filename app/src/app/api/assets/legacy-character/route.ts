import { NextRequest } from "next/server";
import { z } from "zod";
import { assetApi, assetBody } from "@/services/assets/http";
import {
  AssetStoreError,
  assetTransaction,
  createAssetRecord,
  readAsset,
} from "@/services/assets/store";

const Input = z.object({ characterId: z.string().min(1).max(160) }).strict();

export function POST(request: NextRequest) {
  return assetApi(request, async (userId) => {
    const { characterId } = Input.parse(await assetBody(request));
    const assetId = await assetTransaction(async (tx) => {
      const key = { userId, legacyType: "character", legacyId: characterId };
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`asset-legacy-character:${userId}:${characterId}`},0))`;
      const existing = await tx.libraryAssetLegacyLink.findUnique({
        where: { userId_legacyType_legacyId: key },
      });
      if (existing) return existing.assetId;
      const character = await tx.character.findFirst({
        where: { userId, id: characterId },
        include: { appearance: true, tags: { select: { tagId: true } } },
      });
      if (!character) throw new AssetStoreError("角色不存在", 404);
      const id = await createAssetRecord(tx, userId, {
        kind: "character",
        name: character.name.trim(),
        operationId: `legacy-character:${characterId}`,
        definition: {
          description: character.description ?? "",
          gender: character.gender ?? "",
          age: character.age ?? "",
          voiceId: character.voiceId ?? "",
          voiceProvider: character.voiceProvider ?? "",
          appearance: character.appearance ?? {},
          tagIds: character.tags.map((tag) => tag.tagId),
        },
        source: { kind: "legacy-character", legacyId: characterId },
      });
      await tx.libraryAssetLegacyLink.create({
        data: { ...key, assetId: id, snapshot: { legacyId: characterId } },
      });
      return id;
    });
    return readAsset(userId, assetId);
  });
}
