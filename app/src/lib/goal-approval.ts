import type { RecordState } from "@/services/director/plan";

export type SpendStage = "all" | "images" | "refs" | "sample" | "video";
export type GoalQuote = NonNullable<NonNullable<RecordState["goal"]>["quote"]>;

const names: Record<SpendStage, string> = {
  all: "出图和拍摄",
  images: "出图",
  refs: "使用这些参考图",
  sample: "试拍",
  video: "整集拍摄",
};
/** 批准花费只认这句原话（文档 F0.3）。写明第几集和多少积分，模型不参与判断。 */
export const approvalMessage = (
  episode: number,
  stage: SpendStage,
  limit: number
) =>
  `同意第 ${episode} 集${names[stage]}` +
  (stage === "refs" ? "" : `，总上限 ${limit} 积分`);

export const stopSpending = "先停在这里，不要继续花费";

export function readApproval(message: string) {
  const match =
    /^同意第 (\d{1,4}) 集(出图和拍摄|出图|试拍|整集拍摄)，总上限 (\d{1,9}) 积分。?$|^同意第 (\d{1,4}) 集使用这些参考图。?$/u.exec(
      message.trim()
    );
  if (!match) return;
  const stage = (Object.keys(names) as SpendStage[]).find(
    (key) => names[key] === match[2]
  );
  return match[4]
    ? { episode: Number(match[4]), stage: "refs" as const, limit: 0 }
    : { episode: Number(match[1]), stage: stage!, limit: Number(match[3]) };
}

/** 集数、阶段和金额都要与当前报价一致。 */
export function matchesQuote(
  quote: GoalQuote | undefined,
  approval: NonNullable<ReturnType<typeof readApproval>>
) {
  return (
    !!quote &&
    quote.episode === approval.episode &&
    quote.stage === approval.stage &&
    quote.amounts.includes(approval.limit)
  );
}
