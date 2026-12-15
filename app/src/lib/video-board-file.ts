import type { TimedDocument } from "@/lib/timed-storyboard";
import type { VideoBoardCard, VideoBoardDocument } from "@/lib/video-board";

export function storyboardVideoCards(
  document: TimedDocument,
  defaults: VideoBoardDocument["defaults"]
): VideoBoardCard[] {
  const cards: VideoBoardCard[] = [];
  for (const board of document.boards) {
    for (const scene of board.scenes) {
      for (const segment of scene.segments) {
        const shotLines = segment.shots.map((shot, index) => {
          const start = (shot.startMs - segment.startMs) / 1000;
          const end = (shot.endMs - segment.startMs) / 1000;
          return [
            `镜头 ${index + 1}（${start}–${end}秒）`,
            shot.visual,
            shot.action,
            [shot.shotSize, shot.camera, shot.lighting]
              .filter(Boolean)
              .join("，"),
            shot.dialogue &&
              [shot.speaker, shot.dialogue].filter(Boolean).join("："),
            shot.sound,
            shot.continuity,
          ]
            .filter(Boolean)
            .join("\n");
        });
        const prompt = [
          scene.location,
          scene.characters.join("、"),
          scene.props.join("、"),
          scene.anchor,
          scene.opening,
          segment.blocking,
          ...shotLines,
        ]
          .filter(Boolean)
          .join("\n\n");
        if (prompt.length > 48_000)
          throw new Error(
            "分镜中有制作段超过单张卡片的提示词长度，请拆分制作段后重新导出。"
          );
        const duration = Math.max(
          1,
          Math.ceil((segment.endMs - segment.startMs) / 1000)
        );
        if (duration > 60)
          throw new Error("分镜中有制作段超过 60 秒，请拆分制作段后重新导出。");
        cards.push({
          ...defaults,
          id: crypto.randomUUID(),
          title: `${board.title.slice(0, 120)} · ${cards.length + 1}`,
          prompt,
          duration,
          aspectRatio:
            segment.shots.find((shot) => shot.generation)?.generation?.aspect ??
            defaults.aspectRatio,
          references: [],
          sourceSceneIds: [],
        });
        if (cards.length > 100)
          throw new Error("分镜文件超过 100 个制作段，请分集导出再导入。");
      }
    }
  }
  return cards;
}
