import { z } from "zod";
import type { TimedEpisode, TimedShot } from "./timed-storyboard";
export const boardSelectionZ = z
  .object({
    version: z.number().int().positive(),
    ids: z.array(z.string().min(1).max(240)).max(500),
  })
  .strict();
export const boardRangeZ = z.object({
  scene: z.number().int().positive().nullish(),
  shot: z.number().int().positive().nullish(),
  lastShot: z.number().int().positive().nullish(),
  whole: z.boolean().nullish(),
  dialogue: z.boolean().nullish(),
});
export type BoardSelection = z.infer<typeof boardSelectionZ>;
export type BoardRange = z.infer<typeof boardRangeZ>;
export type ShotChange = { label: string; before: TimedShot; after: TimedShot };
export type ShotCard = {
  jobId: string;
  workspaceId: string;
  episode: number;
  version: number;
  revisionId: string;
  changes: ShotChange[];
  impacts: string[];
  neighbors: string[];
  status: "candidate" | "applied" | "rejected" | "restored";
  current?: number;
  preview?: { token: string; changes: ShotChange[] };
  accepted?: number[];
};
export const framesOf = (board: TimedEpisode) =>
  board.scenes.flatMap((s, i) =>
    s.segments
      .flatMap((g) => g.shots.map((shot) => ({ shot, segment: g.id })))
      .map((f, j) => ({
        ...f,
        scene: i + 1,
        number: j + 1,
        label: "第" + (i + 1) + "场第" + (j + 1) + "镜",
      }))
  );
export function shotDetails(s: TimedShot) {
  const props = (state?: TimedShot["stateBefore"]) =>
    state?.props
      .map(
        (p) =>
          p.name +
          " · " +
          (p.holders?.map((h) => h.name + hand(h.hand)).join("、") ||
            (p.holder ? p.holder + hand(p.hand) : p.position)) +
          " " +
          p.state
      )
      .join("，") || "未标注";
  function hand(value?: string) {
    return value === "left"
      ? "左手"
      : value === "right"
        ? "右手"
        : value === "both"
          ? "双手"
          : "";
  }
  return {
    画面: s.visual,
    动作: s.direction?.performance ?? s.action,
    机位: [s.shotSize, s.camera].join(" · "),
    台词: s.dialogue ?? "无",
    时长: (s.endMs - s.startMs) / 1000 + " 秒",
    持物: props(s.stateBefore) + " → " + props(s.stateAfter),
    光线: s.lighting,
    声音: s.sound,
    接镜: s.continuity,
  };
}
