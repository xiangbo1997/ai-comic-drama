import type { NextRequest } from "next/server";
import { storyboardAssetSetZ } from "@/lib/assets/sets";
import { assetApi } from "@/services/assets/http";
import { listAssetSets, readAssetSet } from "@/services/assets/sets";

export function GET(request: NextRequest) {
  return assetApi(request, (userId) => {
    const id = request.nextUrl.searchParams.get("id");
    return id
      ? readAssetSet(userId, storyboardAssetSetZ.shape.id.parse(id))
      : listAssetSets(userId);
  });
}
