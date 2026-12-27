import { expect, it } from "vitest";
import { deliveryStep, type DeliveryCard } from "@/lib/director-delivery";
const card: DeliveryCard = { id: "A", version: 1 };
const approved = {
  id: "result",
  cardId: "A",
  version: 1,
  status: "COMPLETED",
  reviewId: "q",
  approved: true,
};
it("只有本次完整清单的合格候选才能入时间线与合成", () => {
  expect(deliveryStep([card], [approved], []).action).toBe("adopt");
  expect(
    deliveryStep([card], [approved], [{ cardId: "A", resultId: "result" }])
      .action
  ).toBe("export");
  for (const wrong of [
    [],
    [{ ...approved, version: 2 }],
    [approved, approved],
    [{ ...approved, approved: false }],
  ]) {
    expect(deliveryStep([card], wrong, []).action).toBe("pause");
  }
  expect(
    deliveryStep([card], [approved], [{ cardId: "A", resultId: "other" }])
      .action
  ).toBe("pause");
});
it("未知回执优先于失败，未审核仍等待", () => {
  expect(
    deliveryStep([card], [{ ...approved, status: "UNKNOWN" }], []).action
  ).toBe("unknown");
  expect(
    deliveryStep([card], [{ ...approved, status: "FAILED" }], []).action
  ).toBe("failed");
  expect(
    deliveryStep([card], [{ ...approved, status: "PROCESSING" }], []).action
  ).toBe("wait");
  expect(
    deliveryStep([card], [{ ...approved, reviewId: undefined }], []).action
  ).toBe("review");
});
