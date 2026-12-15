import { notFound } from "next/navigation";
import { videoWorkspaceModules } from "@/lib/video-workspaces";
import { VideoEditWorkspace } from "../../editor/[id]/video-edit/workspace";

export default async function VideoEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!id.startsWith(videoWorkspaceModules["video-edit"].prefix)) notFound();
  return <VideoEditWorkspace key={id} projectId={id} />;
}
