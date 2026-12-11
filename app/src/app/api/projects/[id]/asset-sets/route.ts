import type { NextRequest } from "next/server";
import { SaveAssetSetZ } from "@/lib/assets/sets";
import { assetApi, assetBody } from "@/services/assets/http";
import { saveProjectAssetSet } from "@/services/assets/sets";

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return assetApi(request, async (userId) =>
    saveProjectAssetSet(
      userId,
      (await params).id,
      SaveAssetSetZ.parse(await assetBody(request))
    )
  );
}
