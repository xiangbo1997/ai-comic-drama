import { notFound } from "next/navigation";
import { VideoBoardWorkspace } from "@/components/video-board/VideoBoardWorkspace";
import { videoWorkspaceModules } from "@/lib/video-workspaces";

export default async function VideoGenerationWorkspace({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!id.startsWith(videoWorkspaceModules["video-generation"].prefix))
    notFound();
  return <VideoBoardWorkspace key={id} projectId={id} />;
}
