import CharacterLibrary from "../../characters/CharacterLibrary";
import { notFound } from "next/navigation";
import { AssetsWorkspace } from "@/components/assets/AssetsWorkspace";
import { ASSET_LIBRARIES } from "@/lib/assets/library";

export default async function AssetLibraryPage({
  params,
  searchParams,
}: {
  params: Promise<{ library: string }>;
  searchParams: Promise<{
    assetId?: string;
    variant?: string;
    action?: string;
    projectId?: string;
    q?: string;
    view?: string;
  }>;
}) {
  const { library } = await params;
  const kind = ASSET_LIBRARIES.find((entry) => entry.slug === library)?.kind;
  if (!kind) notFound();
  const query = await searchParams;
  if (kind === "character" && !query.assetId && query.view !== "looks") {
    return (
      <CharacterLibrary
        initialSearch={query.q}
        initialProjectId={query.projectId}
      />
    );
  }
  return (
    <AssetsWorkspace
      key={kind}
      initialKind={kind}
      initialAction={query.action}
      initialVariantId={query.variant}
      initialAssetId={query.assetId}
      initialProjectId={query.projectId}
      initialSearch={query.q}
    />
  );
}
