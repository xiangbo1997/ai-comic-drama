import { expect, it } from "vitest";
import { candidateVerdict } from "@/lib/director-candidate-review";
import { revisionOption } from "@/lib/creation-choices";
import { randomUUID } from "node:crypto";
const checked = ["1-1/S1", "1-1/S2"];
const answer = {
  scene: "1-1",
  checked,
  approve: true,
  reason: "首镜递单，次镜仍未接单",
  issues: [],
};
const read = (extra: object) =>
  candidateVerdict(JSON.stringify({ ...answer, ...extra }), "1-1", checked);
it("导演只可明确复核原场次全部镜头，缺镜、乱序、矛盾与截断均中止", () => {
  expect(read({}).approve).toBe(true);
  expect(read({ approve: false, issues: ["1-1/S2 交接跳变"] }).approve).toBe(
    false
  );
  for (const bad of [
    { approve: false },
    { issues: ["有错"] },
    { checked: [...checked].reverse() },
    { checked: [checked[0]] },
    { scene: "1-2" },
    { approve: "true" },
    { budget: 30 },
  ])
    expect(() => read(bad)).toThrow();
  expect(() => candidateVerdict("{", "1-1", checked)).toThrow();
});
it("委托复核与直接采用相互独立，普通文字和错误选项不触发", () => {
  const option = {
    label: "委托导演复核",
    resolution: "director_review" as const,
    optionId: randomUUID(),
  };
  const questions = [
    { question: "核对", options: ["采用候选分镜", "放弃这份候选", option] },
  ];
  const reply = {
    answers: [2],
    optionId: option.optionId,
    turnId: randomUUID(),
  };
  expect(revisionOption(questions, reply)?.resolution).toBe("director_review");
  expect(revisionOption(questions, { ...reply, answers: [0] })).toBeUndefined();
  expect(
    revisionOption(questions, { ...reply, answers: ["委托导演复核"] })
  ).toBeUndefined();
});

it("只复用当前材料、场次与镜号均相符的完整通过回执", async () => {
  const { priorSceneApproval } =
    await import("@/lib/director-candidate-review");
  const prior = { inputHash: "a", decision: answer };
  expect(priorSceneApproval([prior], "a", "1-1", checked)).toEqual(answer);
  expect(priorSceneApproval([prior], "b", "1-1", checked)).toBeUndefined();
  expect(
    priorSceneApproval([prior], "a", "1-1", [...checked].reverse())
  ).toBeUndefined();
  expect(priorSceneApproval([prior], "a", "1-2", checked)).toBeUndefined();
  expect(
    priorSceneApproval(
      [{ ...prior, decision: { ...answer, approve: false, issues: ["待修"] } }],
      "a",
      "1-1",
      checked
    )
  ).toBeUndefined();
});
