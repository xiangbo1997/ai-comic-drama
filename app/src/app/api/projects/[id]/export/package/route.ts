import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { writingApi, WritingHttpError } from "@/services/screenplay/http";
import { downloadExportPackage } from "@/services/video-export-package";

type Context = { params: Promise<{ id: string }> };
export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const { id: projectId } = await params;
      const query = request.nextUrl.searchParams;
      if (query.get("history") === "1") {
        const project = await prisma.project.findFirst({
          where: { id: projectId, userId },
          select: { id: true },
        });
        if (!project) throw new WritingHttpError("作品不存在", 404);
        return {
          history: await prisma.generationTask.findMany({
            where: {
              projectId,
              type: "EXPORT",
              input: { path: ["videoEdit"], equals: true },
            },
            select: { id: true, createdAt: true, status: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 20,
          }),
        };
      }
      const [taskId] = z
        .array(z.string().trim().min(1).max(200))
        .length(1)
        .parse(query.getAll("taskId"));
      const [hash] = z
        .array(z.string().regex(/^[a-f0-9]{64}$/))
        .max(1)
        .parse(query.getAll("hash"));
      return downloadExportPackage(userId, projectId, taskId, hash);
    },
    "storyboard"
  );
}
