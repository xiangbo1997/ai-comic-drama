import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { EditorSkeleton } from "@/components/ui/query-state";
import { auth } from "@/lib/auth";
import { projectHome } from "@/services/project-home";

/** 旧编辑器只用于镜头存在 Scene 里的项目，其余转到视频页或剪辑页（文档 03）。 */
export default async function EditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, { legacy, workspace: _, ...rest }, session] =
    await Promise.all([params, searchParams, auth()]);
  if (!session?.user?.id || session.user.status === "BANNED")
    redirect("/login");
  const home = await projectHome(session.user.id, id, legacy === "1");
  if (!home) notFound();
  if (home !== "scenes") {
    const query = new URLSearchParams(
      Object.entries(rest).flatMap(([key, value]) =>
        typeof value === "string" ? [[key, value]] : []
      )
    ).toString();
    redirect(home + (query && `?${query}`));
  }
  const { default: LegacyEditor } = await import("./LegacyEditor");
  return (
    <Suspense fallback={<EditorSkeleton />}>
      <LegacyEditor />
    </Suspense>
  );
}
