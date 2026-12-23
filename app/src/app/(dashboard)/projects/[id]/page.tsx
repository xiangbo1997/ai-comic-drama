import { ProjectOverviewPanel } from "@/components/project-overview/ProjectOverviewPanel";

export default async function ProjectOverviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ProjectOverviewPanel projectId={id} />;
}
