import { NextRequest } from "next/server";
import { assetApi, assetBody } from "@/services/assets/http";
import {
  AssetScenePlanZ,
  createAssetScenePlan,
} from "@/services/assets/scene-generation";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sceneId: string }> }
) {
  return assetApi(request, async (userId) =>
    createAssetScenePlan(
      userId,
      (await params).sceneId,
      AssetScenePlanZ.parse(await assetBody(request))
    )
  );
}
