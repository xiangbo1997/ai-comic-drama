import { expect, it } from "vitest";
import {
  compileSeriesVideoReferences,
  seriesDraftCamera,
} from "@/services/assistant-execution/series-video-references";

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
it("首帧或上一镜尾帧计入十张上限，关键人物和场景优先于自动道具", () => {
  expect(
    compileSeriesVideoReferences("first", [role, room, room]).images
  ).toHaveLength(2);
  expect(() => compileSeriesVideoReferences(role.url, [role])).toThrow();
  const batch = Array.from({ length: 10 }, (_, i) => ({
    ...prop,
    id: "p" + i,
    url: "url" + i,
  }));
  for (const first of ["first", "reserved:previous", undefined]) {
    const manifest = compileSeriesVideoReferences(first, [
      ...batch,
      room,
      role,
      { ...batch[9], manual: true },
    ]).manifest;
    expect(manifest).toHaveLength(first ? 9 : 10);
    expect(manifest.at(-1)?.slot).toBe(10);
    expect(manifest.slice(0, 3).map((m) => m.id)).toEqual([
      "p9",
      "actor",
      "room",
    ]);
    expect(manifest.some((m) => m.id === "p8")).toBe(false);
  }
  expect(() =>
    compileSeriesVideoReferences(
      "first",
      batch.map((entry) => ({ ...entry, manual: true }))
    )
  ).toThrow("10 张");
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
    planSeriesSource({
      ...ordinary,
      description: "【同镜续拍】保持推门动作。",
    })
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

it("自动拆镜只在没有运镜指示时按动作补机位，保护实物文字、续拍和明确指令", () => {
  const scene = {
    project: {
      generationParams: { creationSeriesSource: { draftVisuals: 1 } },
      inputText: "母亲走出家门。",
    },
    description: "母亲走出家门",
    cameraMovement: "static",
    shotType: "中景",
  };
  expect(seriesDraftCamera(scene)).toBe("tracking");
  expect(
    seriesDraftCamera({
      ...scene,
      description: "抬头看向女儿",
      shotType: "近景",
    })
  ).toBe("dolly_in");
  expect(
    seriesDraftCamera({ ...scene, description: "客厅", shotType: "全景" })
  ).toBe("zoom_out");
  for (const description of [
    "【同镜续拍】走出家门",
    "走向账桌。仅实物上可辨「壹万元」",
    "递给对方后走出家门",
  ])
    expect(seriesDraftCamera({ ...scene, description })).toBe("static");
  expect(
    seriesDraftCamera({
      ...scene,
      project: { ...scene.project, inputText: "【运镜】固定机位" },
    })
  ).toBe("static");
  expect(
    seriesDraftCamera({
      ...scene,
      project: {
        ...scene.project,
        generationParams: {
          creationSeriesSource: { storyboard: { version: 1 } },
        },
      },
    })
  ).toBe("static");
  expect(seriesDraftCamera({ ...scene, cameraMovement: "pan_left" })).toBe(
    "pan_left"
  );
});
