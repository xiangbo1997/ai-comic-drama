import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { assistantUser, assistantErrorResponse } from "@/lib/assistant-api";
import {
  AssistantStoreError,
  resolveAssistantScope,
} from "@/services/assistant-store";
import { creationDirectorTarget } from "@/services/creation-conversation";
import {
  directorContext,
  type DirectorTarget,
} from "@/services/director-context";
import { writingProposal } from "@/services/director-pipeline";
import {
  writingApi,
  writingBody,
  WritingHttpError,
} from "@/services/screenplay/http";
import {
  startWritingJob,
  WritingStoreError,
} from "@/services/screenplay/store";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const scope = z
  .object({
    projectId: id.optional(),
    seriesId: id.optional(),
    thread: id.optional(),
    workspaceId: id.optional(),
    episode: z
      .string()
      .regex(/^[1-9]\d{0,2}$/)
      .optional(),
  })
  .strict()
  .refine(
    (q) =>
      [q.projectId, q.seriesId, q.thread, q.workspaceId].filter(Boolean)
        .length === 1,
    "请选择一个项目、创作会话或写作工作区"
  );
const confirmation = z
  .object({ confirmActionId: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();

async function load(request: NextRequest, userId: string) {
  const params = request.nextUrl.searchParams;
  if ([...params.keys()].some((k) => params.getAll(k).length > 1))
    throw new AssistantStoreError(400, "范围参数重复");
  const q = scope.parse(Object.fromEntries(params));
  let target: DirectorTarget;
  if (q.thread) {
    const context = await creationDirectorTarget(userId, q.thread);
    if (!context) throw new AssistantStoreError(404, "请先选择已有作品");
    target = context;
  } else if (q.workspaceId) {
    if (process.env.SCREENPLAY_WRITING_ENABLED !== "true")
      throw new AssistantStoreError(404, "剧本工作区未启用");
    target = { workspaceId: q.workspaceId };
  } else {
    const bound = await resolveAssistantScope(userId, {
      projectId: q.projectId,
      seriesId: q.seriesId,
    });
    target = {
      projectId: bound.projectId,
      seriesId: bound.type === "series" ? bound.id : undefined,
    };
  }
  const context = await directorContext(userId, {
    ...target,
    episode: q.episode ? Number(q.episode) : undefined,
  });
  if (!context)
    throw new AssistantStoreError(404, "未找到当前作品或分集，请重新选择");
  return context;
}

export async function GET(request: NextRequest) {
  try {
    const userId = await assistantUser(request);
    if (userId instanceof NextResponse) return userId;
    const { report } = await load(request, userId);
    if (process.env.SCREENPLAY_WRITING_ENABLED !== "true") delete report.action;
    return NextResponse.json(report, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof WritingStoreError)
      return NextResponse.json(
        { error: "请重新选择有效的写作工作区" },
        { status: error.status }
      );
    return assistantErrorResponse(error);
  }
}

// 单步确认只接受服务端给出的方案指纹。版本、范围、模型和动作均重新计算。
export async function POST(request: NextRequest) {
  return writingApi(request, async (userId) => {
    const { confirmActionId } = confirmation.parse(
      await writingBody(request, 1024)
    );
    const { report, writing, unitKey } = await load(request, userId);
    const proposal = writingProposal(report, writing, unitKey);
    if (!writing || !proposal || proposal.action.id !== confirmActionId)
      throw new WritingHttpError(
        "计划已变化或任务已受理，请刷新导演依据后核对。",
        409
      );
    const saved = await startWritingJob(userId, writing.id, proposal.request);
    return NextResponse.json(
      { jobId: saved.activeJob?.id, version: saved.version },
      { status: 202, headers: { "Cache-Control": "private, no-store" } }
    );
  });
}
