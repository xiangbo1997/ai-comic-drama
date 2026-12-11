import { NextRequest } from "next/server";
import { AdoptAssetRevisionZ } from "@/lib/assets/contracts";
import { assetApi, assetBody } from "@/services/assets/http";
import { adoptAssetRevision } from "@/services/assets/store";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return assetApi(request, async (userId) =>
    adoptAssetRevision(
      userId,
      (await params).id,
      AdoptAssetRevisionZ.parse(await assetBody(request))
    )
  );
}
