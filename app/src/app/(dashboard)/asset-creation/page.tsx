import { AssetCreationWorkspace } from "@/components/assets/AssetCreationWorkspace";
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function AssetCreationPage({
  searchParams,
}: {
  searchParams: Promise<{
    kind?: string;
    assetId?: string;
    storyboard?: string;
  }>;
}) {
  const [session, { kind, assetId, storyboard }] = await Promise.all([
    auth(),
    searchParams,
  ]);
  if (!session?.user?.id)
    redirect(
      `/login?callbackUrl=${encodeURIComponent(storyboard ? `/asset-creation?${new URLSearchParams({ storyboard })}` : "/asset-creation")}`
    );
  return (
    <AssetCreationWorkspace
      userId={session.user.id}
      initialKind={kind}
      initialAssetId={assetId}
      initialStoryboard={
        typeof storyboard === "string" ? storyboard : undefined
      }
    />
  );
}
