import { notFound, redirect } from "next/navigation";
import { NewWritingWorkspace } from "@/components/screenplay/NewWritingWorkspace";
import { auth } from "@/lib/auth";
import { readProjectWritingEntry } from "@/services/screenplay/project-entry";

export default async function NewScreenplayPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const [session, { project }] = await Promise.all([auth(), searchParams]);
  if (!session?.user?.id || session.user.status === "BANNED")
    redirect("/login");
  const entry = project
    ? await readProjectWritingEntry(session.user.id, project)
    : null;
  if (project && !entry) notFound();
  if (entry?.workspaceId)
    redirect(`/screenplays?project=${encodeURIComponent(entry.project.id)}`);
  return (
    <NewWritingWorkspace
      key={`${session.user.id}:${entry?.project.id ?? ""}`}
      accountId={session.user.id}
      project={
        entry ? { id: entry.project.id, title: entry.project.title } : undefined
      }
    />
  );
}
