import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { CreationAgentWorkspace } from "@/components/creation-agent/CreationAgentWorkspace";

export default async function CreationAgentPage() {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    redirect("/login?callbackUrl=/creation-agent");
  return <CreationAgentWorkspace accountId={session.user.id} />;
}
