import { NextRequest } from "next/server";
import { assetApi } from "@/services/assets/http";
import { readAssetMedia } from "@/services/assets/store";
import { privateAssetImageResponse } from "@/services/assets/private-media";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, { params }: Context) {
  return assetApi(
    request,
    async (userId) => {
      const media = await readAssetMedia(userId, (await params).id);
      return privateAssetImageResponse(
        userId,
        media.objectKey,
        media.contentHash,
        request,
        media.mimeType
      );
    },
    { historicalRead: true }
  );
}
export const HEAD = GET;
