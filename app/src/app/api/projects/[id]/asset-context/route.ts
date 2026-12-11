import { NextRequest } from "next/server";
import { assetApi } from "@/services/assets/http";
import { projectAssetContext } from "@/services/assets/scene-generation";
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return assetApi(request, async (userId) =>
    projectAssetContext(userId, (await params).id)
  );
}
