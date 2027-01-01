import CharacterLibrary from "../../characters/CharacterLibrary";
import { notFound, redirect } from "next/navigation";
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
  const { assetId, projectId, variant, action, q } = await searchParams;
  // 带着作品来挑旧角色的，仍在原来的页面里加入作品。
  if (kind === "character" && projectId && !assetId)
    return <CharacterLibrary initialSearch={q} initialProjectId={projectId} />;
  const query = new URLSearchParams(
    Object.entries(
      assetId
        ? { tab: "all", assetId, variant, action }
        : { tab: "all", kind, q }
    ).filter((entry): entry is [string, string] => !!entry[1])
  );
  redirect(`/assets?${query}`);
}
