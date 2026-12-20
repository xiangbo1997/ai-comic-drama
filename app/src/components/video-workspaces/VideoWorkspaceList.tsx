import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  EPISODE_BOARD_PREFIX,
  videoWorkspaceModules,
  videoGenerationHref,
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
    where: {
      userId: session.user.id,
      ...(kind === "video-generation"
        ? {
            OR: [
              { id: { startsWith: workspace.prefix } },
              // 兼容历史项目。旧版生成结果保存在 Scene，项目 ID 不带
              // video-generation- 前缀，但仍应从视频生成入口可见。
              {
                scenes: {
                  some: {
                    OR: [
                      { imageUrl: { not: null } },
                      { videoUrl: { not: null } },
                      { audioUrl: { not: null } },
                    ],
                  },
                },
              },
            ],
          }
        : { id: { startsWith: workspace.prefix } }),
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      _count: { select: { scenes: true } },
    },
  });

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{workspace.title}</h1>
        <Link className="text-primary text-sm underline" href="/projects">
          历史项目
        </Link>
      </header>
      {kind === "video-generation" && (
        <section className="bg-card flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
          <div className="space-y-1">
            <h2 className="font-semibold">整集生产工作台</h2>
            <p className="text-muted-foreground text-sm">
              在时间分镜中选择一集，点击「进入本集制作」。已有画板也能切换到整集制作。
            </p>
          </div>
          <Link
            href="/storyboards"
            className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-medium"
          >
            选择本集分镜
          </Link>
        </section>
      )}
      <CreateVideoWorkspace kind={kind} />
      {projects.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {projects.map(({ id, title, _count }) => (
            <li key={id}>
              <Link
                href={
                  kind === "video-generation"
                    ? videoGenerationHref(id)
                    : `/${kind}/${encodeURIComponent(id)}`
                }
                className="bg-card hover:bg-secondary block rounded-lg border p-4 break-words"
              >
                {id.startsWith(EPISODE_BOARD_PREFIX) && (
                  <span className="text-primary mb-1 block text-xs">
                    整集制作
                  </span>
                )}
                {kind === "video-generation" &&
                  !id.startsWith(workspace.prefix) && (
                    <span className="text-muted-foreground mb-1 block text-xs">
                      历史项目 · {_count.scenes} 个分镜
                    </span>
                  )}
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
