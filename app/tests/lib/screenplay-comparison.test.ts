import { expect, it } from "vitest";
import {
  comparisonRisks,
  blindPair,
  compareVote,
  preferRevision,
} from "@/lib/screenplay/comparison";
const current =
  "1-1 内 日 客厅\n△她按住钥匙。\n妈妈：先听我说。\n阿林：门还开着。";
const revision = "1-1 内 日 客厅\n△她推开门。\n妈妈：听我的。";
it("同一问题核对两次，匿名交换顺序，两侧原句都要能定位", () => {
  const a = blindPair(current, revision, false),
    b = blindPair(current, revision, true);
  expect(a).toEqual({ A: current, B: revision });
  expect(b).toEqual({ B: current, A: revision });
  const choice = {
    winner: "B",
    quoteA: "她按住钥匙",
    quoteB: "她推开门",
    reason: "主动推门保住了选择。",
  };
  const first = compareVote(a, JSON.stringify(choice));
  const second = compareVote(
    b,
    JSON.stringify({
      ...choice,
      winner: "A",
      quoteA: choice.quoteB,
      quoteB: choice.quoteA,
    })
  );
  if (!first || !second) throw new Error("测试比较回执未通过引文校验");
  expect(preferRevision([first, second])).toBe(true);
  expect(preferRevision([first, { ...second, winner: "B" }])).toBe(false);
  expect(preferRevision([first, { ...second, winner: "tie" }])).toBe(false);
  expect(preferRevision([first])).toBe(false);
  expect(
    compareVote(a, JSON.stringify({ ...choice, quoteA: "她递过钥匙" }))
  ).toBeNull();
  expect(compareVote(b, JSON.stringify(choice))).toBeNull();
  expect(compareVote(a, "截断")).toBeNull();
});
it("仅针对原审核未要求删除的好台词和既有表演证据做比较，丢失两句才触发对白对比", () => {
  expect(comparisonRisks("script", current, revision, [], [])).toEqual([
    "先听我说。",
    "门还开着。",
  ]);
  expect(
    comparisonRisks("script", current, revision, ["先听我说。"], [])
  ).toEqual([]);
  expect(
    comparisonRisks("plan", current, revision, [], ["她按住钥匙"])
  ).toEqual(["她按住钥匙"]);
  expect(
    comparisonRisks("beats", current, current, [], ["她按住钥匙"])
  ).toEqual([]);
  expect(
    comparisonRisks("script", current, current + "\n△灯亮了。", [], [])
  ).toEqual([]);
});
