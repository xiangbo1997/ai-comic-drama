import { describe, expect, it, vi } from "vitest";
import {
  prepareWithCorrections,
  reviewWithCorrections,
} from "../../scripts/science-daily/recovery";

const accepted = (review: { approved: boolean }) => {
  if (!review.approved) throw Error("rejected");
};
describe("有界修稿保留独立审核", () => {
  it("审稿修稿返回坏格式时复用剩余额度，修正后仍须真实复审", async () => {
    const repair = vi.fn(async (_draft, _feedback, attempt: number) =>
      attempt === 1 ? "invalid" : "valid"
    );
    const review = vi.fn(async () => ({ approved: true }));
    const parse = (raw: unknown) => {
      if (raw !== "valid") throw Error("missing field");
      return raw;
    };
    const result = await reviewWithCorrections(
      "valid",
      { approved: false },
      {
        assertApproved: accepted,
        validate: () => {},
        parse,
        repair,
        review,
      }
    );
    expect(result.batch).toBe("valid");
    expect(repair).toHaveBeenCalledTimes(2);
    expect(review).toHaveBeenCalledExactlyOnceWith("valid", 2);
  });
  it("补字段后审稿传输未知不再修稿，也不将格式有效当作通过", async () => {
    const repair = vi.fn(async () => "valid");
    await expect(
      reviewWithCorrections(
        "valid",
        { approved: false },
        {
          assertApproved: accepted,
          validate: () => {},
          parse: String,
          repair,
          review: async () => {
            throw Error("unknown review");
          },
        }
      )
    ).rejects.toThrow("unknown review");
    expect(repair).toHaveBeenCalledTimes(1);
  });
  it("格式失败可带校验意见修正，修稿轮次继续供审稿阶段共用", async () => {
    const parse = vi.fn((raw: unknown) => {
      if (raw !== "valid") throw Error("missing required field");
      return raw;
    });
    const repair = vi.fn(async () => "valid");
    const prepared = await prepareWithCorrections("invalid", { parse, repair });
    expect(prepared).toEqual({ batch: "valid", attempts: 1 });
    expect(repair).toHaveBeenCalledWith(
      "invalid",
      { validationError: "missing required field" },
      1
    );
    const editorialRepair = vi.fn(async () => "valid");
    await expect(
      reviewWithCorrections(
        prepared.batch,
        { approved: false },
        {
          assertApproved: accepted,
          validate: () => {},
          repair: editorialRepair,
          review: async () => ({ approved: false }),
        },
        prepared.attempts
      )
    ).rejects.toThrow("rejected");
    expect(editorialRepair).toHaveBeenCalledExactlyOnceWith(
      "valid",
      { approved: false },
      2
    );
  });
  it("格式修复最多两轮；未知修稿请求立即停止，不能进入审稿", async () => {
    const parse = () => {
      throw Error("invalid schema");
    };
    const repair = vi.fn(async () => "still invalid");
    await expect(
      prepareWithCorrections("invalid", { parse, repair })
    ).rejects.toThrow("invalid schema");
    expect(repair).toHaveBeenCalledTimes(2);
    const unknown = vi.fn(async () => {
      throw Error("unknown request");
    });
    await expect(
      prepareWithCorrections("invalid", { parse, repair: unknown })
    ).rejects.toThrow("unknown request");
    expect(unknown).toHaveBeenCalledTimes(1);
  });
  it("合法原稿不新增修稿，耗尽格式修稿后审稿拒绝不再调用", async () => {
    const repair = vi.fn();
    expect(
      await prepareWithCorrections("valid", { parse: String, repair })
    ).toEqual({ batch: "valid", attempts: 0 });
    await expect(
      reviewWithCorrections(
        "valid",
        { approved: false },
        {
          assertApproved: accepted,
          validate: () => {},
          repair,
          review: vi.fn(),
        },
        2
      )
    ).rejects.toThrow("rejected");
    expect(repair).not.toHaveBeenCalled();
  });
  it("通过的稿件不增加请求", async () => {
    const repair = vi.fn();
    const result = await reviewWithCorrections(
      "original",
      { approved: true },
      {
        assertApproved: accepted,
        validate: () => {},
        repair,
        review: vi.fn(),
      }
    );
    expect(result.batch).toBe("original");
    expect(repair).not.toHaveBeenCalled();
  });
  it("拒绝后带具体反馈修正，只有新的真实审核通过才返回", async () => {
    const feedback = { approved: false, issues: ["diagram mismatch"] };
    const repair = vi.fn(async () => "corrected");
    const review = vi.fn(async () => ({ approved: true }));
    const validate = vi.fn();
    const result = await reviewWithCorrections("original", feedback, {
      assertApproved: accepted,
      validate,
      repair,
      review,
    });
    expect(result.batch).toBe("corrected");
    expect(repair).toHaveBeenCalledWith("original", feedback, 1);
    expect(validate).toHaveBeenCalledWith("corrected");
    expect(review).toHaveBeenCalledWith("corrected", 1);
  });
  it("最多修两轮，仍拒绝就停止", async () => {
    const repair = vi.fn(async () => "corrected");
    const review = vi.fn(async () => ({ approved: false }));
    await expect(
      reviewWithCorrections(
        "original",
        { approved: false },
        {
          assertApproved: accepted,
          validate: () => {},
          repair,
          review,
        }
      )
    ).rejects.toThrow("rejected");
    expect(repair).toHaveBeenCalledTimes(2);
    expect(review).toHaveBeenCalledTimes(2);
  });
  it("未知请求或证据校验失败立即停止，不换请求重投", async () => {
    for (const phase of ["repair", "validate", "review"]) {
      const options = {
        assertApproved: accepted,
        validate: vi.fn(() => {
          if (phase === "validate") throw Error("invalid evidence");
        }),
        repair: vi.fn(async () => {
          if (phase === "repair") throw Error("unknown");
          return "corrected";
        }),
        review: vi.fn(async () => {
          throw Error("unknown review");
        }),
      };
      await expect(
        reviewWithCorrections("original", { approved: false }, options)
      ).rejects.toThrow();
      expect(options.repair).toHaveBeenCalledTimes(1);
      expect(options.review).toHaveBeenCalledTimes(phase === "review" ? 1 : 0);
    }
  });
});

it("空选题可补齐；已有三题的概念身份不可被替换或重排", async () => {
  const { assertConceptContinuity } =
    await import("../../scripts/science-daily/recovery");
  const selected = ["noise", "charge", "polar"].map((conceptKey) => ({
    conceptKey,
  }));
  expect(() => assertConceptContinuity({ topics: [] }, selected)).not.toThrow();
  expect(() =>
    assertConceptContinuity({ topics: selected }, selected)
  ).not.toThrow();
  expect(() =>
    assertConceptContinuity({ topics: selected }, [...selected].reverse())
  ).toThrow("修稿不得");
});
