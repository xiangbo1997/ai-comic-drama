import type { VideoBoardCard } from "./video-board";
import { museShotAssessment } from "./muse-task-planner";

// 样片必须能单独报价、单独拍摄。无法追溯到一个场次或依赖其它场次时不能混入。
export function selectSample(cards: VideoBoardCard[]) {
  const scenes = new Map<string, VideoBoardCard[]>();
  for (const card of cards) {
    const sources = card.shotSources;
    const scene = sources?.[0]?.sceneId;
    if (
      !sources ||
      !scene ||
      sources.some(
        (s) => s.sceneId !== scene || s.episodeId !== sources[0].episodeId
      )
    )
      return;
    const group = scenes.get(scene) ?? [];
    group.push(card);
    scenes.set(scene, group);
  }
  if (scenes.size < 2) return;
  const ranked = [...scenes].flatMap(([scene, group]) => {
    const ids = new Set(group.map((c) => c.id));
    if (group.some((c) => c.predecessorCardId && !ids.has(c.predecessorCardId)))
      return [];
    const assessments = group.flatMap(
      (c) => c.direction?.shots.map(museShotAssessment) ?? []
    );
    const scores = assessments.map(
      (a) =>
        ({ high: 6, medium: 3, low: 1 })[a.risk] +
        Math.min(4, a.people + a.speakers + a.props)
    );
    // 按最难的一镜和全场平均难度排序，避免总是选镜头最多的一场。
    const score = scores.length
      ? Math.max(...scores) + scores.reduce((s, n) => s + n, 0) / scores.length
      : 0;
    const reasons = [...new Set(assessments.flatMap((a) => a.reasons))].slice(
      0,
      2
    );
    return [
      {
        scene,
        score,
        reason: reasons.join("、") || "先核对人物、环境和声音能否衔接",
      },
    ];
  });
  return ranked.sort((a, b) => b.score - a.score)[0];
}
