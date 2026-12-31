/**
 * 发布后数据复盘。按集记录留存、看完比例和转发率，给出一处修改建议。
 * 记录存在 Project.generationParams.performanceReviews，页面和创作 Agent
 * 都通过 readPerformanceReviews 读取。
 */
import { z } from "zod";

const percent = z.number().min(0).max(100);
export const performancePointSchema = z.object({
  second: z.number().int().min(0).max(3600),
  percent,
});
export const performanceInputSchema = z
  .object({
    episode: z.number().int().min(1).max(300).optional(),
    points: z.array(performancePointSchema).min(2).max(120),
    completedPercent: percent.optional(),
    /** 转发数 ÷ 播放数 × 100 */
    sharePercent: percent.optional(),
    change: z.string().trim().max(500).optional(),
  })
  .strict();
export type PerformanceInput = z.infer<typeof performanceInputSchema>;

/** 旧记录没有 sharePercent，读取时当作没填。 */
const performanceReviewSchema = performanceInputSchema.strip().extend({
  id: z.string(),
  biggestDrop: z
    .object({ from: z.number(), to: z.number(), loss: z.number() })
    .nullable(),
  recommendation: z.string(),
  createdAt: z.string(),
  baseVersion: z.string(),
});
export type PerformanceReview = z.infer<typeof performanceReviewSchema>;

export function readPerformanceReviews(
  generationParams: unknown
): PerformanceReview[] {
  const saved = (
    generationParams as { performanceReviews?: unknown } | null | undefined
  )?.performanceReviews;
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((entry) => {
    const parsed = performanceReviewSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

const round = (value: number) => Number(value.toFixed(2));

/** 只和自己上一次的数据比。各平台口径不同，不套用固定的及格线。 */
function compare(
  label: string,
  current: number | undefined,
  previous: number | undefined
) {
  if (current === undefined || previous === undefined) return "";
  const change = round(current - previous);
  return change
    ? `${label}比上次${change > 0 ? "高" : "低"} ${Math.abs(change)} 个百分点。`
    : `${label}和上次相同。`;
}

export function reviewPerformance(
  input: PerformanceInput,
  history: readonly PerformanceReview[],
  meta: { id: string; createdAt: string; baseVersion: string }
): PerformanceReview {
  const points = [...input.points].sort((a, b) => a.second - b.second);
  let biggestDrop: PerformanceReview["biggestDrop"] = null;
  for (let i = 1; i < points.length; i++) {
    const loss = points[i - 1].percent - points[i].percent;
    if (loss > 0 && (!biggestDrop || loss > biggestDrop.loss))
      biggestDrop = {
        from: points[i - 1].second,
        to: points[i].second,
        loss: round(loss),
      };
  }
  const advice = biggestDrop
    ? biggestDrop.from <= 5
      ? `最大掉点在前 ${biggestDrop.to} 秒，建议只改开场第一句或第一个动作，再与本版对照。`
      : `最大掉点在 ${biggestDrop.from}–${biggestDrop.to} 秒，建议只改这一段的一个动作或台词，再与本版对照。`
    : "暂未发现明显连续掉点，建议保留本版作为对照，再补充更多时间点。";
  // 没填集数的记录互相比较，填了的只和同一集比较
  const previous = [...history]
    .reverse()
    .find((item) => item.episode === input.episode);
  return {
    ...input,
    ...meta,
    points,
    biggestDrop,
    recommendation: [
      advice,
      compare("看完比例", input.completedPercent, previous?.completedPercent),
      compare("转发率", input.sharePercent, previous?.sharePercent),
    ].join(""),
  };
}
