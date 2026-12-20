import { expect, it } from "vitest";
import { compileSeriesVideoReferences } from "@/services/assistant-execution/series-video-references";

const role = {
  kind: "character",
  name: "桂芳",
  id: "actor",
  url: "https://fixture.test/actor",
  sheet: true,
} as const;
const room = {
  kind: "location",
  name: "客厅",
  id: "room",
  url: "https://fixture.test/room",
} as const;
const prop = {
  kind: "prop",
  name: "回单",
  id: "bill",
  url: "data:image/png;base64,PRIVATE",
} as const;
it("首帧占图一，角色、地点和道具按实际提交顺序编号，回执不包含图片数据", () => {
  const result = compileSeriesVideoReferences("first", [role, room, prop]);
  expect(result.images).toEqual([role.url, room.url, prop.url]);
  expect(result.labels).toContain("[图2] 角色");
  expect(result.labels).toContain("[图3] 场景");
  expect(result.labels).toContain("[图4] 道具");
  expect(result.labels).toContain("四栏");
  expect(result.manifest.map((r) => r.slot)).toEqual([2, 3, 4]);
  expect(JSON.stringify(result.manifest)).not.toContain("PRIVATE");
});
it("去掉重复项，不能用角色卡做首帧，不把空景塞入超过上限的请求", () => {
  expect(
    compileSeriesVideoReferences("first", [role, room, room]).images
  ).toHaveLength(2);
  expect(() => compileSeriesVideoReferences(role.url, [role])).toThrow();
  const batch = Array.from({ length: 9 }, (_, i) => ({
    ...prop,
    id: "p" + i,
    url: "url" + i,
  }));
  expect(
    compileSeriesVideoReferences("first", batch).manifest.at(-1)?.slot
  ).toBe(10);
  expect(() => compileSeriesVideoReferences("first", [...batch, room])).toThrow(
    "10"
  );
});

import { planSeriesSource } from "@/services/assistant-execution/series-video-references";
it("独立反打和电话听者只用资产，从图1编号；单张卡不得冒充起画图", () => {
  const result = compileSeriesVideoReferences(undefined, [role, room]);
  expect(result.labels).toContain("[图1] 角色");
  expect(result.manifest.map((r) => r.slot)).toEqual([1, 2]);
  expect(() => compileSeriesVideoReferences(undefined, [role])).toThrow("至少");
  expect(() => compileSeriesVideoReferences(undefined, [room, room])).toThrow(
    "至少"
  );
  const ordinary = {
    imageUrl: null,
    description: "电话那头有人说话，拍听者反应。",
    locationKey: "客厅",
    sceneCharacters: [{}],
  };
  expect(planSeriesSource(ordinary)).toBe("references");
  expect(
    planSeriesSource({ ...ordinary, description: "两人对视，镜头反打。" })
  ).toBe("references");
  expect(
    planSeriesSource({ ...ordinary, description: "【同镜续拍】保持推门动作。" })
  ).toBe("previous");
  for (const change of [
    { description: "回单可辨「80,000 元」" },
    { description: "一把撕下贴纸" },
    { sceneCharacters: [{}, {}, {}] },
    { locationKey: null },
    { imageUrl: "manual" },
    { sceneCharacters: [] },
  ]) {
    expect(planSeriesSource({ ...ordinary, ...change })).toBe("still");
  }
});
