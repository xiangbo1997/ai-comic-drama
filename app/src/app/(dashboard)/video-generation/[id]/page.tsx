import { notFound } from "next/navigation";
import { VideoBoardWorkspace } from "@/components/video-board/VideoBoardWorkspace";
import { videoWorkspaceModules } from "@/lib/video-workspaces";

export default async function VideoGenerationWorkspace({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** 从对话里点过来时，直接打开说的那一段和那项功能。 */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, { clip, tool }] = await Promise.all([params, searchParams]);
  const text = (value?: string | string[]) =>
    typeof value === "string" ? value : undefined;
  if (!id.startsWith(videoWorkspaceModules["video-generation"].prefix))
    notFound();
  return (
    <VideoBoardWorkspace
      key={`${id}:${text(clip)}:${text(tool)}`}
      projectId={id}
      clip={Number(text(clip)) || undefined}
      tool={text(tool)}
    />
  );
}
