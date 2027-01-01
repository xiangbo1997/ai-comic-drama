import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";

/**
 * 同一部作品固定用一个 Muse 账号，换账号会变声。
 * 系列取最早一集，单集转成系列后标记不变。只送摘要，不把作品编号交给网关。
 */
export async function museAffinityKey(
  projectId?: string | null
): Promise<string | undefined> {
  if (!projectId) return;
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      series: {
        select: {
          projects: {
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: 1,
            select: { id: true },
          },
        },
      },
    },
  });
  const work = project?.series?.projects[0]?.id ?? projectId;
  return (
    "comic-" + createHash("sha256").update(work).digest("hex").slice(0, 40)
  );
}
