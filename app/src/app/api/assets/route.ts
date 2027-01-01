import { NextRequest } from "next/server";
import { z } from "zod";
import { AssetKindZ, CreateAssetZ } from "@/lib/assets/contracts";
import { assetApi, assetBody, assetJsonResponse } from "@/services/assets/http";
import { createAsset, listAssets } from "@/services/assets/store";

const QueryZ = z.object({
  kind: AssetKindZ.optional(),
  projectId: z.string().min(1).max(160).optional(),
  workspaceId: z.string().min(1).max(128).optional(),
  projectWorkspace: z.boolean().optional(),
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});
export async function GET(request: NextRequest) {
  return assetApi(request, (userId) => {
    const q = request.nextUrl.searchParams;
    return listAssets(
      userId,
      QueryZ.parse({
        kind: q.get("type") || q.get("kind") || undefined,
        projectId: q.get("projectId") || undefined,
        workspaceId: q.get("workspaceId") || undefined,
        projectWorkspace: q.get("scope") === "project",
        q: q.get("q") || undefined,
        page: q.get("page") || undefined,
        pageSize: q.get("pageSize") || undefined,
      })
    );
  });
}
export async function POST(request: NextRequest) {
  return assetApi(request, async (userId) =>
    assetJsonResponse(
      await createAsset(userId, CreateAssetZ.parse(await assetBody(request))),
      201
    )
  );
}
