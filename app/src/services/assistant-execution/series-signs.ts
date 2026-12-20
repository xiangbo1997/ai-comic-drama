import type { ContinuityScene } from "@/services/continuity-check";

// 只跟踪场记逐镜明确延续的固定标识。跳过没有起画图的切镜时，不能连带推断人物站位。
export function fixedSignPairs<T extends ContinuityScene>(scenes: T[]) {
  const extra: { prev: T; next: T; sign: string }[] = [];
  const anchors = new Map<string, { scene: T; index: number }>();
  for (const [index, scene] of scenes.entries()) {
    if (
      !scene.locationKey ||
      scene.locationKey !== scenes[index - 1]?.locationKey
    )
      anchors.clear();
    if (!scene.locationKey) continue;
    const signs = new Set(
      Array.from(
        (scene.description ?? "").matchAll(
          /(?:贴|挂|保留)[^「。\n]{0,8}「([^」\n]{1,48})」/gu
        ),
        (m) => m[1]
      )
    );
    for (const key of anchors.keys()) if (!signs.has(key)) anchors.delete(key);
    if (!scene.imageUrl) continue;
    for (const sign of signs) {
      const anchor = anchors.get(sign);
      if (!anchor) anchors.set(sign, { scene, index });
      else if (anchor.index + 1 < index)
        extra.push({ prev: anchor.scene, next: scene, sign });
    }
  }
  return extra;
}
