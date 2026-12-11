import { NextRequest } from "next/server";
import { assetApi } from "@/services/assets/http";
import { listProjectAssetInstances } from "@/services/assets/store";
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return assetApi(request, async (userId) =>
    listProjectAssetInstances(userId, (await params).id)
  );
}
