export type DeliveryCard = {
  id: string;
  version: number;
  operationId?: string;
  round?: number;
  reused?: boolean;
  reviewId?: string;
  resultId?: string;
};
type Result = {
  id: string;
  cardId: string;
  version: number;
  status: string;
  reviewId?: string;
  approved?: boolean;
};
export type DeliveryStatus =
  | "wait"
  | "unknown"
  | "failed"
  | "review"
  | "pause"
  | "adopt"
  | "export"
  | "done";
export type ScreeningMedia = {
  id: string;
  hash: string;
  durationMs: number;
  index?: number;
};
export type DeliveryProgress = {
  samples?: ScreeningMedia[];
  film?: ScreeningMedia & {
    review: import("./director-film").FilmReview;
    decision?: "approved" | "changes";
  };
  openingProjectId?: string;
  /** 自动采用但仍有疑点的片段，交片时告诉作者。 */
  doubts?: string[];
  status: DeliveryStatus;
  completed: number;
  total: number;
  approved: number;
  message: string;
  download?: string;
  spent?: number;
  limit?: number;
};
export function deliveryStep(
  cards: DeliveryCard[],
  rows: Result[],
  clips: { cardId?: string; resultId?: string }[]
) {
  const pause = { action: "pause" as const };
  if (
    !cards.length ||
    new Set(cards.map((c) => c.id)).size !== cards.length ||
    clips.length > cards.length
  )
    return pause;
  if (rows.some((r) => r.status === "UNKNOWN"))
    return { action: "unknown" as const };
  const ordered = cards.map((c) =>
    rows.find((r) => r.cardId === c.id && r.version === c.version)
  );
  if (rows.length !== cards.length || ordered.some((r) => !r)) return pause;
  if (rows.some((r) => r.status === "FAILED"))
    return { action: "failed" as const };
  if (rows.some((r) => r.status !== "COMPLETED"))
    return { action: "wait" as const };
  if (rows.some((r) => r.approved === false)) return pause;
  if (rows.some((r) => !r.reviewId || !r.approved))
    return { action: "review" as const };
  if (
    clips.some(
      (c, i) => c.cardId !== cards[i].id || c.resultId !== ordered[i]!.id
    )
  )
    return pause;
  const next = ordered[clips.length];
  return next
    ? { action: "adopt" as const, resultId: next.id, reviewId: next.reviewId! }
    : { action: "export" as const };
}

export type DeliveryPlan = {
  operationId: string;
  episode: number;
  scope: string;
  revisionId: string;
  boardVersion: number;
  cards: DeliveryCard[];
  fullEpisode: boolean;
  quoteHash: string;
  auditHash?: string;
  videoIdentity?: string;
};
export type DeliveryReceipt = DeliveryProgress & {
  id: string;
  sequence: number;
  active: boolean;
  canAuthorize?: boolean;
  automated?: boolean;
  /** 作者已同意自动扣积分，由导演做到成片。 */
  consent?: boolean;
  events: { sequence: number; message: string }[];
};
