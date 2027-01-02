import { editPageHref } from "@/lib/edit-page";
import { prisma } from "@/lib/prisma";
import { videoBoardHref } from "@/lib/video-page";
import { videoWorkspaceModules } from "@/lib/video-workspaces";

/**
 * 旧地址打开一个项目时该去哪一页（文档 03“旧地址”）。
 * 返回 "scenes" 表示镜头存在 Scene 里，只能用旧编辑器打开。
 */
export async function projectHome(userId: string, id: string, legacy = false) {
  const [project] = await prisma.$queryRaw<
    { scenes: boolean; cards: number }[]
  >`SELECT EXISTS(SELECT 1 FROM "Scene" s WHERE s."projectId"=p.id) AS scenes,
      COALESCE(jsonb_array_length(b.document->'cards'),0)::int AS cards
    FROM "Project" p LEFT JOIN "VideoBoard" b ON b."projectId"=p.id
    WHERE p.id=${id} AND p."userId"=${userId}`;
  if (!project) return;
  if (id.startsWith(videoWorkspaceModules["video-edit"].prefix))
    return editPageHref(id);
  if (id.startsWith(videoWorkspaceModules["video-generation"].prefix))
    return videoBoardHref(id);
  return project.cards && !(legacy && project.scenes)
    ? videoBoardHref(id)
    : "scenes";
}
