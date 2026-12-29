import { it, expect } from "vitest";
import { affectedBy } from "@/services/director/plan";
import { directorRequest } from "@/lib/director-production";
import { budgetOf } from "@/services/director/state";
it("换定妆只影响引用的镜头与下游，允许历史边形成环", () => {
  const edges = [
    { source: "主角", version: "白衣", target: "镜1" },
    { source: "镜1", version: "v1", target: "片1" },
    { source: "配角", version: "蓝衣", target: "镜2" },
    { source: "片1", version: "v1", target: "镜1" },
  ];
  expect(affectedBy(edges, new Map([["主角", "红衣"]]))).toEqual([
    "片1",
    "镜1",
  ]);
  expect(affectedBy(edges, new Map([["主角", "白衣"]]))).toEqual([]);
});
it("扣除实扣和预留，缺失或超额不增加可用预算", () => {
  expect(budgetOf(40, 15, 10).available).toBe(15);
  expect(budgetOf(40, 45, 0).available).toBe(0);
  expect(budgetOf(NaN, 15, 10).available).toBe(0);
});
it("记忆与意图工具不接受账号、授权和伪造凭据", () => {
  const body = {
    runId: "r",
    baseVersion: "a".repeat(64),
    operation: { name: "remember", scope: "work", content: "窗在北侧" },
  };
  expect(directorRequest.safeParse(body).success).toBe(true);
  for (const extra of [
    { userId: "x" },
    { approved: true },
    { budget: 30 },
    { scope: "experience" },
  ])
    expect(
      directorRequest.safeParse({
        ...body,
        operation: { ...body.operation, ...extra },
      }).success
    ).toBe(false);
});
