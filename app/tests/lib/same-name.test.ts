import { expect, it } from "vitest";
import { workNames } from "@/lib/same-name";

it("同名作品按建立先后编号，和列表顺序无关", () => {
  const works = [
    { id: "c3", title: "借条" },
    { id: "c2", title: "米铺" },
    { id: "c1", title: "借条" },
  ];
  const expected = [
    ["c1", "借条"],
    ["c2", "米铺"],
    ["c3", "借条，同名第 2 部"],
  ];
  expect([...workNames(works)]).toEqual(expected);
  expect([...workNames([...works].reverse())]).toEqual(expected);
});
