import { AssetCreationWorkspace } from "@/components/assets/AssetCreationWorkspace";
import { assetsHref } from "@/lib/assets/library";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";

export default async function AssetCreationPage({
  searchParams,
}: {
  searchParams: Promise<{
    kind?: string;
    assetId?: string;
    storyboard?: string;
    from?: string;
  }>;
}) {
  const [session, { kind, assetId, storyboard, from }] = await Promise.all([
    auth(),
    searchParams,
  ]);
  if (!session?.user?.id)
    redirect(
      `/login?callbackUrl=${encodeURIComponent(storyboard ? `/asset-creation?${new URLSearchParams({ storyboard })}` : "/asset-creation")}`
    );
  // 旧地址。有剧本的去素材页，只有分镜文件的留在这里找素材。
  if (assetId)
    redirect(`/assets?${new URLSearchParams({ tab: "all", assetId })}`);
  const revisionId =
    typeof storyboard === "string" &&
    /^script-(.+)$/u.exec(
      new URLSearchParams(storyboard).get("board") ?? ""
    )?.[1];
  const artifact =
    revisionId &&
    (await prisma.writingArtifact.findFirst({
      where: {
        revisions: { some: { id: revisionId } },
        workspace: { userId: session.user.id, deletedAt: null },
      },
      select: { workspaceId: true, unitKey: true },
    }));
  const unit =
    artifact &&
    (await prisma.writingUnit.findFirst({
      where: { workspaceId: artifact.workspaceId, key: artifact.unitKey },
      select: { order: true },
    }));
  if (artifact && unit)
    redirect(assetsHref({ work: artifact.workspaceId, episode: unit.order }));
  if (!storyboard && !from) redirect("/assets");
  return (
    <AssetCreationWorkspace
      userId={session.user.id}
      initialKind={kind}
      initialStoryboard={
        typeof storyboard === "string" ? storyboard : undefined
      }
    />
  );
}
