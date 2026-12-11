import { expect, it } from "vitest";
import {
  assetRecoveryAction,
  assetResultIsLate,
  validateAssetCallBudget,
} from "@/services/assets/worker-state";
it("请求意图后崩溃而无响应只标unknown，不重发", () => {
  expect(
    assetRecoveryAction(
      { submissionIntentAt: new Date(), response: null },
      false
    )
  ).toBe("unknown");
});
it("已存输出但下载/提交失败时只恢复持久化，不再次生成", () => {
  expect(
    assetRecoveryAction(
      {
        submissionIntentAt: new Date(),
        response: { output: "https://private-output.test/a" },
      },
      false
    )
  ).toBe("resume_saved");
  expect(
    assetRecoveryAction(
      {
        submissionIntentAt: new Date(),
        response: { media: { contentHash: "x" } },
      },
      true
    )
  ).toBe("resume_saved");
});
it("未提交任务可以重领；pause未提交任务只取消", () => {
  expect(assetRecoveryAction(null, false)).toBe("requeue");
  expect(assetRecoveryAction(null, true)).toBe("cancel");
});
it("暂停/epoch/设定/选择版本变化的晚回只候选", () => {
  const same = {
    planEpoch: 2,
    jobEpoch: 2,
    planStatus: "RUNNING",
    assetVersion: 1,
    baseAssetVersion: 1,
    selectionVersion: 1,
    baseSelectionVersion: 1,
    stopped: false,
  };
  expect(assetResultIsLate(same)).toBe(false);
  for (const patch of [
    { planEpoch: 3 },
    { planStatus: "PAUSED" },
    { assetVersion: 2 },
    { selectionVersion: 2 },
    { stopped: true },
  ])
    expect(assetResultIsLate({ ...same, ...patch })).toBe(true);
});
it("预算正整数与已确认价格/总额一致，耗尽不提交", () => {
  expect(() =>
    validateAssetCallBudget({
      maxCalls: 2,
      usedCalls: 2,
      count: 2,
      costPerCall: 3,
      maxCredits: 6,
      currentCost: 3,
    })
  ).toThrow("预算");
  expect(() =>
    validateAssetCallBudget({
      maxCalls: 2,
      usedCalls: 0,
      count: 2,
      costPerCall: 1,
      maxCredits: 2,
      currentCost: 3,
    })
  ).toThrow("价格");
  expect(
    validateAssetCallBudget({
      maxCalls: 2,
      usedCalls: 1,
      count: 2,
      costPerCall: 3,
      maxCredits: 6,
      currentCost: 3,
    })
  ).toBe(3);
});
