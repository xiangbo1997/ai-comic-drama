import { notFound, redirect } from "next/navigation";
import { VideoBoardWorkspace } from "@/components/video-board/VideoBoardWorkspace";
import { videoBoardHref } from "@/lib/video-page";
import { videoWorkspaceModules } from "@/lib/video-workspaces";
import { auth } from "@/lib/auth";
import { projectHome } from "@/services/project-home";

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
  // 没有前缀的旧项目，有画板才在这里打开，否则会看到空画板。
  if (!id.startsWith(videoWorkspaceModules["video-generation"].prefix)) {
    const user = (await auth())?.user;
    const home = user?.id && (await projectHome(user.id, id));
    if (!home) notFound();
    if (home !== videoBoardHref(id))
      redirect(home === "scenes" ? `/editor/${encodeURIComponent(id)}` : home);
  }
  return (
    <VideoBoardWorkspace
      key={`${id}:${text(clip)}:${text(tool)}`}
      projectId={id}
      clip={Number(text(clip)) || undefined}
      tool={text(tool)}
    />
  );
}
