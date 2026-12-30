import { DramaticBeatZ, type DramaticBeat } from "./contracts";
import type { WritingArtifactSnapshot } from "./types";

export const beatLabels = {
  cause: "起因",
  choice: "两难与选择",
  emotion: "情绪变化",
  relationship: "关系变化",
  detail: "关键动作",
  propState: "物件去向",
  hook: "集尾牵挂",
} as const;

export function formatDramaticBeat(
  beat: DramaticBeat,
  last: boolean,
  event?: [string, string]
) {
  return (Object.keys(beatLabels) as (keyof typeof beatLabels)[])
    .flatMap((key) =>
      key === "choice" && event
        ? [
            "两难与选择：" + beat.choice,
            "经过：" + event[0],
            "结果：" + event[1],
          ]
        : beat[key]
          ? [
              (key === "hook" && last ? "结尾回应" : beatLabels[key]) +
                "：" +
                beat[key],
            ]
          : []
    )
    .join("\n");
}

// 单元表只用于导航。必须从同一版规划中找到唯一事件，避免将旧稿的设计读成已发生的事实。
export function currentDramaticBeat(
  plan: WritingArtifactSnapshot | undefined,
  unitKey: string
) {
  if (
    !plan?.revisionId ||
    plan.kind !== "plan" ||
    plan.stale ||
    plan.projectionStatus !== "current"
  )
    return;
  const { units, events } = plan.content;
  if (!Array.isArray(units) || !Array.isArray(events)) return;
  const matches = units.filter((u) => u?.key === unitKey);
  if (matches.length !== 1) return;
  const beat = DramaticBeatZ.safeParse(matches[0].dramaticBeat).data;
  if (!beat) return;
  const linked = events.filter((e) => e?.id === beat.eventId);
  if (linked.length === 1 && linked[0].unitKey === unitKey) return beat;
}
