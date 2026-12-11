import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { checkDramaScriptWorldviewSafety } from "@/lib/content-safety";
import { ScriptImportInputZ } from "@/lib/script-import";
import { stableHash } from "@/lib/short-video/hash";
import { importProducerScript } from "@/services/script-import";

export const maxDuration = 900;
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const userId = session.user.id,
    { id } = await params;
  const project = await prisma.project.findFirst({
    where: { id, userId },
    select: { id: true },
  });
  if (!project)
    return NextResponse.json({ error: "项目不存在" }, { status: 404 });
  const limited = await rateLimiters.strictPerUser(request, userId);
  if (!limited.success)
    return NextResponse.json(
      { error: "分析请求过于频繁" },
      { status: 429, headers: rateLimitHeaders(limited) }
    );
  const parsed = ScriptImportInputZ.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: "脚本参数无效，最多20000字纯文本" },
      { status: 400 }
    );
  if (!checkDramaScriptWorldviewSafety(parsed.data.sourceText).safe)
    return NextResponse.json(
      { error: "脚本内容不符合安全规范" },
      { status: 400 }
    );
  const config = await getUserLLMConfig(userId);
  if (!config)
    return NextResponse.json({ error: "请先配置文字模型" }, { status: 400 });
  const { reuseProducerTask: _, ...input } = parsed.data;
  const inputFingerprint = stableHash({ ...input, analysisVersion: 3 });
  const { task, reused, draftText } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`script-import:${id}`},0))`;
    const existing = await tx.generationTask.findFirst({
      where: {
        projectId: id,
        type: "SCRIPT_PARSE",
        status: { in: ["PENDING", "PROCESSING", "COMPLETED"] },
        AND: [
          { input: { path: ["kind"], equals: "producer_script_import" } },
          { input: { path: ["userId"], equals: userId } },
          { input: { path: ["inputFingerprint"], equals: inputFingerprint } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    const previousReview = (
      existing?.output as {
        importAnalysis?: {
          review?: { status?: string; rejectedDraft?: string };
        };
      } | null
    )?.importAnalysis?.review;
    if (existing && previousReview?.status !== "needs_review") {
      const scriptId = (existing.output as { scriptId?: string } | null)
        ?.scriptId;
      if (
        existing.status !== "COMPLETED" ||
        (scriptId &&
          (await tx.shortDramaScript.findFirst({
            where: { id: scriptId, projectId: id },
            select: { id: true },
          })))
      )
        return { task: existing, reused: true, draftText: undefined };
    }
    return {
      task: await tx.generationTask.create({
        data: {
          projectId: id,
          type: "SCRIPT_PARSE",
          status: "PROCESSING",
          startedAt: new Date(),
          input: {
            kind: "producer_script_import",
            userId,
            inputFingerprint,
            ...input,
          },
        },
      }),
      reused: false,
      draftText: previousReview?.rejectedDraft,
    };
  });
  if (!reused)
    void (async () => {
      try {
        const artifact = await importProducerScript(input, config, {
          draftText,
        });
        await prisma.$transaction(async (tx) => {
          // 原文与分析稿在同一事务落库，失败不出现半份“已导入”结果。
          const created = await tx.shortDramaScript.create({
            data: {
              projectId: id,
              filmTitle: artifact.filmTitle,
              genre: artifact.genre,
              durationSec: artifact.durationSec,
              aspectRatio: artifact.aspectRatio,
              style: artifact.style,
              protagonist: artifact.protagonist,
              worldview: artifact.worldview,
              scriptDoc: JSON.parse(JSON.stringify(artifact)),
            },
          });
          await tx.generationTask.update({
            where: { id: task.id },
            data: {
              status: "COMPLETED",
              output: {
                scriptId: created.id,
                ...JSON.parse(JSON.stringify(artifact)),
              },
              completedAt: new Date(),
            },
          });
        });
      } catch (error) {
        await prisma.generationTask.update({
          where: { id: task.id },
          data: {
            status: "FAILED",
            error:
              error instanceof Error
                ? error.message.slice(0, 1200)
                : "脚本分析失败，请核对原稿后重试",
            completedAt: new Date(),
          },
        });
      }
    })().catch(() => {});
  return NextResponse.json({ taskId: task.id, status: task.status, reused });
}
