import { describe, expect, it } from "vitest";
import { emptyTimedDocument, parseBoardTable } from "@/lib/timed-storyboard";
import type { TimedDirectionState } from "@/lib/timed-storyboard-direction";
import {
  applyShotEdits,
  type ShotEdit,
  inspectStoryboardCuts,
} from "@/lib/timed-storyboard-editing";
import {
  emptyVideoBoardDocument,
  videoBoardDocumentSchema,
} from "@/lib/video-board";
import { storyboardVideoCards } from "@/lib/video-board-file";
import { inspectVideoBoardContinuity } from "@/lib/video-board-continuity";
import { compileVideoBoardPrompt } from "@/lib/video-board-references";
import { videoBoardDirectionIssue } from "@/lib/video-board-direction";

function sample() {
  const boards = parseBoardTable(
    "集,场次,场景,开始,结束,画面\n1,门边,客厅,0,2.5,周岚听电话\n1,门边,客厅,2.5,7,周岚垂眼"
  );
  const state: TimedDirectionState = {
    characters: [
      {
        name: "周岚",
        position: "门左",
        facing: "朝右",
        gaze: "低头",
        gazeTarget: "听筒",
        pose: "站立",
      },
    ],
    props: [
      {
        name: "手机",
        instanceId: "phone-zhou",
        holder: "周岚",
        hand: "right",
        position: "耳旁",
        state: "通话",
        orientation: "竖直",
        inUse: true,
      },
    ],
    light: "侧光",
    background: "门框留白",
  };
  for (const { shots } of boards[0].scenes[0].segments) {
    shots[0].stateBefore = structuredClone(state);
    shots[0].stateAfter = structuredClone(state);
    shots[0].direction = {
      intent: "听到尾款",
      framingReason: "看表情",
      focus: "眼睛",
      cameraPosition: "平视",
      axisSide: "A",
      performance: "闭口倾听",
      cut: "切听者",
      role: "reaction",
      characters: [{ name: "周岚", framing: "左侧" }],
      props: ["手机"],
      performanceMs: 1000,
      pauseMs: 200,
      beat: "reveal",
      cutReason: "尾款引发警觉",
    };
  }
  return { ...emptyTimedDocument, boards };
}
function imported(document = sample()) {
  const defaults = emptyVideoBoardDocument();
  return videoBoardDocumentSchema.parse({
    ...defaults,
    cards: storyboardVideoCards(document, defaults.defaults),
  }).cards;
}

describe("画板连戏", () => {
  it("来源和状态跨导入保存，数据库引用保持隔离，改手后提交文本跟随", () => {
    const cards = imported();
    const card = cards[1];
    expect(card.shotSources).toEqual(imported()[1].shotSources);
    expect(card.shotSources?.[0]).toMatchObject({
      episodeId: "1",
      sceneId: "门边",
      shotId: "门边/S2",
      startMs: 2500,
      endMs: 7000,
    });
    expect(card.sourceSceneIds).toEqual([]);
    const shot = card.direction!.shots[0];
    expect(shot.stateBefore?.props[0].instanceId).toBe("phone-zhou");
    expect(shot.cues?.beat).toBe("reveal");
    const preview = () =>
      compileVideoBoardPrompt(card.prompt, [], card).submissionPrompt;
    expect(preview()).toContain("尾款引发警觉");
    expect(preview()).toContain("周岚右手持有");
    expect(preview()).not.toContain("phone-zhou");
    shot.stateBefore!.props[0].hand = "left";
    shot.stateAfter!.props[0].hand = "left";
    expect(preview()).toContain("周岚左手持有");
    expect(preview()).not.toContain("右手");
    expect(inspectVideoBoardContinuity(cards)[0]).toMatchObject({
      cardId: card.id,
      shotId: "门边/S2",
      shotIndex: 0,
      previousCardId: cards[0].id,
      previousShotId: "门边/S1",
      kind: "prop",
      message: expect.stringMatching(/右手.*左手/u),
    });
  });
  it("两条路径都能定位视线、场景状态、轴线与道具开合的不连续", () => {
    const document = sample();
    const shot = document.boards[0].scenes[0].segments[1].shots[0];
    shot.direction!.axisSide = "B";
    const next = shot.stateBefore!;
    next.characters[0].gazeTarget = "门";
    next.characters[0].facing = "朝左";
    next.props[0].inUse = false;
    next.background = "门框有红贴";
    const details = inspectStoryboardCuts(document.boards[0])[0].details.join(
      ""
    );
    for (const item of ["视线", "朝向", "背景", "轴线", "使用"])
      expect(details).toContain(item);
    const cards = imported(document);
    const issues = inspectVideoBoardContinuity(cards);
    expect(issues.map((item) => item.kind)).toEqual(
      expect.arrayContaining(["axis", "actor", "prop", "space"])
    );
    cards[1].shotSources![0].sceneId = "次日";
    expect(inspectVideoBoardContinuity(cards)).toEqual([]);
  });
  it("不同实例不因同名手机混用，出框不报丢失，中性机位可过轴", () => {
    const cards = imported();
    const shot = cards[1].direction!.shots[0];
    shot.axis = "neutral";
    shot.stateBefore!.props[0] = {
      ...shot.stateBefore!.props[0],
      instanceId: "phone-lin",
      holder: "林桂芳",
      hand: "left",
    };
    shot.stateAfter!.props = [];
    expect(inspectVideoBoardContinuity(cards)).toEqual([]);
    shot.stateBefore!.props = [];
    expect(inspectVideoBoardContinuity(cards)).toEqual([]);
  });
  it("同卡也核对左右手，旧卡缺数据可打开，不比较无关联的独立画面", () => {
    const cards = imported();
    cards[1].direction!.shots[0].stateBefore!.props[0].hand = "left";
    for (const card of cards) delete card.shotSources;
    expect(inspectVideoBoardContinuity(cards)).toEqual([]);
    cards[1].predecessorCardId = cards[0].id;
    expect(inspectVideoBoardContinuity(cards)[0]?.kind).toBe("prop");
    cards[0].direction!.shots.push(cards[1].direction!.shots[0]);
    expect(inspectVideoBoardContinuity([cards[0]])[0].shotIndex).toBe(1);
    expect(
      inspectVideoBoardContinuity([{ ...cards[0], direction: undefined }])
    ).toEqual([]);
  });
  it("提示同手占用、无主持握和疑似漏交接，拦截手输素材标记", () => {
    const [card] = imported();
    const shot = card.direction!.shots[0];
    const props = shot.stateBefore!.props;
    props.push({ ...props[0], name: "钥匙", instanceId: "key" });
    expect(
      inspectVideoBoardContinuity([card]).some((i) =>
        i.message.includes("同时")
      )
    ).toBe(true);
    props[1].holder = null;
    expect(
      inspectVideoBoardContinuity([card]).some((i) =>
        i.message.includes("持有人")
      )
    ).toBe(true);
    shot.stateAfter!.props[0].holder = "桂芳";
    expect(
      inspectVideoBoardContinuity([card]).some((i) =>
        i.message.includes("交接")
      )
    ).toBe(true);
    shot.stateAfter!.props[0].handover = true;
    expect(
      inspectVideoBoardContinuity([card]).some((i) =>
        i.message.includes("交接")
      )
    ).toBe(false);
    shot.stateBefore!.props[0].orientation = "[图9]";
    expect(
      videoBoardDirectionIssue(card.direction, card.duration, [])
    ).toContain("勾选素材");
  });
  it("多段导入不重复召回首镜动作，源稿跳时提醒核对", () => {
    const [first, second] = imported();
    expect(second.prompt).not.toContain("周岚听电话");
    second.shotSources![0].startMs = 2600;
    expect(
      inspectVideoBoardContinuity([first, second]).some(
        (i) => i.kind === "source"
      )
    ).toBe(true);
  });
});

describe("导演声音窗口同步", () => {
  it("测量以镜内起点计算，稿件替换说话人后同步声源，清空对白清除时码", () => {
    const board = sample().boards[0];
    const first = board.scenes[0].segments[0].shots[0];
    first.dialogue = "喂。";
    first.speaker = "周岚";
    first.direction!.audio = {
      delivery: "onscreen",
      ambient: "室内",
      sfx: "电话",
      music: "无",
      speechStartMs: 180,
      speechEndMs: 1400,
    };
    const edit = (patch: ShotEdit) =>
      applyShotEdits(board, { [first.id]: patch }, true).scenes[0].segments[0]
        .shots[0].direction!.audio!;
    expect(edit({ measuredSpeechMs: 850 }).speechEndMs).toBe(1030);
    expect(edit({ speaker: "建平（电话）" }).delivery).toBe("offscreen");
    const cleared = edit({ dialogue: "" });
    expect(cleared.delivery).toBe("silent");
    expect(cleared.speechEndMs).toBeUndefined();
    expect(cleared.speechStartMs).toBeUndefined();
  });
  it("画板缩短镜长时同步检查对白窗口，不能无声或超时提交", () => {
    const [card] = imported();
    const shot = card.direction!.shots[0];
    shot.cues!.audio = {
      delivery: "offscreen",
      ambient: "室内",
      sfx: "电话",
      music: "无",
      speechStartMs: 180,
      speechEndMs: 2400,
    };
    const issue = () =>
      videoBoardDirectionIssue(card.direction, card.duration, []);
    expect(issue()).toBeNull();
    shot.seconds = 2;
    expect(issue()).toContain("对白时间窗");
    shot.seconds = 2.5;
    shot.cues!.audio.delivery = "silent";
    expect(issue()).toContain("对白时间窗");
  });
});
