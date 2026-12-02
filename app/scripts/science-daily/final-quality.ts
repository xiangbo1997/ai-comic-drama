import { z } from "zod";
export const FinalQualityZ = z.object({
  approved: z.boolean(),
  facts: z.boolean(),
  readable: z.boolean(),
  visualExplanation: z.boolean(),
  hookFulfilled: z.boolean(),
  blockingIssues: z.array(z.string().min(1).max(500)).max(12),
  suggestions: z.array(z.string().min(1).max(500)).max(12),
});

// 审核结果未知或有实质阻断时绝不进入交付；不在这里重投模型请求。
export async function deliverAfterFinalReview<T>(
  review: () => Promise<unknown>,
  deliver: () => Promise<T>
): Promise<T> {
  const result = FinalQualityZ.parse(await review());
  if (
    !result.approved ||
    !result.facts ||
    !result.readable ||
    !result.visualExplanation ||
    !result.hookFulfilled ||
    result.blockingIssues.length
  )
    throw Error("FINAL_QUALITY_REJECTED：成片质量未通过，保留素材待修正");
  return deliver();
}

/** 人工修订是新媒体的复核，不得换key重投未知请求或洗掉已通过结果。 */
export function assertMediaRevision(
  original:
    | { status: string; fingerprint: string; result?: string }
    | undefined,
  previous: { videoSha256: string; review: unknown } | null,
  currentVideoSha256: string,
  authorization: { originalFingerprint: string; originalVideoSha256: string }
) {
  if (
    !original ||
    original.status !== "COMPLETED" ||
    !original.result ||
    !previous ||
    original.fingerprint !== authorization.originalFingerprint ||
    previous.videoSha256 !== authorization.originalVideoSha256 ||
    currentVideoSha256 === previous.videoSha256
  )
    throw Error("MEDIA_REVISION_RECONCILE_FIRST");
  const review = FinalQualityZ.parse(JSON.parse(original.result));
  if (
    review.approved ||
    !review.blockingIssues.length ||
    JSON.stringify(FinalQualityZ.parse(previous.review)) !==
      JSON.stringify(review)
  )
    throw Error("MEDIA_REVISION_REQUIRES_REAL_REJECTION");
}

/** 两轮人工修订各有不可变账本；第二轮仅为前轮仍拒绝的一条作品。 */
export function mediaReviewFiles(round?: "first" | "second") {
  if (round === "second")
    return {
      original: "media-recovery-requests.json",
      proof: "final-quality-review-round1.json",
      journal: "media-recovery-2-requests.json",
      limit: 1,
    };
  return {
    original: "final-quality-requests.json",
    proof: "final-quality-review-original.json",
    journal: round
      ? "media-recovery-requests.json"
      : "final-quality-requests.json",
    limit: round ? 2 : 3,
  };
}
