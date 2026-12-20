import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ScreenplaySeriesWorkspace } from "@/components/screenplay/ScreenplaySeriesWorkspace";

export default async function ScreenplaySeriesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, session] = await Promise.all([params, auth()]);
  if (!session?.user?.id || session.user.status === "BANNED")
    redirect("/login");
  return (
    <ScreenplaySeriesWorkspace
      key={session.user.id + ":" + id}
      workspaceId={id}
      accountId={session.user.id}
    />
  );
}
