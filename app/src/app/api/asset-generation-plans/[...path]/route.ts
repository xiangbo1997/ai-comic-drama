import { NextRequest } from "next/server";
import { ConfirmAssetPlanZ } from "@/lib/assets/contracts";
import {
  assetApi,
  assetBody,
  AssetHttpError,
  assetJsonResponse,
} from "@/services/assets/http";
import {
  confirmAssetPlan,
  pauseAssetPlan,
  readAssetPlan,
} from "@/services/assets/store";
type Context = { params: Promise<{ path: string[] }> };
export async function GET(request: NextRequest, { params }: Context) {
  return assetApi(request, async (userId) => {
    const [id, extra] = (await params).path;
    if (!id || extra) throw new AssetHttpError("接口不存在", 404);
    return readAssetPlan(userId, id);
  });
}
export async function POST(request: NextRequest, { params }: Context) {
  return assetApi(request, async (userId) => {
    const [id, action, extra] = (await params).path;
    if (!id || extra) throw new AssetHttpError("接口不存在", 404);
    if (action === "confirm") {
      const data = await confirmAssetPlan(
        userId,
        id,
        ConfirmAssetPlanZ.parse(await assetBody(request))
      );
      return assetJsonResponse(data, 202);
    }
    if (action === "pause") return pauseAssetPlan(userId, id);
    throw new AssetHttpError("接口不存在", 404);
  });
}
