import { expect, it } from "vitest";
import { applyScene, sceneOrderSchema } from "@/lib/stage-scene";
import { draftStage, setMark, type DirectorStage } from "@/lib/director-stage";
import { cutIssues, cutName, mendCuts } from "@/lib/stage-cuts";
import { saveStage } from "@/lib/stage-save";
import type { VideoBoardCard } from "@/lib/video-board";
import { stageCard } from "./fixtures/stage-card";

const source = (id: string, scene = "s1") =>
  [0, 1, 2].map((i) => ({
    episodeId: "e",
    sceneId: scene,
    segmentId: id,
    shotId: `${id}-${i}`,
    startMs: i * 3000,
    endMs: (i + 1) * 3000,
  }));
/** 同一场戏的两段。 */
const pair = (scene = "s1") =>
  ["one", "two"].map((id) => ({
    ...stageCard(),
    id,
    shotSources: source(id, id === "two" ? scene : "s1"),
  })) as VideoBoardCard[];
type Direction = NonNullable<VideoBoardCard["direction"]>;
type State = NonNullable<Direction["shots"][number]["stateBefore"]>;
/** 第二段整段改状态。 */
const change = (card: VideoBoardCard, work: (state: State) => void) => {
  for (const shot of card.direction!.shots)
    for (const state of [shot.stateBefore!, shot.stateAfter!]) work(state);
};
const told = (cards: VideoBoardCard[]) =>
  cutIssues(cards).map(
    (issue) => `${cutName(issue)}：${issue.kind} ${issue.message}`
  );

it("写得一致的分镜不报，换了场也不报", () => {
  expect(told(pair())).toEqual([]);
  const other = pair("s2");
  change(other[1], (state) => {
    state.characters[1].position = "门口";
    state.characters[1].pose = "站着";
  });
  expect(told(other)).toEqual([]);
});

it("没摆过站位的，按分镜里的交接状态查，改完不再报，也不碰前一段", () => {
  const cards = pair();
  change(cards[1], (state) => {
    Object.assign(state.characters[1], { position: "门口", pose: "站着" });
    state.props[0].holder = "妈妈";
    state.props[0].instanceId = "watch";
  });
  // 第二段第一镜只拍到小满时看不出妈妈挪了，这里两个人都在。
  expect(told(cards)).toEqual([
    "第 1 段第 3 镜接第 2 段第 1 镜：place 妈妈上一镜坐在沙发上，这一镜一开始站在门旁边。",
    "第 1 段第 3 镜接第 2 段第 1 镜：prop 怀表上一镜在小满手里，这一镜在妈妈手里。",
  ]);
  const before = structuredClone(cards);
  const { cards: fixed, done, left, changed } = mendCuts(cards);
  expect(cards).toEqual(before);
  expect([done.length, left.length, changed]).toEqual([2, 0, [1]]);
  expect(told(fixed)).toEqual([]);
  expect(fixed[0]).toBe(cards[0]);
  for (const shot of fixed[1].direction!.shots) {
    expect(shot.stateAfter!.characters[1].position).toBe("客厅沙发上");
    expect(shot.stateAfter!.props[0]).toMatchObject({
      holder: "小满",
      position: "胸前",
    });
  }
  // 只改一条时，另一条留着。
  const one = mendCuts(cards, [
    cutIssues(cards).find(({ kind }) => kind === "prop")!.id,
  ]);
  expect(told(one.cards)).toHaveLength(1);
});

it("写了递过去、写了为什么换边的不报", () => {
  const cards = pair();
  change(cards[1], (state) => {
    state.props[0].holder = "妈妈";
  });
  cards[0].direction!.shots[2].continuityPlan!.action = "小满把怀表递给妈妈";
  expect(told(cards)).toEqual([]);
  change(cards[1], (state) => {
    for (const actor of state.characters)
      actor.screenSide = actor.screenSide === "left" ? "right" : "left";
  });
  cards[0].direction!.shots[2].continuityPlan!.visible = ["小满", "妈妈"];
  expect(told(cards)).toEqual([
    "第 1 段第 3 镜接第 2 段第 1 镜：axis 小满和妈妈在画面里的左右反过来了。",
  ]);
  const fixed = mendCuts(cards);
  expect(told(fixed.cards)).toEqual([]);
  // 第二段后面几镜原来和第一镜一致，跟着改过来，不会改一处冒一处。
  expect(
    fixed.cards[1].direction!.shots.map(
      (shot) => shot.stateBefore!.characters[0].screenSide
    )
  ).toEqual(["left", "left", "left"]);
  cards[1].direction!.shots[0].stateBefore!.axisChangeReason = "镜头绕过去";
  expect(told(cards)).toEqual([]);
});

const staged = (
  cards: VideoBoardCard[],
  change: (stage: DirectorStage) => DirectorStage
) => {
  const [one, two] = cards;
  const first = saveStage(one, draftStage(one), draftStage(one)).card;
  const open = draftStage(two, first);
  return [first, saveStage(two, open, change(open)).card];
};

it("摆过站位的按摆位查：镜头越过两人连线，改完人没动，镜头回到同一侧", () => {
  const cards = staged(pair(), (stage) => ({
    ...stage,
    shots: stage.shots.map((shot) => ({
      ...shot,
      camera: { ...shot.camera, z: -shot.camera.z - 0.4, tz: -0.4 },
    })),
  }));
  expect(told(cards)[0]).toContain("axis");
  const { cards: fixed, left } = mendCuts(cards);
  expect(left).toEqual([]);
  expect(told(fixed)).toEqual([]);
  expect(fixed[1].stage!.shots.map(({ people }) => people)).toEqual(
    cards[1].stage!.shots.map(({ people }) => people)
  );
  expect(fixed[1].stage!.shots[0].camera.z).toBeGreaterThan(0);
});

it("摆过站位的：人换镜时跳了、看错人，都能接回去", () => {
  const cards = staged(pair(), (stage) => {
    const [xm] = stage.people;
    const mark = stage.shots[0].people.find(({ id }) => id === xm.id)!.from;
    return setMark(stage, 0, xm.id, {
      ...mark,
      x: mark.x - 0.1,
      z: mark.z + 1.1,
    });
  });
  // 第三镜只拍妈妈，让它也拍到小满。
  cards[0].direction!.shots[2].continuityPlan!.visible = ["小满", "妈妈"];
  const wide = applyScene(
    cards[0].stage!,
    2,
    "9:16",
    sceneOrderSchema.parse({ cameras: [{ size: "全景", subject: "所有人" }] })
  ).stage;
  cards[0] = { ...cards[0], stage: wide };
  expect(told(cards)).toEqual([
    expect.stringContaining("place 小满换镜时突然换了地方。"),
  ]);
  const { cards: fixed } = mendCuts(cards);
  expect(told(fixed)).toEqual([]);
  expect(fixed[1].stage!.shots[1].people[0].from).toEqual(
    cards[0].stage!.shots[2].people[0].from
  );
});

it("作者亲手写的整段文字不动，只存摆位并说明", () => {
  const cards = pair();
  cards[1] = {
    ...cards[1],
    generationPlan: { version: 1 } as never,
    promptEdited: true,
  } as VideoBoardCard;
  change(cards[1], (state) => {
    state.props[0].holder = "妈妈";
  });
  const { cards: fixed, kept } = mendCuts(cards);
  expect(kept).toEqual([1]);
  expect(fixed[1].prompt).toBe(cards[1].prompt);
});
