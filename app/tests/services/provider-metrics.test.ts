import { expect, it, vi } from "vitest";
import { classifyProviderFailure } from "@/lib/provider-health";
import { summarizeMetrics, type MetricRow } from "@/services/provider-metrics";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const row = (over: Partial<MetricRow> = {}): MetricRow => ({
  category: "VIDEO",
  model: "m",
  outcome: "success",
  reason: null,
  durationMs: 1000,
  ...over,
});

it.each([
  ["HTTP 429 Too Many Requests", "rate_limit"],
  ["账户余额不足", "balance"],
  ["401 invalid api key", "auth"],
  ["请求超时", "timeout"],
  ["内容审核未通过", "content"],
  ["未知原因", "other"],
  [null, "other"],
  ["模型请求已取消", null],
])("失败原因 %s 归为 %s", (reason, expected) =>
  expect(classifyProviderFailure(reason)).toBe(expected)
);

it("样本不足不给成功率，结果不明和用户取消不算失败", () => {
  const few = [
    row({ durationMs: 1000 }),
    row({ durationMs: 9000 }),
    row({ outcome: "unknown" }),
    row({ outcome: "failed", reason: "用户取消" }),
  ];
  expect(summarizeMetrics(few)).toMatchObject([
    { samples: 2, failed: 0, unknown: 1, enough: false, successRate: null },
  ]);
  const many = [
    ...Array.from({ length: 9 }, (_, index) =>
      row({ durationMs: (index + 1) * 1000 })
    ),
    row({ outcome: "failed", reason: "429", durationMs: 99_000 }),
  ];
  expect(summarizeMetrics(many)).toMatchObject([
    {
      samples: 10,
      successRate: 0.9,
      medianMs: 5000,
      p95Ms: 9000,
      failures: [{ reason: "rate_limit", count: 1 }],
    },
  ]);
});
