import { redirect } from "next/navigation";
import { NewWritingWorkspace } from "@/components/screenplay/NewWritingWorkspace";
import { auth } from "@/lib/auth";

export default async function NewScreenplayPage() {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    redirect("/login");
  return (
    <NewWritingWorkspace key={session.user.id} accountId={session.user.id} />
  );
}
