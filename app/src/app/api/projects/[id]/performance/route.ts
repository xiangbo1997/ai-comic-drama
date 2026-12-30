import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const point = z.object({
  second: z.number().int().min(0).max(3600),
  percent: z.number().min(0).max(100),
});
const bodySchema = z
  .object({
    episode: z.number().int().min(1).max(300).optional(),
    points: z.array(point).min(2).max(120),
    completedPercent: z.number().min(0).max(100).optional(),
    change: z.string().trim().max(500).optional(),
  })
  .strict();

type PerformanceReview = {
  id: string;
  episode?: number;
  points: z.infer<typeof point>[];
  completedPercent?: number;
  biggestDrop: { from: number; to: number; loss: number } | null;
  recommendation: string;
  change?: string;
  createdAt: string;
  baseVersion: string;
};

function review(input: z.infer<typeof bodySchema>, baseVersion: string) {
  const points = [...input.points].sort((a, b) => a.second - b.second);
  let biggestDrop: PerformanceReview["biggestDrop"] = null;
  for (let i = 1; i < points.length; i++) {
    const loss = points[i - 1].percent - points[i].percent;
    if (loss > 0 && (!biggestDrop || loss > biggestDrop.loss))
      biggestDrop = {
        from: points[i - 1].second,
        to: points[i].second,
        loss,
      };
  }
  const recommendation = biggestDrop
    ? biggestDrop.from <= 5
      ? `最大掉点在前 ${biggestDrop.to} 秒，建议只改开场第一句或第一个动作，再与本版对照。`
      : `最大掉点在 ${biggestDrop.from}–${biggestDrop.to} 秒，建议只改这一段的一个动作或台词，再与本版对照。`
    : "暂未发现明显连续掉点，建议保留本版作为对照，再补充更多时间点。";
  return {
    id: crypto.randomUUID(),
    episode: input.episode,
    points,
    completedPercent: input.completedPercent,
    biggestDrop,
    recommendation,
    ...(input.change ? { change: input.change } : {}),
    createdAt: new Date().toISOString(),
    baseVersion,
  } satisfies PerformanceReview;
}

function records(value: unknown): PerformanceReview[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is PerformanceReview =>
      !!entry &&
      typeof entry === "object" &&
      typeof (entry as { id?: unknown }).id === "string"
  );
}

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
  const generationParams = (project.generationParams ?? {}) as Record<
    string,
    unknown
  >;
  return NextResponse.json({
    baseVersion: project.updatedAt.toISOString(),
    reviews: records(generationParams.performanceReviews),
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
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      { error: "请填写至少两个有效的时间点和留存百分比" },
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
    const next = review(parsed.data, baseVersion);
    const history = [...records(current.performanceReviews), next].slice(-30);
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
