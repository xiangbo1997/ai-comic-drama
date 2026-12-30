import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import type { ExportVerification } from "@/lib/export-verification";
import { exportProjectVideo } from "@/services/project-video-export";
import { createLogger } from "@/lib/logger";
import type { PublishPreflightResult } from "@/lib/publish-preflight";

const log = createLogger("api:projects:[id]:export");
export const maxDuration = 300;

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  return exportProjectVideo(session.user.id, id, () => request.json());
}

// 获取导出任务状态
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await auth();
    const { id } = await params;

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const taskId = searchParams.get("taskId");
    const latest = searchParams.get("latest") === "1";
    const videoEdit = searchParams.get("videoEdit") === "1";

    if (!taskId && !latest) {
      return NextResponse.json({ error: "Task ID required" }, { status: 400 });
    }

    // 校验项目归属（GenerationTask 无 project 外键关系，故先验 project）
    const ownsProject = await prisma.project.findFirst({
      where: { id, userId: session.user.id },
      select: { id: true },
    });
    if (!ownsProject) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    // 恢复入口仍先验项目归属，且仅检索该项目的 EXPORT，不能读到其他生成结果。
    const task = taskId
      ? await prisma.generationTask.findFirst({
          where: { id: taskId, projectId: id, type: "EXPORT" },
        })
      : await prisma.generationTask.findFirst({
          where: {
            projectId: id,
            type: "EXPORT",
            ...(videoEdit && { input: { path: ["videoEdit"], equals: true } }),
          },
          orderBy: { createdAt: "desc" },
        });

    if (!task) {
      return NextResponse.json(
        { error: latest ? "暂无导出记录" : "Task not found" },
        { status: 404 }
      );
    }

    // 僵尸任务惰性回收：PROCESSING 但超过 10 分钟「无任何进展」（多半是进程
    // 重启丢了在途任务），就地标 FAILED，避免前端无限轮询永远转圈
    // （reliability P0-1）。
    //
    // 判据必须是 updatedAt 而非 createdAt：进度写会刷新 updatedAt，故长导出
    // 只要还在推进就永远不算僵尸；用 createdAt 会把跑满 10 分钟的正常长导出
    // 误杀成 FAILED，而它随后又会自己翻成 COMPLETED（状态自相矛盾）。
    // 与 generate/tasks/[taskId]/route.ts 的回收判据保持一致。
    const ZOMBIE_TIMEOUT_MS = 10 * 60 * 1000;
    let effectiveStatus = task.status;
    let effectiveError = task.error;
    if (
      task.status === "PROCESSING" &&
      Date.now() - task.updatedAt.getTime() > ZOMBIE_TIMEOUT_MS
    ) {
      await prisma.generationTask.update({
        where: { id: task.id },
        data: {
          status: "FAILED",
          error: "导出任务超时（可能因服务重启中断）",
          completedAt: new Date(),
        },
      });
      effectiveStatus = "FAILED";
      effectiveError = "导出任务超时（可能因服务重启中断）";
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const output = task.output as any;
    const taskInput = task.input as {
      publishPreflight?: PublishPreflightResult;
    } | null;
    const publishPreflight =
      (output?.publishPreflight as PublishPreflightResult | undefined) ??
      taskInput?.publishPreflight;

    return NextResponse.json({
      taskId: task.id,
      status: effectiveStatus.toLowerCase(),
      progress: output?.progress ?? 0,
      videoUrl: output?.videoUrl,
      size: output?.size,
      verification: output?.verification as ExportVerification | undefined,
      publishPreflight,
      error: effectiveError,
      createdAt: task.createdAt,
      completedAt: task.completedAt,
    });
  } catch (error) {
    log.error("Get export status error:", error);
    return NextResponse.json(
      { error: "Failed to get export status" },
      { status: 500 }
    );
  }
}
