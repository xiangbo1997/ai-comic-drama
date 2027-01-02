/**
 * 发布后数据复盘。按集记录留存曲线和平台后台的几项数据，给出一处修改建议。
 * 记录存在 Project.generationParams.performanceReviews，页面和创作 Agent
 * 都走 services/performance-review.ts。
 */
import { z } from "zod";

/**
 * 作者从平台后台手填的数据，都可以留空。前四项参考微信短剧发布指引，
 * 各平台算法不同，照后台显示的数填。
 */
export const PERFORMANCE_METRICS = [
  { key: "completedPercent", label: "看完比例", unit: "%", max: 100 },
  { key: "threeSecondPercent", label: "3 秒以上播放率", unit: "%", max: 100 },
  { key: "averageWatchSeconds", label: "平均停留时长", unit: "秒", max: 3600 },
  { key: "interactionPercent", label: "综合互动率", unit: "%", max: 100 },
  { key: "sharePercent", label: "转发率", unit: "%", max: 100 },
] as const;
export type PerformanceMetricKey = (typeof PERFORMANCE_METRICS)[number]["key"];

const percent = z.number().min(0).max(100);
export const performancePointSchema = z.object({
  second: z.number().int().min(0).max(3600),
  percent,
});
const performanceFieldsSchema = z.object({
  episode: z.number().int().min(1).max(300).optional(),
  points: z.array(performancePointSchema).max(120),
  completedPercent: percent.optional(),
  threeSecondPercent: percent.optional(),
  averageWatchSeconds: z.number().min(0).max(3600).optional(),
  interactionPercent: percent.optional(),
  /** 转发数 ÷ 播放数 × 100 */
  sharePercent: percent.optional(),
  change: z.string().trim().max(500).optional(),
});
/** 留存曲线和单项数据至少填一样；曲线要两个点以上才能看出掉点。 */
export const performanceInputSchema = performanceFieldsSchema
  .strict()
  .refine(({ points }) => points.length !== 1, "留存时间点至少填两行")
  .refine(
    (input) =>
      input.points.length > 0 ||
      PERFORMANCE_METRICS.some(({ key }) => input[key] !== undefined),
    "请填写留存时间点，或至少一项后台数据"
  );
export type PerformanceInput = z.infer<typeof performanceInputSchema>;

/** 旧记录没有后来增加的数据项，读取时当作没填。 */
const performanceReviewSchema = performanceFieldsSchema.extend({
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
  unit: "%" | "秒",
  current: number | undefined,
  previous: number | undefined
) {
  if (current === undefined || previous === undefined) return "";
  const change = round(current - previous);
  return change
    ? `${label}比上次${change > 0 ? "高" : "低"} ${Math.abs(change)} ${unit === "%" ? "个百分点" : "秒"}。`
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
    : points.length === 0
      ? "已记录这次数据。补充留存时间点后，可以指出该改哪一段。"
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
      ...PERFORMANCE_METRICS.map(({ key, label, unit }) =>
        compare(label, unit, input[key], previous?.[key])
      ),
    ].join(""),
  };
}

/** “看完比例 32%，转发率 1%”。 */
export const performanceLine = (review: PerformanceInput) =>
  [
    ...PERFORMANCE_METRICS.filter(({ key }) => review[key] !== undefined).map(
      ({ key, label, unit }) => `${label} ${review[key]}${unit}`
    ),
    ...(review.points.length ? [`留存曲线 ${review.points.length} 个点`] : []),
  ].join("，");
