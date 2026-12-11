import { ScriptIntakeWorkspace } from "@/components/assets/ScriptIntakeWorkspace";

export default async function ImportScriptAssetsPage({
  searchParams,
}: {
  searchParams: Promise<{
    projectId?: string;
    task?: string;
    workspaceProjectId?: string;
  }>;
}) {
  const { projectId, task, workspaceProjectId } = await searchParams;
  return (
    <ScriptIntakeWorkspace
      initialProjectId={projectId}
      initialTaskId={task}
      workspaceProjectId={workspaceProjectId}
    />
  );
}
