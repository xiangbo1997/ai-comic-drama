import { AssetCreationWorkspace } from "@/components/assets/AssetCreationWorkspace";
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function AssetCreationPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; assetId?: string }>;
}) {
  const [session, { kind, assetId }] = await Promise.all([
    auth(),
    searchParams,
  ]);
  if (!session?.user?.id) redirect("/login?callbackUrl=%2Fasset-creation");
  return (
    <AssetCreationWorkspace
      userId={session.user.id}
      initialKind={kind}
      initialAssetId={assetId}
    />
  );
}
