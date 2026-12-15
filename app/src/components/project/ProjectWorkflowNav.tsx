import Link from "next/link";

export function projectWorkflowLinks(projectId: string) {
  const id = encodeURIComponent(projectId);
  return [
    {
      key: "writing",
      label: "创作",
      description: "剧本与故事设定",
      step: 1,
      href: `/screenplays?project=${id}`,
    },
    {
      key: "storyboard",
      label: "分镜",
      description: "角色、场景与镜头",
      step: 2,
      href: `/storyboards?project=${id}`,
    },
    {
      key: "video-edit",
      label: "出片",
      description: "合成与导出",
      step: 3,
      href: `/editor/${id}/video-edit`,
    },
    {
      key: "assets",
      label: "素材",
      description: "角色、场景与道具库",
      step: undefined,
      href: `/assets/project/${id}`,
    },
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
      aria-label="制作流程"
      className="border-border bg-background flex items-center gap-2 overflow-x-auto border-b px-4 py-2"
    >
      <span className="text-muted-foreground mr-1 shrink-0 text-xs font-medium">
        制作流程
      </span>
      {projectWorkflowLinks(projectId)
        .filter(({ step }) => step)
        .map(({ key, label, description, step, href }) => (
          <Link
            key={key}
            href={href}
            prefetch={false}
            aria-current={active === key ? "step" : undefined}
            title={description}
            className={
              active === key
                ? "bg-primary text-primary-foreground inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium"
                : "text-muted-foreground hover:bg-secondary inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium"
            }
          >
            <span aria-hidden="true" className="text-xs opacity-70">
              {step}
            </span>
            {label}
          </Link>
        ))}
      <span aria-hidden="true" className="bg-border mx-1 h-5 w-px shrink-0" />
      {projectWorkflowLinks(projectId)
        .filter(({ key }) => key === "assets")
        .map(({ key, label, description, href }) => (
          <Link
            key={key}
            href={href}
            prefetch={false}
            aria-current={active === key ? "page" : undefined}
            title={description}
            className={
              active === key
                ? "bg-secondary text-foreground inline-flex min-h-10 shrink-0 items-center rounded-md px-3 text-sm font-medium"
                : "text-muted-foreground hover:bg-secondary inline-flex min-h-10 shrink-0 items-center rounded-md px-3 text-sm font-medium"
            }
          >
            {label}
          </Link>
        ))}
    </nav>
  );
}
