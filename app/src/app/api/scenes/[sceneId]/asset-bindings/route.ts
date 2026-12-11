import { NextRequest } from "next/server";
import { BindSceneAssetsZ } from "@/lib/assets/contracts";
import { assetApi, assetBody } from "@/services/assets/http";
import {
  bindSceneAssets,
  readSceneAssetBindings,
} from "@/services/assets/store";
import { assertCurrentAssetSource } from "@/services/assets/scene-generation";
import { prisma } from "@/lib/prisma";
import { AssetHttpError } from "@/services/assets/http";
type Context = { params: Promise<{ sceneId: string }> };
export async function GET(request: NextRequest, { params }: Context) {
  return assetApi(request, async (userId) =>
    readSceneAssetBindings(userId, (await params).sceneId)
  );
}
export async function PUT(request: NextRequest, { params }: Context) {
  return assetApi(request, async (userId) => {
    const sceneId = (await params).sceneId;
    const input = BindSceneAssetsZ.parse(await assetBody(request));
    const scene = await prisma.scene.findFirst({
      where: { id: sceneId, project: { userId } },
      select: { projectId: true },
    });
    if (!scene) throw new AssetHttpError("分镜不存在", 404);
    await assertCurrentAssetSource(
      userId,
      scene.projectId,
      input.scriptRevisionId
    );
    return bindSceneAssets(userId, sceneId, input);
  });
}
