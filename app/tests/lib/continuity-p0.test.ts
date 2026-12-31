import { expect, it } from "vitest";
import {
  emptyVideoBoardDocument,
  videoBoardDocumentSchema,
  type VideoBoardCard,
} from "@/lib/video-board";
import {
  reviewVideoBoardContinuity,
  continuityBlockers,
} from "@/lib/video-board-continuity";
import { readBoundary } from "@/lib/director-continuity";
import {
  compileVideoBoardDirection,
  type VideoBoardShot,
} from "@/lib/video-board-direction";
import {
  buildTimedEpisode,
  parseTraditionalScript,
  emptyTimedDocument,
} from "@/lib/timed-storyboard";
import { storyboardVideoCards } from "@/lib/video-board-file";
import type { TimedDirectionState } from "@/lib/timed-storyboard-direction";

const cast = [
  { id: "c-01", name: "孙丽", aliases: ["嫂子"] },
  { id: "c-02", name: "王建国", aliases: ["哥哥"] },
];
function boundary(): TimedDirectionState {
  return {
    locationId: "ward",
    continuityGroupId: "morning",
    light: "窗光",
    background: "病房",
    characters: [
      {
        name: "孙丽",
        characterId: "c-01",
        lookRevisionId: "look-c01-v1",
        costumeId: "costume-c01-ward",
        anchorId: "病床",
        position: "床尾",
        screenSide: "left",
        pose: "站立",
        gaze: "右",
        facing: "右",
      },
    ],
    props: [
      {
        name: "缴费单",
        instanceId: "slip-1",
        position: "身前",
        holder: "孙丽",
        hand: "right",
        state: "展开",
      },
    ],
  };
}
function shot(): VideoBoardShot {
  return {
    stateBefore: boundary(),
    stateAfter: boundary(),
    axis: "A",
    continuityPlan: {
      version: 1,
      cast: structuredClone(cast),
      visible: ["孙丽"],
      props: ["缴费单"],
      speaker: "嫂子",
      speakerId: "c-01",
      dialogue: "妈跟你住。",
    },
    cues: {
      audio: { delivery: "onscreen", ambient: "室内", sfx: "无", music: "无" },
    },
  };
}
function card(index: number, s = shot()): VideoBoardCard {
  return {
    id: "card" + index,
    title: "病房",
    prompt: "妈跟你住。",
    duration: 4,
    aspectRatio: "9:16",
    references: [],
    sourceSceneIds: [],
    direction: { shots: [s] },
    shotSources: [
      {
        episodeId: "1",
        sceneId: "scene" + index,
        segmentId: "g" + index,
        shotId: "s" + index,
        startMs: index * 4000,
        endMs: index * 4000 + 4000,
      },
    ],
  };
}
const check = (s: VideoBoardShot) =>
  reviewVideoBoardContinuity([card(0), card(1, s)])[1];
it("导演计划有两端证据才通过，旧版无状态要列出镜号并阻止正式提交", () => {
  const legacy = { ...card(1), direction: undefined };
  const reports = reviewVideoBoardContinuity([card(0), legacy]);
  expect(reports.map((r) => r.status)).toEqual(["PASS", "PENDING"]);
  expect(
    continuityBlockers([card(0), legacy])
      .get("card1")
      ?.join("")
  ).toContain("s1");
  expect(continuityBlockers([card(0), legacy]).has("card0")).toBe(false);
  expect(continuityBlockers([{ ...legacy, shotSources: undefined }]).size).toBe(
    0
  );
  // 作者确认后可跳过依据不足，矛盾仍拦下。
  expect(continuityBlockers([card(0), legacy], true, true).size).toBe(0);
  const duplicate = { ...card(1), shotSources: card(0).shotSources };
  expect(continuityBlockers([card(0), duplicate], true, true).size).toBe(1);
});
it("未指定位置、未声明持有人、未知手别、缺失角色均不能通过", () => {
  for (const mutate of [
    (s: TimedDirectionState) => {
      s.characters[0].position = "未指定";
    },
    (s: TimedDirectionState) => {
      s.props[0].holder = null;
    },
    (s: TimedDirectionState) => {
      s.props[0].hand = "unknown";
    },
    (s: TimedDirectionState) => {
      s.characters = [];
    },
    (s: TimedDirectionState) => {
      s.props = [];
    },
    (s: TimedDirectionState) => {
      delete s.locationId;
    },
  ]) {
    const s = shot();
    mutate(s.stateAfter!);
    expect(check(s).status).toBe("PENDING");
  }
});
it("导演状态提示只列出实际缺失字段，不把完整字段范围误报为全部缺失", () => {
  const s = shot();
  s.stateBefore!.characters[0].facing = "待确认";
  s.stateBefore!.characters[0].gaze = "待确认";
  const messages: string[] = [];
  readBoundary(s, "stateBefore", (_status, _field, message) =>
    messages.push(message)
  );
  expect(messages).toContain("入镜 · 孙丽 需补朝向、视线");
  expect(messages).not.toContain(
    "入镜 · 孙丽 需补空间锚点、站位、画面方位、姿态、朝向及视线"
  );
});
it("已证冲突优先于缺失，跨场同一连续组仍检查实地换位、同轴左右、姿态、跳物", () => {
  for (const mutate of [
    (s: TimedDirectionState) => {
      s.characters[0].position = "床头";
    },
    (s: TimedDirectionState) => {
      s.characters[0].screenSide = "right";
    },
    (s: TimedDirectionState) => {
      s.characters[0].characterId = "c-02";
    },
    (s: TimedDirectionState) => {
      s.characters[0].pose = "坐下";
    },
    (s: TimedDirectionState) => {
      s.props[0].position = "窗台";
    },
    (s: TimedDirectionState) => {
      s.props[0].holder = "哥哥";
    },
    (s: TimedDirectionState) => {
      s.props[0].hand = "left";
    },
  ]) {
    const s = shot();
    mutate(s.stateBefore!);
    delete s.stateAfter;
    expect(check(s).status).toBe("FAIL");
  }
});
it("状态中同义称谓一致，唯一实例共持有明确手别，提示不泄露编号", () => {
  const s = shot();
  s.stateBefore!.characters[0].name = "嫂子";
  s.continuityPlan!.action = "王建国伸手接住缴费单一角。";
  const p = s.stateAfter!.props[0];
  p.holder = null;
  delete p.hand;
  p.holders = [
    { name: "孙丽", hand: "right" },
    { name: "哥哥", hand: "left" },
  ];
  expect(check(s).status).toBe("PASS");
  const prompt = compileVideoBoardDirection({ shots: [s] }, new Map());
  expect(prompt).toContain("共持");
  expect(prompt).not.toContain("c-01");
  p.holders[1].name = "嫂子";
  expect(check(s).status).toBe("FAIL");
});
it("导演清单的道具简写与状态表的持有人限定名称可对应", () => {
  const s = shot();
  s.continuityPlan!.props = ["深色智能手机"];
  s.stateBefore!.props[0].name = "王建国的深色智能手机";
  s.stateAfter!.props[0].name = "王建国的深色智能手机";
  const messages: string[] = [];
  readBoundary(s, "stateBefore", (_status, _field, message) =>
    messages.push(message)
  );
  expect(messages.some((message) => message.includes("缺少实物状态"))).toBe(
    false
  );
});
it("新旧声源冲突、身份ID错误可定位，未知别名不推断为画外", () => {
  const s = shot();
  s.cues!.audio!.delivery = "offscreen";
  expect(check(s).status).toBe("FAIL");
  s.continuityPlan!.speaker = "嫂子（电话）";
  expect(check(s).status).toBe("PASS");
  s.continuityPlan!.speakerId = "c-02";
  expect(check(s).status).toBe("FAIL");
  s.continuityPlan!.speaker = "邻居";
  delete s.continuityPlan!.speakerId;
  expect(check(s).status).toBe("PENDING");
});
it("出框不复位，前后实物状态仍须相接，明确时间重置后不跨组比较", () => {
  const middle = shot();
  middle.continuityPlan!.props = [];
  middle.stateBefore!.props = [];
  middle.stateAfter!.props = [];
  const end = shot();
  for (const s of [end.stateBefore!, end.stateAfter!])
    s.props[0].position = "桌上";
  const status = () =>
    reviewVideoBoardContinuity([card(0), card(1, middle), card(2, end)])[2]
      .status;
  expect(status()).toBe("FAIL");
  for (const s of [end.stateBefore!, end.stateAfter!]) {
    s.continuityGroupId = "next";
    s.resetReason = "次日";
  }
  expect(status()).toBe("PASS");
});
it("剧本解析到导演状态、画板存取、声源、Muse 编译及阻断可离线贯通，原话不变", () => {
  const source = "第1集\n1-1 内 日 病房\n嫂子：妈跟你住。";
  const board = buildTimedEpisode(
    parseTraditionalScript(source).episodes[0],
    emptyTimedDocument.options
  );
  const timed = board.scenes[0].segments[0].shots[0];
  const s = shot();
  Object.assign(timed, {
    stateBefore: s.stateBefore,
    stateAfter: s.stateAfter,
    speakerId: "c-01",
    castIdentities: cast,
    direction: {
      audio: s.cues!.audio,
      characters: [{ name: "嫂子", framing: "左侧" }],
      props: ["缴费单"],
      axisSide: "A",
      performance: "开口",
      role: "speaker",
    },
  });
  const doc = { ...emptyTimedDocument, source, boards: [board] };
  const old = JSON.stringify(doc);
  const defaults = emptyVideoBoardDocument();
  const { cards } = videoBoardDocumentSchema.parse({
    ...defaults,
    cards: storyboardVideoCards(doc, defaults.defaults),
  });
  expect(cards[0].direction!.shots[0].continuityPlan).toMatchObject({
    speaker: "嫂子",
    speakerId: "c-01",
    dialogue: "妈跟你住。",
  });
  expect(cards[0].prompt).toContain("嫂子：妈跟你住。");
  expect(reviewVideoBoardContinuity(cards)[0].status).toBe("PASS");
  expect(compileVideoBoardDirection(cards[0].direction, new Map())).toContain(
    "画内对白"
  );
  expect(continuityBlockers(cards).size).toBe(0);
  cards[0].direction!.shots[0].stateAfter!.characters[0].characterId = "c-02";
  expect(continuityBlockers(cards).size).toBe(1);
  expect(JSON.stringify(doc)).toBe(old);
});
it("旧场记只用于定位地点，不把对白或含混动作当作场记", async () => {
  const { directorLocation } = await import("@/lib/episode-identity");
  const scene = parseTraditionalScript(
    "第4集 她的门\n内景 家中 日\n母亲：这房子留给我自己住。"
  ).episodes[0].scenes[0];
  expect(directorLocation(scene)).toBe("家中");
  expect(
    directorLocation({
      ...scene,
      lines: [{ kind: "speech", text: "内景 家中 日" }],
    })
  ).toBe("");
  expect(scene.lines[0].text).toBe("内景 家中 日");
});

it("换轴要有原因，中性机位只允许投影改变，时间重置不能伪造换位", () => {
  const s = shot();
  s.axis = "B";
  expect(check(s).status).toBe("FAIL");
  s.stateBefore!.axisChangeReason = "另侧反打，病床位置不变";
  s.stateBefore!.characters[0].screenSide = "right";
  s.stateAfter!.characters[0].screenSide = "right";
  expect(check(s).status).toBe("PASS");
  s.axis = "neutral";
  s.stateBefore!.characters[0].position = "门口";
  expect(check(s).status).toBe("FAIL");
});
it("同一称谓不能跨镜指向不同档案，参考图不能与档案混用", () => {
  const s = shot();
  s.continuityPlan!.cast[0].aliases = [];
  s.continuityPlan!.cast[1].aliases = ["嫂子"];
  s.continuityPlan!.speaker = "孙丽";
  expect(check(s).status).toBe("FAIL");
  const current = card(0);
  current.references = [
    {
      type: "image",
      kind: "character",
      name: "孙丽",
      assetId: "c-02",
      id: "image",
      alias: "@孙丽",
    },
  ];
  expect(reviewVideoBoardContinuity([current])[0].status).toBe("FAIL");
});
it("上镜缺末态即使换了场号也不能当作确认，已注明转场依据才可重置", () => {
  const first = card(0);
  delete first.direction!.shots[0].stateAfter;
  const second = card(1);
  expect(reviewVideoBoardContinuity([first, second])[1].status).toBe("PENDING");
});
it("无关动作不充当交接或换位的证据", () => {
  const s = shot();
  s.continuityPlan!.action = "王建国抬头。";
  s.stateAfter!.props[0].holder = "王建国";
  expect(check(s).status).toBe("PENDING");
  s.stateAfter!.props[0].handover = true;
  expect(check(s).status).toBe("PASS");
  s.stateAfter!.characters[0].position = "门口";
  expect(check(s).status).toBe("PENDING");
});
it("同镜同名实物无依据换编号时要求核实，已登记的不同实例可以区分", () => {
  const s = shot();
  for (const state of [s.stateBefore!, s.stateAfter!])
    state.props[0].instanceId = "slip-2";
  expect(check(s).status).toBe("PENDING");
});
it("计划不得混入实测结果或服务端签发的通过标志", () => {
  const value = card(0);
  const plan = value.direction!.shots[0].continuityPlan!;
  Object.assign(plan, { observed_end_state: boundary(), status: "PASS" });
  const doc = emptyVideoBoardDocument();
  expect(
    videoBoardDocumentSchema.safeParse({ ...doc, cards: [value] }).success
  ).toBe(false);
});

it("同一锚点调整近景构图及同一视线目标的不同说法不算跳轴，实际换边仍阻断", () => {
  const before = card(0);
  const old = before.direction!.shots[0];
  old.size = "全景";
  old.stateAfter!.characters[0].gazeTarget = "哥哥";
  const next = shot();
  next.size = "近景";
  for (const state of [next.stateBefore!, next.stateAfter!])
    Object.assign(state.characters[0], {
      screenSide: "center",
      gazeTarget: "王建国",
      gaze: "看向建国",
    });
  const status = () =>
    reviewVideoBoardContinuity([before, card(1, next)])[1].status;
  expect(status()).toBe("PASS");
  next.stateBefore!.characters[0].position = "窗边";
  expect(status()).toBe("FAIL");
});
it("新稿缺焦距或手部证据待核，道具手别与本人空手矛盾为冲突", () => {
  const s = shot();
  for (const state of [s.stateBefore!, s.stateAfter!])
    Object.assign(state, { continuityVersion: 2 });
  const review = () => reviewVideoBoardContinuity([card(0, s)])[0];
  expect(review().status).toBe("PENDING");
  expect(
    review()
      .issues.map((i) => i.message)
      .join("")
  ).toMatch(/焦距/);
  expect(
    review()
      .issues.map((i) => i.message)
      .join("")
  ).toMatch(/左手/);
  s.lens = "50 mm";
  s.composition = "上半身居左";
  for (const state of [s.stateBefore!, s.stateAfter!])
    Object.assign(state.characters[0], { leftHand: [], rightHand: ["slip-1"] });
  expect(review().status).toBe("PASS");
  Object.assign(s.stateAfter!.characters[0], { rightHand: "空手" });
  expect(review().status).toBe("FAIL");
});
it("画外道具也遵守交接，不能从桌上无动作落入演员左手", () => {
  const s = shot();
  const first = boundary(),
    last = boundary();
  first.characters = [];
  last.characters = [];
  Object.assign(first.props[0], {
    name: "凭据",
    instanceId: "receipt",
    holder: null,
    hand: "none",
    position: "柜台",
  });
  Object.assign(last.props[0], {
    name: "凭据",
    instanceId: "receipt",
    hand: "left",
  });
  Object.assign(s.continuityPlan!, {
    offscreenBefore: first,
    offscreenAfter: last,
  });
  expect(reviewVideoBoardContinuity([card(0, s)])[0].status).toBe("FAIL");
});
it("同场多部手机、手机壳不能替代唯一的手机实物", () => {
  for (const names of [["王建国的手机壳"], ["王建国的手机", "孙丽的手机"]]) {
    const s = shot();
    s.continuityPlan!.props = ["手机"];
    s.stateBefore!.props = names.map((name, i) => ({
      ...s.stateBefore!.props[0],
      name,
      instanceId: String(i),
    }));
    const messages: string[] = [];
    readBoundary(s, "stateBefore", (_status, _field, msg) =>
      messages.push(msg)
    );
    expect(messages).toContain("入镜 · 手机 缺少实物状态");
  }
});

it("可推导的视线不能掩盖指定前镜缺失，单独补齐不动原稿", async () => {
  const s = shot();
  s.stateBefore!.characters[0].gaze = "待确认";
  s.continuityPlan!.previousShotId = "missing";
  const original = card(1, s);
  expect(continuityBlockers([original]).get("card1")?.join("")).toContain(
    "前镜"
  );
  delete s.continuityPlan!.previousShotId;
  const { prepareDirectorCard } = await import("@/lib/director-preparation");
  const { card: filled, changes } = prepareDirectorCard(original);
  expect(changes.length).toBeGreaterThan(0);
  expect(filled.direction!.shots[0]).toMatchObject({
    stateBefore: { characters: [{ gaze: "右" }] },
    lens: "50mm",
    position: "平视固定机位",
    continuityPlan: { dialogue: "妈跟你住。" },
  });
  expect(s.stateBefore!.characters[0].gaze).toBe("待确认");
  expect(prepareDirectorCard(filled).changes).toEqual([]);
  expect(continuityBlockers([filled]).size).toBe(0);
});

it("持物手待核可进入看片，缺少实物编号必须暂停", () => {
  const s = shot();
  for (const state of [s.stateBefore!, s.stateAfter!])
    state.props[0].hand = "unknown";
  expect(continuityBlockers([card(1, s)]).size).toBe(0);
  delete s.stateAfter!.props[0].instanceId;
  expect(continuityBlockers([card(1, s)]).size).toBe(1);
});
