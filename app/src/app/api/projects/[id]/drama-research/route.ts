import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import { DramaResearchInputZ } from "@/lib/drama-market-research";
import {
  researchDramaMarket,
  dramaResearchDate,
  getUserDramaSearchConfig,
} from "@/services/drama-market-research";
import { dramaResearchFingerprint } from "@/services/drama-market-research/sources";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";

export const maxDuration = 300;
type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const { id } = await params;
  const userId = session.user.id;
  const project = await prisma.project.findFirst({
    where: { id, userId },
    select: { id: true },
  });
  if (!project)
    return NextResponse.json({ error: "项目不存在" }, { status: 404 });
  const limited = await rateLimiters.strictPerUser(request, userId);
  if (!limited.success)
    return NextResponse.json(
      { error: "检索过于频繁，请稍后重试" },
      { status: 429, headers: rateLimitHeaders(limited) }
    );
  const input = DramaResearchInputZ.safeParse(
    await request.json().catch(() => null)
  );
  if (!input.success)
    return NextResponse.json(
      { error: "请填写有效的故事设定" },
      { status: 400 }
    );
  const config = await getUserLLMConfig(userId);
  if (!config)
    return NextResponse.json(
      { error: "请先配置文字模型，用于分析已读取的资料" },
      { status: 400 }
    );
  const inputFingerprint = dramaResearchFingerprint(input.data);
  const { task, reused } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`drama-research:${id}`}, 0))`;
    const running = await tx.generationTask.findFirst({
      where: {
        projectId: id,
        type: "SCRIPT_PARSE",
        status: { in: ["PENDING", "PROCESSING"] },
        createdAt: { gte: new Date(Date.now() - 10 * 60_000) },
        AND: [
          { input: { path: ["kind"], equals: "drama_market_research" } },
          { input: { path: ["userId"], equals: userId } },
          { input: { path: ["inputFingerprint"], equals: inputFingerprint } },
          { input: { path: ["researchAsOf"], equals: dramaResearchDate() } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    if (running) return { task: running, reused: true };
    const task = await tx.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        projectId: id,
        startedAt: new Date(),
        input: {
          kind: "drama_market_research",
          userId,
          inputFingerprint,
          researchAsOf: dramaResearchDate(),
          ...input.data,
        },
      },
    });
    return { task, reused: false };
  });
  if (reused)
    return NextResponse.json({
      taskId: task.id,
      status: task.status,
      reused: true,
    });
  void (async () => {
    try {
      const report = await researchDramaMarket(
        input.data,
        config,
        await getUserDramaSearchConfig(userId)
      );
      await prisma.generationTask.update({
        where: { id: task.id },
        data: {
          status: "COMPLETED",
          output: JSON.parse(JSON.stringify(report)),
          completedAt: new Date(),
        },
      });
    } catch {
      await prisma.generationTask.update({
        where: { id: task.id },
        data: {
          status: "FAILED",
          error: "研究任务失败，未记为取得热榜或分析通过",
          completedAt: new Date(),
        },
      });
    }
  })().catch(() => {});
  return NextResponse.json({ taskId: task.id, status: "PROCESSING" });
}
