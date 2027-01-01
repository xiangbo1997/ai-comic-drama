"use client";

import Link from "next/link";
import { DramaScriptPanel } from "@/app/(dashboard)/editor/[id]/components/DramaScriptPanel";
import { useEditorProject } from "@/app/(dashboard)/editor/[id]/hooks/use-editor-project";
import { useToast } from "@/components/ui/toast";

export function ProjectDramaWorkspace({
  projectId,
  mode,
  onApplyAsInput,
}: {
  projectId: string;
  mode: "writing" | "storyboard";
  onApplyAsInput?: (text: string) => void;
}) {
  const editor = useEditorProject(projectId);
  const toast = useToast();
  const { project } = editor;
  if (editor.isLoading) return <p role="status">正在读取项目…</p>;
  if (!project || editor.error)
    return (
      <p role="alert">
        无法读取项目。
        <Link href="/video-generation" className="text-primary hover:underline">
          回到视频页
        </Link>
      </p>
    );

  return (
    <DramaScriptPanel
      key={projectId}
      projectId={projectId}
      project={project}
      mode={mode}
      saveWriting={(dramaWriting) =>
        editor.updateProject({
          generationParams: { ...project.generationParams, dramaWriting },
        })
      }
      onApplyAsInput={onApplyAsInput}
      isApplyingToScenes={editor.applyScenesMutation.isPending}
      onApplyToScenes={
        mode === "storyboard"
          ? async (scenes, sourceText) => {
              const config = project.generationParams;
              const hasMedia = project.scenes.some(
                (scene) => scene.imageUrl || scene.videoUrl || scene.audioUrl
              );
              const hasEdits =
                config?.transitions?.length ||
                config?.stickers?.length ||
                config?.subtitlePositions?.length ||
                config?.subtitleOverrides?.length ||
                config?.sceneEffects?.length;
              if (
                (hasMedia || hasEdits) &&
                !(await toast.confirm(
                  "这会重建项目分镜，现有分镜的图片、视频、配音和剪辑设置会受影响。确定继续？"
                ))
              )
                return;
              try {
                await editor.applyScenesMutation.mutateAsync({
                  scenes,
                  sourceText,
                });
                toast.success("分镜列表已生成，可前往分镜生成");
              } catch (error) {
                toast.error(
                  error instanceof Error
                    ? error.message
                    : "分镜列表保存失败，请重试"
                );
              }
            }
          : undefined
      }
    />
  );
}
