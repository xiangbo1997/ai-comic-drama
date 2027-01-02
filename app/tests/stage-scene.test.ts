import { expect, it } from "vitest";
import {
  draftStage,
  personAt,
  readCamera,
  screenSide,
  stageIssues,
  type DirectorStage,
} from "@/lib/director-stage";
import { applyScene, sceneOrderSchema } from "@/lib/stage-scene";
import { saveStage } from "@/lib/stage-save";
import type { VideoBoardCard } from "@/lib/video-board";
import { stageCard } from "./fixtures/stage-card";

const blank = {
  id: "c",
  title: "空的",
  prompt: "婆婆和小满说话。",
  duration: 5,
  aspectRatio: "9:16",
  sourceSceneIds: [],
  references: [
    { id: "a", type: "image", kind: "character", name: "婆婆", alias: "@婆婆" },
    { id: "b", type: "image", kind: "character", name: "小满", alias: "@小满" },
  ],
} as unknown as VideoBoardCard;
const order = (value: object) => sceneOrderSchema.parse(value);
const named = (stage: DirectorStage, name: string) => ({
  ...stage.people.find((item) => item.name === name)!,
  mark: personAt(
    stage.shots[0],
    stage.people.find((item) => item.name === name)!.id
  )!.from,
});
const side = (stage: DirectorStage, name: string, aspect = 9 / 16) => {
  const { mark } = named(stage, name);
  return screenSide(stage.shots[0].camera, aspect, { ...mark, y: 1.2 });
};

it("客厅，桌子在中间，婆婆坐左边，小满站门口看着她，拍全景", () => {
  const { stage, missing, guessed } = applyScene(
    draftStage(blank),
    0,
    "9:16",
    order({
      props: [
        { do: "add", name: "桌子", shape: "table", x: "center" },
        { do: "add", name: "沙发", shape: "sofa", guess: true, near: null },
      ],
      people: [
        { who: "婆婆", x: "left", pose: "sit" },
        { who: "小满", near: "门", face: "婆婆" },
      ],
      cameras: [{ size: "全景", subject: "所有人" }],
    })
  );
  expect(missing).toEqual([]);
  expect(guessed).toEqual(["沙发"]);
  const granny = named(stage, "婆婆");
  expect(side(stage, "婆婆")).toBe("left");
  expect(side(stage, "小满")).toBe("right");
  // 坐下有椅子，不坐在桌子里。
  const names = stage.props.map(({ name }) => name);
  expect(names).toEqual(["桌子", "沙发", "椅子", "门"]);
  expect(Math.abs(granny.mark.x)).toBeGreaterThan(0.9);
  expect(named(stage, "小满").mark.look).toBe(granny.id);
  expect(readCamera(stage, stage.shots[0], 9 / 16).group).toHaveLength(2);
  expect(stageIssues(stage, blank).map(({ message }) => message)).toEqual([]);
  // 接着改一句，只动桌子。
  const next = applyScene(
    stage,
    0,
    "9:16",
    order({ props: [{ do: "move", name: "桌子", shift: "right", steps: 0.5 }] })
  ).stage;
  expect(next.people).toEqual(stage.people);
  expect(next.shots).toEqual(stage.shots);
  expect(next.props.filter((prop, i) => prop.x !== stage.props[i].x)).toEqual([
    expect.objectContaining({ name: "桌子" }),
  ]);
  // 写回文字，模型才知道桌子在哪。
  const { card } = saveStage(blank, draftStage(blank), stage);
  expect(card.direction!.shots[0].performance).toContain("桌子在画面中间");
  expect(card.direction!.shots[0].blocking).toContain("婆婆在画面左侧");
});

it("手里的东西、沙发上的人、没有的人和做不到的事", () => {
  const first = draftStage(blank);
  const { stage, missing } = applyScene(
    first,
    0,
    "9:16",
    order({
      props: [
        { do: "add", name: "杯子", holder: "婆婆" },
        { do: "add", name: "沙发" },
        { do: "remove", name: "钢琴" },
      ],
      people: [
        { who: "婆婆", on: "沙发", x: "left" },
        { who: "小满", on: "沙发", x: "right" },
        { who: "邻居", near: "沙发", side: "right" },
        { who: "小满", shot: 4, x: "left" },
      ],
      missing: ["灯光暗一点"],
    })
  );
  expect(missing).toEqual([
    "灯光暗一点",
    "台上没有“钢琴”。",
    "这一段只有 1 个镜头。",
  ]);
  const cup = stage.props.find(({ name }) => name === "杯子")!;
  expect(cup.holder).toBe(named(stage, "婆婆").id);
  for (const name of ["婆婆", "小满"])
    expect(named(stage, name).mark.pose).toBe("sit");
  expect(side(stage, "婆婆")).toBe("left");
  expect(side(stage, "小满")).toBe("right");
  expect(side(stage, "邻居")).not.toBe("out");
  expect(
    stageIssues(stage, blank).filter(({ message }) => /穿/u.test(message))
  ).toEqual([]);
  // 挪沙发，坐着的人一起走。
  const moved = applyScene(
    stage,
    0,
    "9:16",
    order({ props: [{ do: "move", name: "沙发", shift: "back", steps: 1 }] })
  ).stage;
  expect(named(moved, "婆婆").mark.z).toBeCloseTo(
    named(stage, "婆婆").mark.z - 0.5
  );
  const { card } = saveStage(blank, first, stage);
  expect(card.direction!.shots[0].performance).toContain("杯子在婆婆手里");
});

it("几镜连着：站位跟着一起改，只说一镜的镜头只动那一镜", () => {
  const card = stageCard();
  const before = draftStage(card);
  const { stage, missing } = applyScene(
    before,
    0,
    card.aspectRatio,
    order({
      people: [{ who: "小满", near: "沙发", side: "left" }],
      cameras: [{ shot: 2, zoom: "closer" }],
      props: [{ do: "move", name: "怀表", holder: "妈妈" }],
    })
  );
  expect(missing).toEqual([]);
  const at = stage.shots.map(
    (shot) => personAt(shot, named(stage, "小满").id)!.from
  );
  expect(at[1]).toEqual(at[0]);
  expect(at[2]).toEqual(at[0]);
  const saved = saveStage(card, before, stage).card;
  const shots = saved.direction!.shots;
  // 分镜里记着的怀表换到妈妈手里，几镜一致。
  for (const shot of shots)
    for (const state of [shot.stateBefore!, shot.stateAfter!])
      expect(state.props).toEqual([
        expect.objectContaining({
          name: "怀表",
          holder: "妈妈",
          hand: "right",
        }),
      ]);
  expect(shots[0].performance).not.toContain("怀表在");
});
