import {
  applyReviewEdits,
  explicitGripIssues,
} from "@/lib/director-candidate-review";
import {
  compactScenePlan,
  conservativeScenePlan,
  amendSceneBatches,
  structuredScenePlan,
  mergeSceneCorrection,
  sceneRepairBatches,
  applyScenePlan,
  sceneMemory,
} from "@/lib/director-scene-repair";
import { describe, expect, it } from "vitest";
import {
  applyDirectorRepair,
  directorRepairIssues,
  fallbackDirectorRepairEdits,
} from "@/lib/director-repair";
import type { TimedScene, TimedShot } from "@/lib/timed-storyboard";

function shot(): TimedShot {
  return {
    id: "1-1/S1",
    startMs: 0,
    endMs: 4000,
    sourceLine: 6,
    visual: "王秀兰把缴费单递向哥哥。",
    action: "王秀兰递单，王建国持手机。",
    shotSize: "双人中景",
    camera: "床尾平视",
    lighting: "日光",
    dialogue: "哥，妈手术费三万，你去交吧。",
    direction: {
      intent: "交代请求",
      focus: "缴费单",
      framingReason: "保留人物和手部",
      cameraPosition: "",
      axisSide: "A",
      performance: "王秀兰递出缴费单",
      cut: "切向王建国",
      role: "space",
      characters: [
        { name: "王秀兰", framing: "左前景" },
        { name: "王建国", framing: "右侧" },
      ],
      props: ["缴费单", "手机"],
      performanceMs: 3900,
      pauseMs: 100,
    },
    stateBefore: {
      locationId: "hospital",
      continuityGroupId: "group-1",
      characters: [
        {
          name: "王秀兰",
          characterId: "xiu-lan",
          anchorId: "bedside",
          screenSide: "left",
          position: "床沿",
          facing: "王建国",
          gaze: "待确认",
          pose: "站立",
        },
        {
          name: "王建国",
          characterId: "jian-guo",
          anchorId: "bedside-right",
          screenSide: "right",
          position: "床旁",
          facing: "王秀兰",
          gaze: "待确认",
          pose: "站立",
        },
      ],
      props: [
        {
          name: "手机",
          instanceId: "phone-1",
          holder: "王建国",
          hand: "unknown",
          position: "腰前",
          state: "持机",
        },
      ],
      light: "病房日光",
      background: "普通病房",
    },
    stateAfter: {
      locationId: "hospital",
      continuityGroupId: "group-1",
      characters: [
        {
          name: "王秀兰",
          characterId: "xiu-lan",
          anchorId: "bedside",
          screenSide: "left",
          position: "床沿",
          facing: "王建国",
          gaze: "待确认",
          pose: "站立",
        },
        {
          name: "王建国",
          characterId: "jian-guo",
          anchorId: "bedside-right",
          screenSide: "right",
          position: "床旁",
          facing: "王秀兰",
          gaze: "待确认",
          pose: "站立",
        },
      ],
      props: [
        {
          name: "手机",
          instanceId: "phone-1",
          holder: "王建国",
          hand: "unknown",
          position: "腰前",
          state: "持机",
        },
      ],
      light: "病房日光",
      background: "普通病房",
    },
  };
}

function sceneWith(shotValue: TimedShot): TimedScene {
  return {
    id: "1-1",
    location: "内 日 普通病房",
    characters: ["王秀兰", "王建国"],
    props: ["缴费单", "手机"],
    segments: [
      {
        id: "1-1/G1",
        startMs: 0,
        endMs: 4000,
        shots: [shotValue],
      },
    ],
  } as TimedScene;
}

describe("director repair", () => {
  it("模型多次无效时按原始景别补视线，跳过锁和道具变化", () => {
    const t = shot(),
      s = sceneWith(t);
    const plan = JSON.parse(conservativeScenePlan(s)!);
    expect(plan.shots[0][0]).toBe(t.id);
    expect(plan.shots[0][2]).not.toContain("待确认");
    t.locked = true;
    expect(conservativeScenePlan(s)).toBeUndefined();
    t.locked = false;
    t.stateAfter!.props[0].position = "口袋";
    expect(conservativeScenePlan(s)).toBeUndefined();
  });
  it("reports only missing director fields", () => {
    expect(directorRepairIssues(shot())).toEqual([
      "缺少焦段",
      "缺少构图",
      "缺少机位",
      "入镜 王秀兰 需补视线",
      "入镜 王建国 需补视线",
      "入镜 手机 请指明持物手或明确未手持",
      "镜末 王秀兰 需补视线",
      "镜末 王建国 需补视线",
      "镜末 手机 请指明持物手或明确未手持",
    ]);
  });

  it("applies a repair patch without changing screenplay content or timing", () => {
    const original = shot();
    const repaired = applyDirectorRepair(
      [sceneWith(original)],
      [
        {
          id: original.id,
          lens: "50mm",
          shotSize: "双人中近景",
          composition: "王秀兰左前景，王建国右侧，缴费单位于两人中线",
          cameraPosition: "床尾偏过道一侧，胸口高度",
          stateBefore: {
            characters: [
              { name: "王秀兰", gaze: "王建国" },
              { name: "王建国", gaze: "缴费单" },
            ],
            props: [{ name: "手机", hand: "right" }],
          },
        },
      ]
    );

    const repairedShot = repaired[0].segments[0].shots[0];
    expect(repairedShot).toMatchObject({
      id: original.id,
      visual: original.visual,
      action: original.action,
      dialogue: original.dialogue,
      startMs: original.startMs,
      endMs: original.endMs,
      shotSize: "双人中近景",
      direction: {
        lens: "50mm",
        composition: "王秀兰左前景，王建国右侧，缴费单位于两人中线",
        cameraPosition: "床尾偏过道一侧，胸口高度",
      },
      stateBefore: {
        characters: [
          expect.objectContaining({ name: "王秀兰", gaze: "王建国" }),
          expect.objectContaining({ name: "王建国", gaze: "缴费单" }),
        ],
        props: [expect.objectContaining({ name: "手机", hand: "right" })],
      },
    });
    expect(repairedShot).not.toBe(original);
  });

  it("rejects patches that can change an unknown shot or character", () => {
    expect(() =>
      applyDirectorRepair([sceneWith(shot())], [{ id: "1-1/S2", lens: "50mm" }])
    ).toThrow("找不到待修复镜头");
    expect(() =>
      applyDirectorRepair(
        [sceneWith(shot())],
        [
          {
            id: "1-1/S1",
            stateBefore: { characters: [{ name: "陌生人", gaze: "王秀兰" }] },
          },
        ]
      )
    ).toThrow("找不到待修复人物");
  });

  it("builds a safe repair when the model response is truncated", () => {
    const original = shot();
    original.action = "王建国右手持手机。";
    const scene = sceneWith(original);
    const edits = fallbackDirectorRepairEdits([original], scene);
    const repaired = applyDirectorRepair([scene], edits)[0].segments[0]
      .shots[0];

    expect(edits).toHaveLength(1);
    expect(repaired.visual).toBe(original.visual);
    expect(repaired.dialogue).toBe(original.dialogue);
    expect(directorRepairIssues(repaired)).toEqual([]);
  });
});

it("导演只交镜末变化，同一实物跨镜沿用原编号和手别，保留对白和时码", () => {
  const a = shot(),
    b = shot();
  b.id = "1-1/S2";
  a.direction!.props = b.direction!.props = ["手机"];
  const scene = sceneWith(a);
  scene.segments[0].shots.push(b);
  const decision = {
    aliases: [],
    initial: [["phone-1", "王建国", "left", "腰前", "持机"]],
    shots: [
      [
        a.id,
        55,
        ["哥哥", "手机"],
        [["phone-1", "王建国", "left", "胸前", "抬起"]],
      ],
      [b.id, 85, ["手机", "妹妹"], []],
    ],
  };
  applyScenePlan(
    scene,
    [{ name: "王建国", id: "jian-guo", aliases: [] }],
    sceneMemory(),
    JSON.stringify(decision)
  );
  expect(b.stateBefore!.props[0]).toMatchObject({
    position: "胸前",
    hand: "left",
    instanceId: "phone-1",
  });
  expect(a.stateAfter!.characters[1].gaze).toBe("手机");
  expect(b.stateBefore!.characters[1].gaze).toBe("手机");
  expect(a.dialogue).toBe(shot().dialogue);
  expect(a.endMs).toBe(shot().endMs);
  expect(b.direction!.lens).toBe("85mm");
});
it("连戏方案不能改锁定镜头、错用镜号或加新道具", () => {
  const a = shot();
  a.direction!.props = ["手机"];
  const apply = (id: string, changes: unknown[] = []) =>
    applyScenePlan(
      sceneWith(a),
      [],
      sceneMemory(),
      JSON.stringify({
        aliases: [],
        initial: [],
        shots: [[id, 50, ["哥哥", "妹妹"], changes]],
      })
    );
  expect(() => apply("1-3/S6")).toThrow();
  expect(() => apply(a.id, [["new", null, "none", "窗边", "静置"]])).toThrow();
  a.locked = true;
  expect(() => apply(a.id)).toThrow();
});

it("交接镜保留双方持物手，下一镜松手后仅余一人", () => {
  const a = shot(),
    b = shot();
  b.id = "1-1/S2";
  a.direction!.props = b.direction!.props = ["手机"];
  a.action = "王建国把手机递给王秀兰，两人握着手机。";
  b.action = "王建国松开手机。";
  const shared = {
    ...a.stateAfter!.props[0],
    holder: null,
    position: "两人之间",
    state: "共持",
    holders: [
      { name: "王建国", hand: "right" as const },
      { name: "王秀兰", hand: "left" as const },
    ],
  };
  a.stateAfter!.props[0] = shared;
  b.stateBefore!.props[0] = structuredClone(shared);
  const scene = sceneWith(a);
  scene.segments[0].shots.push(b);
  applyScenePlan(
    scene,
    [
      { name: "王建国", id: "jian-guo", aliases: [] },
      { name: "王秀兰", id: "xiu-lan", aliases: [] },
    ],
    sceneMemory(),
    JSON.stringify({
      aliases: [],
      initial: [["phone-1", "王建国", "right", "腰前", "持机"]],
      shots: [
        [a.id, 50, ["手机", "手机"], []],
        [
          b.id,
          50,
          ["手机", "手机"],
          [["phone-1", "王秀兰", "left", "胸前", "拿稳"]],
        ],
      ],
    })
  );
  expect(a.stateAfter!.props[0].holders).toEqual(shared.holders);
  expect(b.stateBefore!.props[0].holders).toEqual(shared.holders);
  expect(b.stateAfter!.props[0].holders).toBeUndefined();
  expect(b.stateAfter!.props[0].holder).toBe("王秀兰");
});

it("原稿没有持物手证据时保留待核，异常物名不会被当作正则", () => {
  const a = shot();
  a.stateBefore!.props[0].name = "手机(";
  const scene = sceneWith(a);
  const [fixed] = applyDirectorRepair(
    [scene],
    fallbackDirectorRepairEdits([a], scene)
  );
  expect(directorRepairIssues(fixed.segments[0].shots[0]).join()).toContain(
    "持物手"
  );
});

it("视线数量不符仅能整组保留同源逐人记录，原稿待核时拒绝错配", () => {
  const s = shot();
  s.direction!.props = ["手机"];
  const apply = () =>
    applyScenePlan(
      sceneWith(s),
      [],
      sceneMemory(),
      JSON.stringify({
        aliases: [],
        initial: [],
        shots: [[s.id, 50, ["不应写入"], []]],
      })
    );
  expect(apply).toThrow("2 个明确视线");
  s.stateAfter!.characters[0].gaze = "交接处";
  s.stateAfter!.characters[1].gaze = "掌心";
  apply();
  expect(s.stateAfter!.characters.map((a) => a.gaze)).toEqual([
    "交接处",
    "掌心",
  ]);
});

it("补正仅替换已登记的镜号，保留其余镜头，未知镜号不能混入", () => {
  const prior = {
    aliases: [],
    initial: [],
    shots: [
      ["1-1/S1", 50, ["门口"], []],
      ["1-1/S2", 60, ["屏幕"], []],
    ],
  };
  const row = ["1-1/S2", 85, ["病床"], []];
  const next = JSON.parse(
    mergeSceneCorrection(
      JSON.stringify(prior),
      JSON.stringify({ shots: [row] })
    )
  );
  expect(next.shots).toEqual([prior.shots[0], row]);
  expect(() =>
    mergeSceneCorrection(
      JSON.stringify(prior),
      JSON.stringify({ shots: [row, row] })
    )
  ).toThrow();
  expect(() =>
    mergeSceneCorrection(
      JSON.stringify(prior),
      JSON.stringify({ shots: [["1-4/S5", 50, [], []]] })
    )
  ).toThrow();
});

it("分批修复只取本段原镜，完整同源回执可整场校验，原镜数和时码不变", () => {
  const scene = sceneWith(shot());
  scene.segments[0].shots = Array.from({ length: 7 }, (_, i) => ({
    ...shot(),
    id: "1-1/S" + (i + 1),
    startMs: i * 4000,
    endMs: (i + 1) * 4000,
  }));
  const before = structuredClone(scene);
  expect(
    sceneRepairBatches(scene, undefined, 1).map(
      (b) => b.segments[0].shots.length
    )
  ).toEqual([1, 1, 1, 1, 1, 1, 1]);
  const batches = sceneRepairBatches(scene);
  expect(batches.map((s) => s.segments[0].shots.length)).toEqual([5, 2]);
  expect(batches[1].segments[0].startMs).toBe(20000);
  expect(scene).toEqual(before);
  const saved = JSON.stringify({
    aliases: [],
    initial: [],
    shots: scene.segments[0].shots.map((t) => [t.id, 50, ["兄", "妹"], []]),
  });
  expect(sceneRepairBatches(scene, saved)).toHaveLength(1);
  expect(sceneRepairBatches(scene, saved.replace("S2", "S9"))).toHaveLength(2);
});
it("模型具名道具变化可回放旧版，不能凭空新增字段", () => {
  const move = {
    id: "cup",
    holder: "甲",
    hand: "right",
    position: "床沿",
    state: "握住",
  };
  const next = {
    aliases: [],
    initial: [],
    shots: [{ id: "1-1/S1", lens: 50, gazes: ["水杯"], changes: [move] }],
  };
  const compact = compactScenePlan(next);
  expect(JSON.parse(compact).shots[0][3][0]).toEqual([
    "cup",
    "甲",
    "right",
    "床沿",
    "握住",
  ]);
  expect(compactScenePlan(JSON.parse(compact))).toBe(compact);
  expect(structuredScenePlan.safeParse({ ...next, budget: 10 }).success).toBe(
    false
  );
});

it("后镜手别冲突可由导演回溯更早的动作，跨场和未知镜号被拒绝", () => {
  const wrap = (id: string, changes: unknown[] = []) =>
    JSON.stringify({
      aliases: [],
      initial: [],
      shots: [[id, 50, ["包带"], changes]],
    });
  const original = [wrap("1-1/S1"), wrap("1-1/S2")];
  const corrected = wrap("1-1/S1", [["bag", null, "none", "身侧", "松开"]]);
  const revised = amendSceneBatches(original, corrected);
  expect(revised).toEqual([corrected, original[1]]);
  expect(original[0]).toBe(wrap("1-1/S1"));
  expect(() => amendSceneBatches(original, wrap("1-2/S1"))).toThrow();
});
it("导演以原文手别复核，修订只传给没有新动作的后镜，原稿和候选可比对", () => {
  const a = shot(),
    b = shot();
  b.id = "1-1/S2";
  a.direction!.performance = "王建国右手接住手机。";
  b.action = undefined;
  a.stateAfter!.props[0].hand =
    b.stateBefore!.props[0].hand =
    b.stateAfter!.props[0].hand =
      "left";
  const scene = sceneWith(a);
  scene.segments[0].shots.push(b);
  expect(explicitGripIssues(scene)[0]).toContain("右手");
  const edit = {
    id: a.id,
    actors: [],
    composition: null,
    props: [
      {
        instanceId: "phone-1",
        hand: "right",
        holder: "王建国",
        position: "腰前",
        state: "持机",
      },
    ],
  };
  const cast = [{ name: "王建国", id: "jian-guo", aliases: [] }];
  const [result] = applyReviewEdits([scene], scene.id, cast, { edits: [edit] });
  expect(explicitGripIssues(result)).toEqual([]);
  expect(result.segments[0].shots[1].stateAfter!.props[0].hand).toBe("right");
  expect(b.stateAfter!.props[0].hand).toBe("left");
  expect(() =>
    applyReviewEdits([scene], scene.id, cast, {
      edits: [{ ...edit, id: b.id }],
    })
  ).toThrow();
});

it("导演可平移单句开口时间，保留原句时长和镜头边界，拒绝越界、无声和逐句覆盖", () => {
  const t = shot();
  t.speaker = "王秀兰";
  t.dialogue = "等等";
  t.direction!.audio = {
    delivery: "onscreen",
    speechStartMs: 0,
    speechEndMs: 1559,
    ambient: "病房",
    music: "无",
    sfx: "纸声",
  };
  const scene = sceneWith(t);
  const shift = (speechStartMs: number) =>
    applyReviewEdits([scene], scene.id, [], {
      edits: [
        { id: t.id, actors: [], props: [], composition: null, speechStartMs },
      ],
    })[0].segments[0].shots[0];
  const revised = shift(600);
  expect(revised).toMatchObject({
    startMs: t.startMs,
    endMs: t.endMs,
    dialogue: t.dialogue,
    direction: { audio: { speechStartMs: 600, speechEndMs: 2159 } },
  });
  expect(t.direction!.audio!.speechStartMs).toBe(0);
  for (const invalid of [-1, 1.5, 2450]) expect(() => shift(invalid)).toThrow();
  t.direction!.audio!.delivery = "silent";
  expect(() => shift(600)).toThrow();
  t.direction!.audio!.delivery = "onscreen";
  t.dialogueLines = [{} as NonNullable<TimedShot["dialogueLines"]>[number]];
  expect(() => shift(600)).toThrow();
});

it("按 Muse 片尾停顿给出最晚开口位置，超时不可采用", async () => {
  const { directorReviewIssues } =
    await import("@/lib/director-candidate-review");
  const t = shot();
  t.speaker = "王秀兰";
  t.dialogue = "等等";
  t.direction!.audio = {
    delivery: "onscreen",
    speechStartMs: 2450,
    speechEndMs: 3950,
    ambient: "病房",
    music: "无",
    sfx: "纸声",
  };
  expect(directorReviewIssues(sceneWith(t)).join("")).toContain("2400");
  t.direction!.audio!.speechStartMs = 2400;
  t.direction!.audio!.speechEndMs = 3900;
  expect(directorReviewIssues(sceneWith(t))).toEqual([]);
});
