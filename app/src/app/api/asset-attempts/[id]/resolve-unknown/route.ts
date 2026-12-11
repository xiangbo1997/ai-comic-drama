import { NextRequest } from "next/server";
import { ResolveAssetAttemptZ } from "@/lib/assets/contracts";
import { assetApi, assetBody } from "@/services/assets/http";
import { resolveAssetAttempt } from "@/services/assets/store";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return assetApi(request, async (userId) =>
    resolveAssetAttempt(
      userId,
      (await params).id,
      ResolveAssetAttemptZ.parse(await assetBody(request))
    )
  );
}
