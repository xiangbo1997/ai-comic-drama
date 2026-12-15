import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  isVideoWorkspaceKind,
  videoWorkspaceModules,
} from "@/lib/video-workspaces";
import {
  WritingHttpError,
  writingApi,
  writingBody,
} from "@/services/screenplay/http";

const createInput = z.object({ title: z.string().trim().min(1).max(120) });

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ kind: string }> }
) {
  return writingApi(
    request,
    async (userId) => {
      const { kind } = await params;
      if (!isVideoWorkspaceKind(kind))
        throw new WritingHttpError("工作区不存在", 404);
      const { title } = createInput.parse(await writingBody(request, 2048));
      return prisma.project.create({
        data: {
          id: videoWorkspaceModules[kind].prefix + randomUUID(),
          title,
          userId,
        },
        select: { id: true },
      });
    },
    "storyboard"
  );
}
