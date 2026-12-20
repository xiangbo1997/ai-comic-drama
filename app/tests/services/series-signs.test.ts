import { expect, it } from "vitest";
import { fixedSignPairs } from "@/services/assistant-execution/series-signs";
const shots = [
  "门框贴红色「售」字。",
  "若原处入镜，保持门框贴红色「售」字。",
  "若原处入镜，保持门框贴红色「售」字。",
  "首帧门框保留「售」，按动作移除，镜末原处留空白。",
  "门框贴字已移除，原处保持空白，不得复原。",
].map((description, i) => ({
  description,
  id: String(i),
  order: i + 1,
  locationKey: "客厅",
  imageUrl: i === 2 ? null : "s" + i,
}));
it("没有起画图的切镜不截断固定物检查，撕下前用最初的图作基准，紧邻对由普通检查负责", () => {
  expect(fixedSignPairs(shots)).toEqual([
    { prev: shots[0], next: shots[3], sign: "售" },
  ]);
});
it("切换地点、移除、换标识或缺少实际依据后不沿用旧图", () => {
  for (const changes of [
    { locationKey: "楼外" },
    { description: "门框贴字已移除，原处保持空白。" },
    { description: "门框贴红色「租」字。" },
    { description: "人走了。" },
  ])
    expect(
      fixedSignPairs(shots.map((s, i) => (i === 2 ? { ...s, ...changes } : s)))
    ).toEqual([]);
  expect(fixedSignPairs(shots.map((s) => ({ ...s, imageUrl: null })))).toEqual(
    []
  );
});
