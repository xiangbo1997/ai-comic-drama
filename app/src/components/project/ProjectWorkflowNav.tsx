import Link from "next/link";

export function projectWorkflowLinks(projectId: string) {
  const id = encodeURIComponent(projectId);
  return [
    { key: "writing", label: "剧本撰写", href: `/screenplays?project=${id}` },
    {
      key: "storyboard",
      label: "时间分镜",
      href: `/storyboards?project=${id}`,
    },
    { key: "assets", label: "项目资产", href: `/assets/project/${id}` },
    { key: "video-edit", label: "视频编辑", href: `/editor/${id}/video-edit` },
  ] as const;
}

type Workspace = ReturnType<typeof projectWorkflowLinks>[number]["key"];

export function ProjectWorkflowNav({
  projectId,
  active,
}: {
  projectId: string;
  active: Workspace;
}) {
  return (
    <nav
      aria-label="项目工作区"
      className="border-border bg-background flex flex-wrap gap-x-2 gap-y-1 border-b px-4 py-2"
    >
      {projectWorkflowLinks(projectId).map(({ key, label, href }) => (
        <Link
          key={key}
          href={href}
          prefetch={false}
          aria-current={active === key ? "page" : undefined}
          className={
            active === key
              ? "bg-primary text-primary-foreground inline-flex min-h-10 items-center rounded-md px-3 text-sm font-medium"
              : "text-muted-foreground hover:bg-secondary inline-flex min-h-10 items-center rounded-md px-3 text-sm font-medium"
          }
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
