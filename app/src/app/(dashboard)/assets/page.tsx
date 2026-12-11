import { AssetsWorkspace } from "@/components/assets/AssetsWorkspace";
import { AssetSetsLibrary } from "@/components/assets/AssetSetsLibrary";

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{
    assetId?: string;
    variant?: string;
    action?: string;
    projectId?: string;
    set?: string;
  }>;
}) {
  const params = await searchParams;
  if (!params.assetId)
    return <AssetSetsLibrary key={params.set} initialSet={params.set} />;
  return (
    <AssetsWorkspace
      initialAction={params.action}
      initialVariantId={params.variant}
      initialAssetId={params.assetId}
      initialProjectId={params.projectId}
      initialKind="character"
    />
  );
}
