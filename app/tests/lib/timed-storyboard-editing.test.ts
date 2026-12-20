import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  buildTimedEpisode,
  parseTraditionalScript,
  timedDefaults,
  timedDocumentSchema,
  validateStoryboardDocument,
} from "@/lib/timed-storyboard";
import {
  applyShotEdits,
  inspectStoryboardCuts,
  inspectStoryboardTiming,
  updateStoryboardSource,
  verifyStoryboardContinuity,
} from "@/lib/timed-storyboard-editing";

const source =
  "第一集\n1-1\n场景：店里\n△她拿起文件。\n林秀兰：今天先把工钱发了。\n1-2\n场景：门口\n△她推开门。\n第二集\n2-1\n场景：门口\n△他放下行李。";
const options = { ...timedDefaults, minSec: 1 };
const createDocument = () => ({
  mode: "script" as const,
  source,
  options,
  filename: "",
  boards: parseTraditionalScript(source).episodes.map((entry) =>
    buildTimedEpisode(entry, options)
  ),
});

describe("时间分镜逐场更新", () => {
  it("定位同场剪接缺口和道具持有人变化，切场不比较人物状态", () => {
    const board = createDocument().boards[0];
    const first = board.scenes[0].segments[0].shots[0];
    const second = {
      ...first,
      id: "next-shot",
      startMs: first.endMs + 300,
      endMs: first.endMs + 1000,
    };
    const state = {
      characters: [],
      light: "侧光",
      background: "门",
      props: [
        { name: "手机", holder: "小林", position: "手中", state: "亮屏" },
      ],
    };
    first.stateAfter = state;
    second.stateBefore = {
      ...state,
      props: [{ ...state.props[0], holder: "小李" }],
    };
    board.scenes[0].segments[0].shots = [first, second];
    expect(inspectStoryboardCuts(board)[0]).toEqual({
      shotId: second.id,
      previousId: first.id,
      timeMs: second.startMs,
      details: [
        "画面缺口 0.3s",
        "手机 · 上镜 小林（亮屏） · 本镜 小李（亮屏）",
      ],
    });
    board.scenes[1].segments[0].shots[0].stateBefore = state;
    expect(
      inspectStoryboardCuts(board).some(
        ({ previousId }) => previousId === second.id
      )
    ).toBe(false);
  });
  it("只重排修改场次，后续原文行号移动时保留画面和镜长", () => {
    const previous = createDocument();
    const preserved = previous.boards[0].scenes[1].segments[0].shots[0];
    preserved.visual = "保留此镜的人工画面";
    preserved.locked = true;
    const revision = source.replace(
      "△她拿起文件。",
      "△她拿起文件。\n△她翻到欠薪那一页。"
    );
    const result = updateStoryboardSource(previous, {
      ...previous,
      source: revision,
      boards: [],
    });
    const board = result.document.boards[0];
    expect(result.rebuiltSceneCount).toBe(1);
    expect(result.reusedSceneCount).toBe(2);
    const shot = board.scenes[1].segments[0].shots[0];
    expect(shot).toMatchObject({
      id: preserved.id,
      visual: preserved.visual,
      locked: true,
      sourceLine: preserved.sourceLine! + 1,
    });
    expect(shot.endMs - shot.startMs).toBe(preserved.endMs - preserved.startMs);
    expect(
      inspectStoryboardTiming(board).find(
        (issue) => issue.kind === "continuity" && issue.sceneId === "1-2"
      )?.sceneId
    ).toBe("1-2");
    expect(result.document.boards[1].scenes[0].reviewAfterEdit).toBe(true);
    validateStoryboardDocument(result.document);
  });

  it("改永和春第四集的发薪台词，保留其它 19 场及 10 集", () => {
    const previous = timedDocumentSchema.parse(
      JSON.parse(
        readFileSync(
          "../docs/research/timed-storyboard-2026-12-04/yonghechun/storyboard.json",
          "utf8"
        )
      )
    );
    const revision = previous.source.replace(
      "一人先发一半。",
      "今天按顺序发。"
    );
    const result = updateStoryboardSource(previous, {
      ...previous,
      source: revision,
      boards: [],
    });
    expect(result).toMatchObject({
      rebuiltSceneCount: 1,
      reusedSceneCount: 19,
    });
    expect(result.document.boards).toHaveLength(10);
    expect(result.document.boards[3].scenes[1].anchor).toBe(
      previous.boards[3].scenes[1].anchor
    );
    validateStoryboardDocument(result.document);
  });

  it("同场只改一句对白时，保留其余人工镜头和镜头 ID", () => {
    const previous = createDocument();
    const firstShot = previous.boards[0].scenes[0].segments[0].shots[0];
    firstShot.visual = "人工画面：焦点在文件";
    firstShot.locked = true;
    const revision = source.replace("今天先把工钱发了。", "今天按顺序发。");
    const result = updateStoryboardSource(previous, {
      ...previous,
      source: revision,
      boards: [],
    });
    expect(result.replacedLockedShots).toBe(0);
    expect(
      result.document.boards[0].scenes[0].segments[0].shots[0]
    ).toMatchObject(firstShot);
    validateStoryboardDocument(result.document);
  });

  it("仅变空行可重绑来源，删除一场时保留同集其他镜头", () => {
    const previous = createDocument();
    const withSpaces = updateStoryboardSource(previous, {
      ...previous,
      source: "\n" + source,
      boards: [],
    });
    expect(withSpaces.rebuiltSceneCount).toBe(0);
    expect(
      withSpaces.document.boards[0].scenes[1].segments[0].shots[0].sourceLine
    ).toBe(9);
    const sourceWithoutOpening =
      "第一集\n" + source.slice(source.indexOf("1-2"));
    const afterRemoval = updateStoryboardSource(previous, {
      ...previous,
      source: sourceWithoutOpening,
      boards: [],
    });
    expect(afterRemoval.document.boards[0].scenes[0].reviewAfterEdit).toBe(
      true
    );
    expect(afterRemoval.document.boards[1].scenes[0].reviewAfterEdit).toBe(
      true
    );
    validateStoryboardDocument(afterRemoval.document);
  });
});

describe("时间分镜编辑与对白预检", () => {
  it("编辑镜长后保持连续码，分段符合上限，超时可直达原文和镜头", () => {
    const doc = createDocument();
    const board = doc.boards[0];
    const shot = board.scenes[0].segments
      .flatMap((segment) => segment.shots)
      .find((value) => value.dialogue)!;
    const edited = applyShotEdits(
      board,
      {
        [shot.id]: {
          visual: "切到她手上的欠薪单",
          durationMs: 1000,
          locked: true,
        },
      },
      false
    );
    expect(inspectStoryboardTiming(edited)).toContainEqual(
      expect.objectContaining({
        kind: "speech",
        shotId: shot.id,
        sourceLine: shot.sourceLine,
        availableMs: 1000,
      })
    );
    const enough = applyShotEdits(
      edited,
      { [shot.id]: { durationMs: 15000, measuredSpeechMs: 2120 } },
      false
    );
    expect(enough.scenes[0].segments).toHaveLength(2);
    expect(
      inspectStoryboardTiming(enough).some((issue) => issue.kind === "speech")
    ).toBe(false);
    validateStoryboardDocument({ ...doc, boards: [enough] });
    expect(() =>
      applyShotEdits(edited, { [shot.id]: { durationMs: 15001 } }, false)
    ).toThrow("段长");
    expect(() =>
      applyShotEdits(edited, { [shot.id]: { dialogue: "改正文" } }, false)
    ).toThrow("原文");
  });

  it("试读时长可清除，编辑台词会撤销试读，人工确认连戏保留镜头", () => {
    const board = createDocument().boards[0];
    const scene = board.scenes[0];
    scene.reviewAfterEdit = true;
    const shot = scene.segments
      .flatMap((segment) => segment.shots)
      .find((value) => value.dialogue)!;
    shot.measuredSpeechMs = 250;
    const revised = applyShotEdits(
      board,
      { [shot.id]: { dialogue: "不同的台词。" } },
      true
    );
    expect(
      revised.scenes[0].segments
        .flatMap((segment) => segment.shots)
        .find((value) => value.id === shot.id)?.measuredSpeechMs
    ).toBeUndefined();
    expect(
      inspectStoryboardTiming(
        verifyStoryboardContinuity(revised, scene.id)
      ).some((issue) => issue.kind === "continuity")
    ).toBe(false);
  });
});
