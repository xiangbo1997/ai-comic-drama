import { script } from "./short-video";
export const directedScript = {
  ...script,
  targetDurationSec: 24,
  trendContext: {
    topicTitle: "测试公开话题",
    sourceUrl: null,
    evidenceKind: "EVERGREEN" as const,
    observedAt: null,
    adaptation: "仅借话题概念，角色与剧情原创",
  },
  shots: Array.from({ length: 8 }, (_, i) => ({
    ...script.shots[0],
    key: `s${i + 1}`,
    durationSec: i === 0 ? 2 : i === 7 ? 4 : 3,
    visualState: `第${i + 1}个静态关键帧`,
    beat:
      i === 0
        ? ("hook" as const)
        : i === 7
          ? ("payoff" as const)
          : i === 6
            ? ("reversal" as const)
            : ("escalation" as const),
    shotSize: (["wide", "medium", "closeup", "detail"] as const)[i % 4],
    motion: i % 2 ? ("zoomOut" as const) : ("panLeft" as const),
    impact: null,
    dialogue: "饭呢？",
    subtitle: "关键帧反差",
  })),
};
