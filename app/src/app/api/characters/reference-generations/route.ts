import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import { NextResponse } from "next/server";

const log = createLogger("api:characters:reference-generations");

/** 从持久任务恢复未选候选/在途生成；只读，不重新生图或扣费。 */
export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "请先登录" }, { status: 401, headers });
    }
    const tasks = await prisma.generationTask.findMany({
      where: {
        type: "IMAGE_GENERATE",
        status: { in: ["PROCESSING", "COMPLETED"] },
        AND: [
          { input: { path: ["kind"], equals: "character_reference" } },
          { input: { path: ["userId"], equals: session.user.id } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, status: true, input: true, output: true },
    });
    const characterIds = tasks.flatMap((task) => {
      const input = task.input as { characterId?: unknown } | null;
      return typeof input?.characterId === "string" ? [input.characterId] : [];
    });
    if (characterIds.length === 0) {
      return NextResponse.json({ tasks: [] }, { headers });
    }
    const characters = await prisma.character.findMany({
      where: { id: { in: characterIds }, userId: session.user.id },
      select: {
        id: true,
        referenceImages: true,
        canonicalImageUrl: true,
        referenceAssets: { select: { url: true } },
      },
    });
    const imagesByCharacter = new Map(
      characters.map((c) => [
        c.id,
        [
          ...c.referenceImages,
          ...(c.canonicalImageUrl ? [c.canonicalImageUrl] : []),
          // 已选图有资产记录；从轮播移除后也不能被当作未保存单图重新入库。
          ...(c.referenceAssets ?? []).map((asset) => asset.url),
        ],
      ])
    );
    const recoverable = tasks.flatMap((task) => {
      const input = task.input as { characterId?: string } | null;
      const characterId = input?.characterId;
      const images = characterId && imagesByCharacter.get(characterId);
      if (!characterId || !images) return [];
      if (task.status === "COMPLETED") {
        const output = task.output as { candidates?: unknown } | null;
        const urls = Array.isArray(output?.candidates)
          ? output.candidates.flatMap(
              (candidate: { imageUrl?: unknown } | null) =>
                typeof candidate?.imageUrl === "string"
                  ? [candidate.imageUrl]
                  : []
            )
          : [];
        // 一个批次选中任意一张即已完成选图，不能在每次刷新时反复弹出。
        if (urls.length === 0 || urls.some((url) => images.includes(url)))
          return [];
      }
      return [{ taskId: task.id, characterId }];
    });
    return NextResponse.json({ tasks: recoverable }, { headers });
  } catch (error) {
    log.error("Recover reference generations failed:", error);
    return NextResponse.json(
      { error: "恢复生成记录失败，请稍后重试" },
      { status: 500, headers }
    );
  }
}
