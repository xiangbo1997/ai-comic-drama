import type { RecordState } from "@/services/director/plan";

export type SpendStage = "all" | "images" | "refs" | "sample" | "video";
export type GoalQuote = NonNullable<NonNullable<RecordState["goal"]>["quote"]>;

const names: Record<Exclude<SpendStage, "all">, string> = {
  images: "出图",
  refs: "使用这些参考图",
  sample: "试拍",
  video: "整集拍摄",
};
const CONSENT = "同意自动扣积分，一路做到成片";
/** 按钮发出的原话，写明金额（文档 F0.3）。模型不参与判断。 */
export const approvalMessage = (
  episode: number,
  stage: SpendStage,
  limit: number
) =>
  (stage === "all" ? CONSENT : `同意第 ${episode} 集${names[stage]}`) +
  (stage === "refs" ? "" : `，总上限 ${limit} 积分`);

export const stopSpending = "先停在这里，不要继续花费";
/** 不同意扣积分时退回只用文字模型的部分。 */
export const declineSpending = "先不扣积分，只做到分镜";
/** 停下以后，作者在对话里决定怎么接着做。 */
export const resumeMaking = "从停下的地方接着做";
/** 固定的 Muse 账号不可用时，作者同意换一个账号。 */
export const switchAccount = "换一个 Muse 账号接着做，声音可以变";
export const acceptExisting = "接受现有片段，继续做到成片";

export type Approval = {
  episode: number;
  stage: SpendStage;
  limit: number;
};
const plain = (message: string) =>
  message.trim().replace(/[\s，,。.！!、~～]/gu, "");

export function readApproval(message: string): Approval | undefined {
  const text = message.trim().replace(/。$/u, "");
  const all = /^同意自动扣积分，一路做到成片，总上限 (\d{1,9}) 积分$/u.exec(
    text
  );
  if (all) return { episode: 0, stage: "all", limit: Number(all[1]) };
  const refs = /^同意第 (\d{1,4}) 集使用这些参考图$/u.exec(text);
  if (refs) return { episode: Number(refs[1]), stage: "refs", limit: 0 };
  const match =
    /^同意第 (\d{1,4}) 集(出图|试拍|整集拍摄)，总上限 (\d{1,9}) 积分$/u.exec(
      text
    );
  if (!match) return;
  const stage = (["images", "sample", "video"] as const).find(
    (key) => names[key] === match[2]
  )!;
  return { episode: Number(match[1]), stage, limit: Number(match[3]) };
}

/**
 * 作者直接打字的答复。明确说“同意”的任何时候都算，“可以”“好的”只在刚问完时算。
 * 句子里有别的内容就不算，交给正常对话理解。
 */
export function readPlainAnswer(
  message: string
): { kind: "yes"; weak: boolean; limit?: number } | { kind: "no" } | undefined {
  const text = plain(message);
  if (
    /^(?:我)?(?:不同意|不批准|先不扣|不要扣|别扣)(?:自动)?(?:扣)?(?:积分|费用|钱)?(?:了|吧)?(?:只?做到分镜)?$/u.test(
      text
    )
  )
    return { kind: "no" };
  const match =
    /^(好的?|可以的?|行|没问题|嗯|ok|继续吧?|开始吧?)?(我?(?:同意|批准|授权)(?:了|的)?)?(?:你)?(?:自动)?(?:(?:扣除?|花|用)(?:积分|费用|钱)?)?(?:了|吧)?(?:(?:直接|继续|开始|一路)*(?:做|拍)(?:到|成)?(?:成片|出片|底)?)?(?:了|吧)?(?:(?:总?上限|最多)(?:扣|花|是|为)?(\d{1,9})(?:个)?(?:积分)?)?$/iu.exec(
      text
    );
  if (!match || !(match[1] || match[2])) return;
  const limit = match[3] ? Number(match[3]) : undefined;
  if (limit === 0) return;
  return {
    kind: "yes",
    weak: !match[2],
    ...(limit !== undefined && { limit }),
  };
}

/** 阶段、集数和金额都要与当前报价一致。做到成片只问一次，不分集。 */
export function matchesQuote(quote: GoalQuote | undefined, approval: Approval) {
  return (
    !!quote &&
    (approval.stage === "all" || quote.episode === approval.episode) &&
    quote.stage === approval.stage &&
    quote.amounts.includes(approval.limit)
  );
}
