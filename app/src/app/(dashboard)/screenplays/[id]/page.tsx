import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { WritingWorkspace } from "@/components/screenplay/WritingWorkspace";
import { readProjectWritingEntry } from "@/services/screenplay/project-entry";
export default async function ScreenplayPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ project?: string }>;
}) {
  const [{ id }, session, { project }] = await Promise.all([
    params,
    auth(),
    searchParams,
  ]);
  if (!session?.user?.id || session.user.status === "BANNED")
    redirect("/login");
  const entry = project
    ? await readProjectWritingEntry(session.user.id, project)
    : null;
  return (
    <WritingWorkspace
      key={`${session.user.id}:${id}`}
      id={id}
      accountId={session.user.id}
      project={
        entry?.workspaceId === id
          ? {
              id: entry.project.id,
              title: entry.project.title,
              unitKey: entry.unitKey,
            }
          : undefined
      }
    />
  );
}
