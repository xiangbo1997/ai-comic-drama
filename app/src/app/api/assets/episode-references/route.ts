import type { NextRequest } from "next/server";
import { z } from "zod";
import { assetApi, assetBody } from "@/services/assets/http";
import { readAssetsByIds } from "@/services/assets/store";

const id = z.string().min(1).max(160);
const requestZ = z.object({
  projectId: id.optional(),
  ids: z.array(id).min(1).max(200),
});

export function POST(request: NextRequest) {
  return assetApi(request, async (userId) => {
    const { projectId, ids } = requestZ.parse(await assetBody(request));
    return readAssetsByIds(userId, projectId, ids);
  });
}
