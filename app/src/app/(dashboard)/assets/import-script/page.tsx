import { ScriptIntakeWorkspace } from "@/components/assets/ScriptIntakeWorkspace";

export default async function ImportScriptAssetsPage({
  searchParams,
}: {
  searchParams: Promise<{
    task?: string;
    workspaceProjectId?: string;
  }>;
}) {
  const { task, workspaceProjectId } = await searchParams;
  return (
    <ScriptIntakeWorkspace
      initialTaskId={task}
      workspaceProjectId={workspaceProjectId}
    />
  );
}
