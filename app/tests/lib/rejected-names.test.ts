import { describe, expect, it } from "vitest";
import {
  activeRejections,
  nameSwaps,
  rejectedNames,
  swapNamesDeep,
} from "@/lib/screenplay/rejected-names";

describe("A-189 A-190 作者不要的名字", () => {
  it.each([
    ["女主不能叫刘桂兰", ["桂兰"]],
    ["不能叫刘桂兰了", ["桂兰"]],
    ["我不是说过 不要桂兰这个名称了吗", ["桂兰"]],
    ["女主别叫“桂兰”，太老气", ["桂兰"]],
    ["名字不要用桂兰", ["桂兰"]],
    ["不要用李梅这个名字", ["李梅"]],
    ["把刘桂兰改成沈秀珍", ["桂兰"]],
    ["主角不要叫王建国", ["王建国"]],
    ["把刘桂兰的名字换掉", ["桂兰"]],
  ])("%s", (message, expected) => {
    expect(rejectedNames([message])).toEqual(expected);
  });
  it.each([
    "不要俗气的名字",
    "不要这个名字",
    "别叫外卖",
    "妈妈别叫医生",
    "不要用手机拍",
    "女主叫刘桂兰",
    "把冲突改成抢房子",
    "这个片名不要了",
    "不要叫他妈妈",
    "写两集吧，分为上下两集，一集大概90S也可以，剧情要完整",
  ])("不误认：%s", (message) => {
    expect(rejectedNames([message])).toEqual([]);
  });
  it("一直有效，作者改口才撤回，抱怨不算改口", () => {
    const first = "女主不能叫刘桂兰";
    expect(rejectedNames([first, "写吧", "换个方向"])).toEqual(["桂兰"]);
    expect(rejectedNames([first, "怎么女主还叫桂兰"])).toEqual(["桂兰"]);
    expect(rejectedNames([first, "算了，还是叫桂兰吧"])).toEqual([]);
  });
  it("作品里已经在用的人物不改，只提到不要时照样生效", () => {
    expect(activeRejections(["桂兰"], ["女主不能叫刘桂兰，要有反转"])).toEqual([
      "桂兰",
    ]);
    expect(activeRejections(["桂兰"], ["刘桂兰推开门"])).toEqual([]);
  });
  it("换姓、换角色都换掉，前后同名，结果固定且不用别的禁用名", () => {
    const swaps = nameSwaps(["桂兰", "李梅"], "work-1", "素云");
    expect(nameSwaps(["桂兰", "李梅"], "work-1", "素云")).toEqual(swaps);
    const out = swapNamesDeep(
      { a: "刘桂兰：走", b: ["沈桂兰", { c: "桂兰和李梅" }], n: 1 },
      swaps
    );
    expect(JSON.stringify(out)).not.toMatch(/桂兰|李梅|素云/u);
    expect(out.a).toBe("刘" + swaps[0].to + "：走");
    expect(out.b[0]).toBe("沈" + swaps[0].to);
    expect(swaps[1].to).toMatch(/^李./u);
  });
});
