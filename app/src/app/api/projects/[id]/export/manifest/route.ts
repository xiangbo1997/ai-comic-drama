import type { NextRequest } from "next/server";
import { z } from "zod";
import { writingApi } from "@/services/screenplay/http";
import { readVideoExportManifest } from "@/services/video-export-manifest";

type Context = { params: Promise<{ id: string }> };
const taskIds = z.array(z.string().trim().min(1).max(200)).max(1);
const editFlags = z.array(z.enum(["0", "1"])).max(1);

export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const query = request.nextUrl.searchParams;
      const [taskId] = taskIds.parse(query.getAll("taskId"));
      const [videoEdit] = editFlags.parse(query.getAll("videoEdit"));
      const { id } = await params;
      return {
        manifest: await readVideoExportManifest(
          userId,
          id,
          taskId,
          videoEdit === "1"
        ),
      };
    },
    "storyboard"
  );
}
