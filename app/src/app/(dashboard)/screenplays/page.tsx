import { WritingList } from "@/components/screenplay/WritingList";
import { auth } from "@/lib/auth";
import { notFound, redirect } from "next/navigation";
import { readProjectWritingEntry } from "@/services/screenplay/project-entry";

export default async function ScreenplaysPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string | string[] }>;
}) {
  const { project } = await searchParams;
  if (typeof project === "string" && project) {
    const session = await auth();
    if (!session?.user?.id || session.user.status === "BANNED")
      redirect("/login");
    const entry = await readProjectWritingEntry(session.user.id, project);
    if (!entry) notFound();
    const query = new URLSearchParams({ project });
    if (entry.unitKey) {
      query.set("stage", "script");
      query.set("unit", entry.unitKey);
    }
    const target = entry.workspaceId
      ? encodeURIComponent(entry.workspaceId)
      : "new";
    redirect(`/screenplays/${target}?${query}`);
  }
  return <WritingList />;
}
