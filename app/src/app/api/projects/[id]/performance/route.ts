import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import {
  performanceInputSchema,
  readPerformanceReviews,
  reviewPerformance,
} from "@/lib/performance-review";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<Record<string, string>> }
) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const project = await prisma.project.findFirst({
    where: { id, userId: session.user.id },
    select: { generationParams: true, updatedAt: true },
  });
  if (!project)
    return NextResponse.json({ error: "作品不存在" }, { status: 404 });
  return NextResponse.json({
    baseVersion: project.updatedAt.toISOString(),
    reviews: readPerformanceReviews(project.generationParams),
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<Record<string, string>> }
) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const parsed = performanceInputSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return NextResponse.json(
      {
        error:
          parsed.error.issues.find(({ code }) => code === "custom")?.message ??
          "填写的数据超出范围，请检查后重试",
      },
      { status: 400 }
    );
  const result = await prisma.$transaction(async (tx) => {
    const project = await tx.project.findFirst({
      where: { id, userId: session.user.id },
      select: { generationParams: true, updatedAt: true },
    });
    if (!project) return null;
    const current = (project.generationParams ?? {}) as Record<string, unknown>;
    const baseVersion = project.updatedAt.toISOString();
    const saved = readPerformanceReviews(current);
    const next = reviewPerformance(parsed.data, saved, {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      baseVersion,
    });
    const history = [...saved, next].slice(-30);
    await tx.project.update({
      where: { id },
      data: {
        generationParams: {
          ...current,
          performanceReviews: history,
        } as never,
      },
    });
    return next;
  });
  if (!result)
    return NextResponse.json({ error: "作品不存在" }, { status: 404 });
  return NextResponse.json({ review: result });
}
