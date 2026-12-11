import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ASSET_LIBRARIES } from "@/lib/assets/library";
import { AssetsWorkspace } from "@/components/assets/AssetsWorkspace";
import { ProjectWorkflowNav } from "@/components/project/ProjectWorkflowNav";
import { ProjectCharacters } from "@/components/assets/ProjectCharacters";

export default async function ProjectAssetsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kind?: string; assetId?: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  if (!session?.user?.id) notFound();
  const project = await prisma.project.findFirst({
    where: { id, userId: session.user.id },
    select: { id: true, title: true },
  });
  if (!project) notFound();
  const { assetId, kind } = await searchParams;
  const asset =
    assetId &&
    (await prisma.libraryAsset.findFirst({
      where: {
        id: assetId,
        userId: session.user.id,
        deletedAt: null,
        projectId: project.id,
      },
      select: { id: true, kind: true },
    }));
  return (
    <>
      <ProjectWorkflowNav projectId={project.id} active="assets" />
      <div className="mx-auto w-full max-w-7xl px-4 pt-4 sm:px-6">
        <ProjectCharacters projectId={project.id} />
      </div>
      <AssetsWorkspace
        projectWorkspace={project}
        initialKind={
          ASSET_LIBRARIES.find(
            (item) => item.kind === (asset ? asset.kind : kind)
          )?.kind ?? "character"
        }
        initialAssetId={asset ? asset.id : undefined}
      />
    </>
  );
}
