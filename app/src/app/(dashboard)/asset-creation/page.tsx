import { AssetCreationWorkspace } from "@/components/assets/AssetCreationWorkspace";
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function AssetCreationPage({
  searchParams,
}: {
  searchParams: Promise<{
    projectId?: string;
    scope?: string;
    version?: string;
    episodeId?: string;
    kind?: string;
    assetId?: string;
  }>;
}) {
  const [session, { projectId, scope, version, episodeId, kind, assetId }] =
    await Promise.all([auth(), searchParams]);
  if (!session?.user?.id) redirect("/login?callbackUrl=%2Fasset-creation");
  return (
    <AssetCreationWorkspace
      userId={session.user.id}
      initialProjectId={projectId ?? scope?.match(/^project:([\w-]+)$/u)?.[1]}
      initialScope={scope}
      initialVersion={
        version && /^[1-9]\d*$/u.test(version) ? version : undefined
      }
      initialEpisodeId={episodeId}
      initialKind={kind}
      initialAssetId={assetId}
    />
  );
}
