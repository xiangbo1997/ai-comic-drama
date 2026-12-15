import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  videoWorkspaceModules,
  type VideoWorkspaceKind,
} from "@/lib/video-workspaces";
import { CreateVideoWorkspace } from "./CreateVideoWorkspace";

export async function VideoWorkspaceList({
  kind,
}: {
  kind: VideoWorkspaceKind;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const workspace = videoWorkspaceModules[kind];
  const projects = await prisma.project.findMany({
    where: { userId: session.user.id, id: { startsWith: workspace.prefix } },
    orderBy: { createdAt: "desc" },
    select: { id: true, title: true },
  });

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{workspace.title}</h1>
        <Link className="text-primary text-sm underline" href="/projects">
          历史项目
        </Link>
      </header>
      <CreateVideoWorkspace kind={kind} />
      {projects.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {projects.map(({ id, title }) => (
            <li key={id}>
              <Link
                href={`/${kind}/${encodeURIComponent(id)}`}
                className="bg-card hover:bg-secondary block rounded-lg border p-4 break-words"
              >
                {title}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">
          尚未创建{workspace.item}。
        </p>
      )}
    </main>
  );
}
