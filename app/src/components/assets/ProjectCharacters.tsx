"use client";

import { CharacterManagerDialog } from "@/app/(dashboard)/editor/[id]/components/CharacterManagerDialog";
import { useEditorProject } from "@/app/(dashboard)/editor/[id]/hooks/use-editor-project";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";

export function ProjectCharacters({ projectId }: { projectId: string }) {
  const editor = useEditorProject(projectId);
  const toast = useToast();
  const characters = editor.project?.characters ?? [];

  return (
    <section
      aria-label="项目角色"
      className="border-border space-y-2 rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">项目角色</h2>
        <Button
          variant="outline"
          disabled={!editor.project}
          onClick={() => editor.setShowCharacterManager(true)}
        >
          管理项目角色
        </Button>
      </div>
      {editor.isLoading && (
        <p role="status" className="text-muted-foreground text-sm">
          正在读取项目角色…
        </p>
      )}
      {editor.error && (
        <p role="alert" className="text-sm">
          无法读取项目角色，请刷新后重试。
        </p>
      )}
      {editor.project && (
        <p className="text-muted-foreground text-sm">
          {characters.map(({ character }) => character.name).join("、") ||
            "尚未关联项目角色"}
        </p>
      )}
      <CharacterManagerDialog
        isOpen={editor.showCharacterManager}
        allCharacters={editor.allCharacters}
        selectedCharacterIds={editor.selectedCharacterIds}
        isSaving={editor.updateCharactersMutation.isPending}
        isLoading={editor.characterQuery.isLoading}
        loadError={editor.characterQuery.error ? "无法读取角色库" : undefined}
        onRetry={() => void editor.characterQuery.refetch()}
        onToggleCharacter={(id) => {
          const next = new Set(editor.selectedCharacterIds);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          editor.setSelectedCharacterIds(next);
        }}
        onSave={() =>
          editor.updateCharactersMutation.mutate(
            [...editor.selectedCharacterIds],
            {
              onSuccess: () => toast.success("项目角色已保存"),
              onError: () => toast.error("项目角色保存失败，请重试"),
            }
          )
        }
        onClose={() => {
          if (!editor.updateCharactersMutation.isPending)
            editor.setShowCharacterManager(false);
        }}
      />
    </section>
  );
}
