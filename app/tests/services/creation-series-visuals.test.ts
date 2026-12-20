import { expect, it } from "vitest";
import { planSeriesVisuals } from "@/services/creation-series-visuals";

const cast = [
  { name: "陶成", aliases: ["陶成", "小陶"] },
  { name: "蒋露", aliases: ["蒋露", "露露"] },
  { name: "叶明辉", aliases: ["叶明辉", "明辉"] },
  { name: "何勇", aliases: ["何勇", "店主"] },
];
const voice = { name: "叶明辉", offscreen: true };
const shot = (action: string, lines: (typeof voice)[] = []) => ({
  actions: [action],
  lines,
});

it("电话、屏显、名字或引用的对象不能代替镜内动作，别名与全名只匹配一次", () => {
  const scenes = planSeriesVisuals(cast, [
    shot("露露把「人走了」说给电话里的叶明辉听。小陶在一旁等。"),
    shot("陶成接过纸，可辨「收款人 叶明辉」「12,000 元」。"),
    shot("明辉的名字响起时，蒋露抬头。"),
    shot("蒋露已拨通叶明辉。"),
    shot("蒋露再拨明辉电话。"),
    shot("手机显示明辉来电。"),
    shot("蒋露看向叶明辉。叶明辉走到蒋露面前，指着“叶明辉”三字。"),
  ]);
  expect(scenes.map((s) => s.visible.slice().sort())).toEqual([
    ["陶成", "蒋露"].sort(),
    ["陶成"],
    ["蒋露"],
    ["蒋露"],
    ["蒋露"],
    [],
    ["蒋露", "叶明辉"].sort(),
  ]);
  expect(scenes[0].constraints).not.toContain("人走了");
  expect(scenes[1].constraints).toContain("收款人 叶明辉");
  expect(scenes[1].constraints).toContain("12,000 元");
  expect(scenes[2].constraints).not.toContain("12,000 元");
});

it("同场画外音继承在场听者，保留正在离场人物的最后动作，区分手离开道具与人物离场", () => {
  const frames = planSeriesVisuals(cast, [
    shot("陶成、店主、蒋露围在桌旁。"),
    shot("店主跨出门槛。蒋露按下免提，陶成的手离开桌面。"),
    shot("", [voice]),
    shot("蒋露走出门。"),
    shot("铃响。", [voice]),
    shot("店主推门回来。"),
    shot("", [voice]),
  ]);
  expect(frames[1].visible).toContain("何勇");
  expect(frames[2].visible.sort()).toEqual(["蒋露", "陶成"].sort());
  expect(frames[4].visible).toEqual(["陶成"]);
  expect(frames[6].visible.sort()).toEqual(["何勇", "陶成"].sort());
  expect(planSeriesVisuals(cast, [shot("", [voice])])[0].visible).toEqual([]);
  expect(
    planSeriesVisuals(cast, [shot("店主已离开房内。蒋露坐下。", [voice])])[0]
      .visible
  ).toEqual(["蒋露"]);
});

it("按实物文字事件维护首帧、揭下及后续空位，明确复贴后恢复。台词和转述不属于可见文字", () => {
  const frames = planSeriesVisuals(cast, [
    shot("镜框贴蓝色「检」字。"),
    shot("蒋露站在一旁。"),
    shot("蒋露把「检」字揭下。"),
    shot("陶成指着原来的位置。"),
    shot("", [voice]),
    shot("镜框重新贴上「检」字。"),
    shot("陶成看向镜框。"),
  ]);
  expect(frames[1].constraints).toContain("镜框贴蓝色「检」字");
  expect(frames[2].constraints).toMatch(/首帧.*「检」.*镜末.*空白/);
  for (const s of frames.slice(3, 5)) {
    expect(s.constraints).toMatch(/镜框.*空白/);
    expect(s.constraints).not.toContain("检");
  }
  expect(frames[6].constraints).toContain("「检」");
  expect(frames[6].constraints).not.toContain("空白");
  expect(planSeriesVisuals(cast, [shot("蒋露看向镜框。")])[0].constraints).toBe(
    ""
  );
});
