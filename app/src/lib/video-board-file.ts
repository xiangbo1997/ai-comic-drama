import type { TimedDocument, TimedShot } from "@/lib/timed-storyboard";
import type { VideoBoardCard, VideoBoardDocument } from "@/lib/video-board";
import {
  videoBoardDirectionSchema,
  type VideoBoardShot,
} from "@/lib/video-board-direction";

function directedShot(shot: TimedShot): VideoBoardShot {
  const d = shot.direction;
  const result: VideoBoardShot = {
    seconds: (shot.endMs - shot.startMs) / 1000,
    size: shot.shotSize,
    movement: shot.camera,
    light: shot.lighting,
  };
  if (!d) return result;
  // 只取本镜入画的角色和道具，避免把整场初始状态复制到每个镜头。
  const blocking = d.characters.map(({ name, framing }) => {
    const pose = (state?: TimedShot["stateBefore"]) => {
      const actor = state?.characters.find((item) => item.name === name);
      return (
        actor &&
        [actor.position, actor.facing, actor.gaze, actor.pose].join("，")
      );
    };
    const before = pose(shot.stateBefore);
    const after = pose(shot.stateAfter);
    return [name, framing, before, after && before !== after && `镜末${after}`]
      .filter(Boolean)
      .join(" ");
  });
  const props = d.props.map((name) => {
    const placement = (state?: TimedShot["stateBefore"]) => {
      const item = state?.props.find((prop) => prop.name === name);
      return (
        item &&
        [item.holder && `${item.holder}持有`, item.position, item.state]
          .filter(Boolean)
          .join("，")
      );
    };
    const before = placement(shot.stateBefore);
    const after = placement(shot.stateAfter);
    return [name, before, after && before !== after && `镜末${after}`]
      .filter(Boolean)
      .join(" ");
  });
  return {
    ...result,
    intent: [d.intent, d.framingReason, d.motion && `运镜幅度${d.motion}`]
      .filter(Boolean)
      .join("，"),
    focus: d.focus,
    position: d.cameraPosition,
    axis: d.axisSide,
    blocking: blocking.join("\n"),
    props: props.join("\n"),
    performance: [
      d.performance,
      d.performanceMs && `表演${d.performanceMs / 1000}秒`,
      d.pauseMs && `停顿${d.pauseMs / 1000}秒`,
      d.speechRate && `语速每秒${d.speechRate}字`,
    ]
      .filter(Boolean)
      .join("，"),
    cut: d.cut,
  };
}

export function storyboardVideoCards(
  document: TimedDocument,
  defaults: VideoBoardDocument["defaults"]
): VideoBoardCard[] {
  const cards: VideoBoardCard[] = [];
  for (const board of document.boards) {
    for (const scene of board.scenes) {
      for (const segment of scene.segments) {
        const directed = segment.shots.some((shot) => shot.direction);
        const direction = directed
          ? videoBoardDirectionSchema.safeParse({
              shots: segment.shots.map(directedShot),
            })
          : undefined;
        if (direction && !direction.success)
          throw new Error(
            "分镜中的导演设置过长，请精简本镜人物或道具状态后重新导入。"
          );
        const shotLines = segment.shots.map((shot, index) => {
          const start = (shot.startMs - segment.startMs) / 1000;
          const end = (shot.endMs - segment.startMs) / 1000;
          return [
            directed
              ? `镜头 ${index + 1}：`
              : `镜头 ${index + 1}（${start}–${end}秒）`,
            shot.visual,
            shot.action,
            !directed &&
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
          directed && scene.axis && `轴线：${scene.axis}`,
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
          ...(direction && { direction: direction.data }),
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
