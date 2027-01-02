import { describe, expect, it } from "vitest";
import {
  aspectOf,
  cameraEnd,
  changeCamera,
  changePerson,
  draftStage,
  openStage,
  orbitOf,
  project,
  readCamera,
  setMark,
  stageAt,
  stageDirection,
  stageIssues,
  stageSummary,
  walkSpot,
} from "@/lib/director-stage";
import { directorStageSchema } from "@/lib/director-stage-schema";
import { videoBoardCardSchema, type VideoBoardCard } from "@/lib/video-board";
import { orderStage } from "@/lib/stage-change";
import {
  STAGE_IMAGE_PURPOSE,
  attachStageImage,
  stageFrameReferences,
} from "@/lib/stage-media";
import {
  compileMuseTaskPrompt,
  planMuseGeneration,
} from "@/lib/muse-task-planner";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import { pilot } from "./fixtures/muse-performance";
import { stageCard } from "./fixtures/stage-card";

const aspect = aspectOf("9:16");
const mark = (
  stage: ReturnType<typeof draftStage>,
  shot: number,
  name: string
) =>
  stage.shots[shot].people.find(
    ({ id }) => stage.people.find((person) => person.id === id)?.name === name
  )!;

describe("按分镜自动摆位", () => {
  it("左右、朝向、家具和景别与分镜一致，数据能保存", () => {
    const card = stageCard();
    const stage = draftStage(card);
    expect(() => directorStageSchema.parse(stage)).not.toThrow();
    const a = mark(stage, 0, "小满").from;
    const b = mark(stage, 0, "妈妈").from;
    expect(a.x).toBeLessThan(b.x);
    expect(a.turn).toBeCloseTo(90, 0);
    expect(b.turn).toBeCloseTo(-35, 0);
    expect(b.look).toBe(mark(stage, 0, "小满").id);
    expect(b.pose).toBe("sit");
    expect(stage.props.map(({ shape }) => shape)).toContain("sofa");
    expect(readCamera(stage, stage.shots[1], aspect)).toMatchObject({
      size: "近景",
      subject: mark(stage, 1, "小满").id,
    });
    expect(stage.shots[2].move).toBe("push");
  });
  it("换镜头时人不乱动，两个人都在镜头里", () => {
    const stage = draftStage(stageCard());
    expect(mark(stage, 1, "小满").from).toEqual(mark(stage, 0, "小满").from);
    for (const { from } of stage.shots[0].people) {
      const at = project(stage.shots[0].camera, aspect, {
        x: from.x,
        y: 1,
        z: from.z,
      });
      expect(Math.abs(at.x)).toBeLessThan(1);
    }
    expect(stageIssues(stage, stageCard())).toEqual([]);
  });
  it("没有分镜的片段按素材图里的人摆", () => {
    const card = stageCard();
    delete card.direction;
    card.prompt = "小满和妈妈在病床边说话";
    const stage = draftStage(card);
    expect(stage.people.map(({ name }) => name)).toEqual(["小满", "妈妈"]);
    expect(stage.props[0].shape).toBe("bed");
    expect(stage.shots).toHaveLength(1);
  });
  it("同一个地方接着上一段的站位", () => {
    const first = stageCard();
    first.stage = changePerson(draftStage(first), 2, {
      who: "小满",
      move: "closer",
    });
    const next = draftStage({ ...stageCard(), id: "next" }, first);
    expect(mark(next, 0, "小满").from.x).toBe(
      mark(first.stage, 2, "小满").from.x
    );
  });
});

describe("写回文字", () => {
  it("没动过就一字不改", () => {
    const card = stageCard();
    const stage = draftStage(card);
    expect(stageDirection(card, stage, stage)).toEqual(card.direction);
  });
  it("只挪一个人，只改这个人和这一项", () => {
    const card = stageCard();
    const before = draftStage(card);
    const after = changePerson(before, 0, {
      who: "小满",
      move: "beside",
      target: "沙发",
    });
    const next = stageDirection(card, before, after);
    const [xiao, mom] = next.shots[0].stateBefore!.characters;
    expect(xiao.position).toContain("沙发");
    expect(mom.position).toBe("客厅沙发上");
    expect(next.shots[0].size).toBe(card.direction!.shots[0].size);
    // 接着站在原处的镜头一起改，换镜时不跳。
    expect(next.shots[1].stateBefore!.characters[0].position).toBe(
      xiao.position
    );
    expect(next.shots[1].continuityPlan).toEqual(
      card.direction!.shots[1].continuityPlan
    );
    expect(
      stageIssues(after, card).some(({ message }) => message.includes("突然"))
    ).toBe(false);
  });
  it("走位写进镜末和表演，下一镜从终点接着", () => {
    const card = stageCard();
    const before = draftStage(card);
    const after = changePerson(before, 0, {
      who: "小满",
      move: "closer",
      target: "妈妈",
      walk: true,
    });
    const next = stageDirection(card, before, after);
    const end = next.shots[0].stateAfter!.characters[0];
    expect(end.movementReason).toBeTruthy();
    expect(next.shots[0].performance).toMatch(/^走位：小满从/u);
    expect(mark(after, 1, "小满").from).toEqual(mark(after, 0, "小满").to);
    // 再改一次不会叠两遍。
    const again = stageDirection(
      { ...card, direction: next },
      after,
      changePerson(after, 0, { who: "小满", move: "right", walk: true })
    );
    expect(again.shots[0].performance!.match(/走位：/gu)).toHaveLength(1);
  });
  it("改镜头只改景别、机位、焦段和运镜", () => {
    const card = stageCard();
    const before = draftStage(card);
    const after = changeCamera(before, 0, card.aspectRatio, {
      size: "特写",
      subject: "妈妈",
      height: "low",
      move: "push",
    });
    const shot = stageDirection(card, before, after).shots[0];
    expect(shot.size).toBe("特写");
    expect(shot.position).toContain("仰拍");
    expect(shot.movement).toContain("推");
    expect(shot.stateBefore!.characters[1].position).toBe("客厅沙发上");
    expect(
      videoBoardCardSchema.safeParse({ ...card, stage: after }).success
    ).toBe(true);
  });
});

describe("一句话改", () => {
  const card = stageCard();
  const stage = draftStage(card);
  it("换位置、转身、改姿势", () => {
    const swapped = changePerson(stage, 0, {
      who: "小满",
      move: "swap",
      target: "妈妈",
    });
    expect(mark(swapped, 0, "小满").from.x).toBeGreaterThan(
      mark(swapped, 0, "妈妈").from.x
    );
    const turned = changePerson(stage, 0, {
      who: "小满",
      face: "镜头",
      pose: "fold",
    });
    expect(stageSummary(turned, 0, "9:16").people[0]).toContain("面朝镜头");
    expect(mark(turned, 0, "小满").from.pose).toBe("fold");
  });
  it("说错名字时说清楚，不乱改", () => {
    expect(() => changePerson(stage, 0, { who: "老王", move: "left" })).toThrow(
      "老王"
    );
    expect(() => changeCamera(stage, 0, "9:16", { subject: "老王" })).toThrow(
      "老王"
    );
  });
  it("换焦段时人物大小不变，拉近时变大", () => {
    const frame = (value: typeof stage) =>
      readCamera(value, value.shots[1], aspect).frame;
    const lens = changeCamera(stage, 1, "9:16", { mm: 35 });
    expect(frame(lens) / frame(stage)).toBeCloseTo(1, 0);
    expect(
      frame(changeCamera(stage, 1, "9:16", { zoom: "closer" }))
    ).toBeLessThan(frame(stage));
  });
  it("只改这一镜时，换镜会提醒人突然换了地方", () => {
    const item = mark(stage, 1, "小满");
    const moved = setMark(
      stage,
      1,
      item.id,
      { ...item.from, x: -3 },
      { only: true }
    );
    expect(
      stageIssues(moved, card)
        .map(({ message }) => message)
        .join()
    ).toContain("突然换了地方");
  });
});

describe("播放和检查", () => {
  const card = stageCard();
  const stage = draftStage(card);
  it("走过去的人中途在走，终点停住；环绕时离人一样远", () => {
    const item = mark(stage, 0, "小满");
    const walk = setMark(
      stage,
      0,
      item.id,
      { ...item.from, x: -3 },
      { end: true }
    );
    const find = (p: number) =>
      stageAt(walk, 0, p).people.find(({ id }) => id === item.id)!;
    expect(find(0).mark.x).toBeCloseTo(item.from.x);
    expect(find(0.5)).toMatchObject({ walking: true, mark: { pose: "walk" } });
    expect(find(1)).toMatchObject({ walking: false, mark: { x: -3 } });
    const orbit = { ...stage.shots[0], move: "orbit" as const };
    expect(orbitOf(cameraEnd(orbit)).distance).toBeCloseTo(
      orbitOf(orbit.camera).distance,
      1
    );
  });
  it("跨过两人连线、背对镜头说话都提醒", () => {
    const { camera } = stage.shots[1];
    const crossed = {
      ...stage,
      shots: stage.shots.map((shot, i) =>
        i === 1
          ? { ...shot, camera: { ...camera, z: -camera.z * 1.5, x: -2.4 } }
          : shot
      ),
    };
    const text = stageIssues(crossed, card)
      .map(({ message }) => message)
      .join();
    expect(text).toContain("另一侧");
  });
  it("镜头数变了、多了人也能接着用存过的摆位", () => {
    const saved: VideoBoardCard = {
      ...card,
      stage: {
        ...stage,
        shots: stage.shots.slice(0, 1),
        people: stage.people.slice(0, 1),
      },
    };
    saved.stage!.shots = [
      { ...stage.shots[0], people: stage.shots[0].people.slice(0, 1) },
    ];
    const opened = openStage(saved);
    expect(opened.shots).toHaveLength(3);
    expect(opened.people.map(({ name }) => name)).toEqual(["小满", "妈妈"]);
    expect(() => directorStageSchema.parse(opened)).not.toThrow();
  });
});

describe("创作 Agent 改站位和镜头", () => {
  it("说清第几镜才改，改完说得出现在什么样", () => {
    const card = stageCard();
    expect(() =>
      orderStage(card, undefined, { camera: { zoom: "closer" } })
    ).toThrow("第几镜");
    const done = orderStage(card, undefined, {
      shot: 2,
      camera: { move: "push" },
    });
    expect(done.card.direction!.shots[1].movement).toContain("推");
    expect(done.card.direction!.shots[0]).toEqual(card.direction!.shots[0]);
    expect(done.words[0]).toContain("第 2 镜");
  });
  it("只说摆一下时存下摆位，不动文字", () => {
    const card = stageCard();
    const done = orderStage(card, undefined, {});
    expect(done.card.stage?.shots).toHaveLength(3);
    expect(done.card.direction).toEqual(card.direction);
    expect(done.words).toHaveLength(3);
  });
  it("Muse 编排的片段文字跟着重算，亲手改过的不盖掉", () => {
    const { cards } = pilot();
    const bare = cards[0];
    Object.assign(bare.direction!.shots[0], { lens: "50mm", position: "平视" });
    const plan = planMuseGeneration(bare)!;
    const made = { ...bare, generationPlan: plan };
    const card = {
      ...made,
      prompt: compileMuseTaskPrompt(made, plan.tasks[0]),
    };
    const order = { camera: { size: "特写", height: "low" } } as const;
    const done = orderStage(card, undefined, order);
    expect(done.kept).toBe(false);
    expect(done.card.prompt).toContain("特写");
    const mine = orderStage(
      { ...card, prompt: "我自己写的" },
      undefined,
      order
    );
    expect(mine.kept).toBe(true);
    expect(mine.card.prompt).toBe("我自己写的");
  });
});

describe("白模图和首帧放进片段", () => {
  const picture = {
    id: "new",
    type: "image" as const,
    alias: "@首帧-1",
    name: "首帧",
    mediaId: "upload:new",
    contentHash: "c".repeat(64),
  };
  it("首帧设成开场画面，重画时换掉旧的", () => {
    const first = attachStageImage(
      stageCard(),
      { ...picture, purpose: "站位首帧，第 1 镜首帧" },
      { start: true, shot: 0 }
    );
    expect(first.startImageReferenceId).toBe("new");
    const again = attachStageImage(
      first,
      { ...picture, id: "newer", purpose: "站位首帧，第 1 镜首帧" },
      { start: true, shot: 0 }
    );
    expect(again.startImageReferenceId).toBe("newer");
    expect(again.references.filter(({ name }) => name === "首帧")).toHaveLength(
      1
    );
    expect(videoBoardCardSchema.safeParse(again).success).toBe(true);
  });
  it("构图参考只进这一镜，提示词写清别拍进假人", () => {
    const card = attachStageImage(
      stageCard(),
      { ...picture, purpose: STAGE_IMAGE_PURPOSE },
      { start: false, shot: 1 }
    );
    const has = card.direction!.shots.map(({ referenceIds }) =>
      referenceIds!.includes("new")
    );
    expect(has).toEqual([false, true, false]);
    expect(
      compileVideoBoardCardPrompt(card, "jimeng-cli").submissionPrompt
    ).toContain("彩色假人不出现");
  });
  it("首帧的参考图：画面里的人在前，给场景留一张", () => {
    const { used, skipped } = stageFrameReferences(
      stageCard(),
      ["小满", "妈妈"],
      2
    );
    expect(used.map(({ name }) => name)).toEqual(["小满", "客厅"]);
    expect(skipped.map(({ name }) => name)).toEqual(["妈妈"]);
  });
});

describe("人进出画面都写进文字", () => {
  it("这一镜不出现：标成不在画面里，不带图，也不算出镜", () => {
    const card = stageCard();
    const before = openStage(card);
    const mom = before.people.find(({ name }) => name === "妈妈")!.id;
    const without = {
      ...before,
      shots: before.shots.map((shot, i) =>
        i
          ? shot
          : { ...shot, people: shot.people.filter(({ id }) => id !== mom) }
      ),
    };
    const [first, second] = stageDirection(card, before, without).shots;
    expect(
      first.stateBefore!.characters.find(({ name }) => name === "妈妈")
    ).toMatchObject({ screenSide: "out", position: "不在画面里" });
    expect(first.continuityPlan!.visible).toEqual(["小满"]);
    expect(first.referenceIds).toEqual(["a"]);
    expect(second).toEqual(card.direction!.shots[1]);
    // 放回来就恢复。
    const gone = { ...card, direction: stageDirection(card, before, without) };
    const [back] = stageDirection(gone, without, before).shots;
    expect(back.continuityPlan!.visible).toEqual(["小满", "妈妈"]);
    expect(back.referenceIds).toEqual(["a", "b"]);
    expect(
      back.stateBefore!.characters.find(({ name }) => name === "妈妈")!
        .screenSide
    ).toBe("right");
  });
  it("加的路人写一句，去掉路人那句也去掉", () => {
    const card = stageCard();
    const before = openStage(card);
    const extra = {
      ...before,
      people: [
        ...before.people,
        { id: "x", name: "路人1", color: "#00aa00", height: 1.7 },
      ],
      shots: before.shots.map((shot, i) =>
        i
          ? shot
          : {
              ...shot,
              people: [
                ...shot.people,
                {
                  id: "x",
                  from: { x: 0.2, z: -1, turn: 0, pose: "stand" as const },
                },
              ],
            }
      ),
    };
    const direction = stageDirection(card, before, extra);
    expect(direction.shots[0].performance).toMatch(/^画面里还有：路人1在/u);
    expect(direction.shots[0].performance).toContain("停半拍再开口");
    const cleared = stageDirection({ ...card, direction }, extra, before);
    expect(cleared.shots[0].performance).toBe("停半拍再开口");
  });
  it("走到别处的默认终点在画面里，走出画会提醒", () => {
    const card = stageCard();
    const stage = openStage(card);
    const { id } = stage.people[0];
    const { from } = stage.shots[0].people.find((item) => item.id === id)!;
    const spot = walkSpot(stage, 0, id, card.aspectRatio);
    const good = setMark(stage, 0, id, { ...from, ...spot }, { end: true });
    expect(
      stageIssues(good, card)
        .filter(({ shot }) => !shot)
        .map(({ message }) => message)
        .join()
    ).not.toMatch(/出画|太近/u);
    const out = setMark(stage, 0, id, { ...from, x: -9 }, { end: true });
    expect(
      stageIssues(out, card)
        .map(({ message }) => message)
        .join()
    ).toContain("出画");
  });
});
