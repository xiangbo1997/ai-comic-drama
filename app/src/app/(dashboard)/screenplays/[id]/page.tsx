import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { WritingWorkspace } from "@/components/screenplay/WritingWorkspace";

export default async function ScreenplayPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, session] = await Promise.all([params, auth()]);
  if (!session?.user?.id || session.user.status === "BANNED")
    redirect("/login");
  return (
    <WritingWorkspace
      key={`${session.user.id}:${id}`}
      id={id}
      accountId={session.user.id}
    />
  );
}
