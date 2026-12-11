import { NextRequest } from "next/server";
import { AssetStateZ } from "@/lib/assets/contracts";
import { assetApi, assetBody } from "@/services/assets/http";
import { createAssetState, readAssetInstance } from "@/services/assets/store";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, { params }: Context) {
  return assetApi(
    request,
    async (userId) =>
      (await readAssetInstance(userId, (await params).id)).states
  );
}
export async function POST(request: NextRequest, { params }: Context) {
  return assetApi(request, async (userId) =>
    createAssetState(
      userId,
      (await params).id,
      AssetStateZ.parse(await assetBody(request))
    )
  );
}
