/** 出片与预览共用素材策略；仅改变本次读到的视图，不删除原视频资产。 */
export type RenderStrategy = "full" | "hybrid" | "motion";

interface SceneVisual {
  imageUrl?: string | null;
  videoUrl?: string | null;
}

export function selectSceneVisuals<T extends SceneVisual>(
  scenes: readonly T[],
  renderStrategy?: string
): T[] {
  return scenes.map((scene) =>
    renderStrategy === "motion" ||
    (scene.imageUrl?.startsWith("/api/asset-renders/") &&
      !scene.videoUrl?.startsWith("/api/asset-renders/"))
      ? { ...scene, videoUrl: null }
      : scene
  );
}

export function missingMotionImages<T extends SceneVisual>(
  scenes: readonly T[],
  renderStrategy?: string
): T[] {
  return renderStrategy === "motion"
    ? scenes.filter((scene) => !scene.imageUrl?.trim())
    : [];
}
