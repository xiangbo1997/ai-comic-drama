export function assetRecoveryAction(
  attempt: { submissionIntentAt: Date | null; response: unknown } | null,
  stopped: boolean
): "resume_saved" | "unknown" | "cancel" | "requeue" {
  const response = attempt?.response;
  if (
    response &&
    typeof response === "object" &&
    ("output" in response ||
      "media" in response ||
      "renderRevisionId" in response)
  )
    return "resume_saved";
  if (attempt?.submissionIntentAt) return "unknown";
  return stopped ? "cancel" : "requeue";
}
export function assetResultIsLate(input: {
  planEpoch: number;
  jobEpoch: number;
  planStatus: string;
  assetVersion: number;
  baseAssetVersion: number;
  selectionVersion: number;
  baseSelectionVersion: number;
  stopped: boolean;
}): boolean {
  return (
    input.planEpoch !== input.jobEpoch ||
    !["QUEUED", "RUNNING"].includes(input.planStatus) ||
    input.stopped ||
    input.assetVersion !== input.baseAssetVersion ||
    input.selectionVersion !== input.baseSelectionVersion
  );
}
export function validateAssetCallBudget(input: {
  maxCalls: number;
  usedCalls: number;
  count: number;
  costPerCall: number;
  maxCredits: number;
  currentCost: number;
}): number {
  if (
    ![
      input.maxCalls,
      input.usedCalls,
      input.count,
      input.costPerCall,
      input.maxCredits,
      input.currentCost,
    ].every(Number.isSafeInteger) ||
    input.maxCalls < 1 ||
    input.usedCalls < 0 ||
    input.count < 1 ||
    input.count > input.maxCalls ||
    input.usedCalls >= input.maxCalls ||
    input.costPerCall < 0 ||
    input.maxCredits !== input.costPerCall * input.count
  )
    throw new Error("生成调用或积分预算不合法/已耗尽");
  if (input.costPerCall !== input.currentCost)
    throw new Error("平台价格已变化，请重建并确认计划");
  return input.costPerCall;
}
