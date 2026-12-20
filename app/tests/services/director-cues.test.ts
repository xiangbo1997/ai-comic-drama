import { describe, expect, it, vi } from "vitest";
import { directorV2Fixture } from "../fixtures/timed-director-v2";
import {
  applyStoryboardDirection,
  storyboardDirectorInput,
  storyboardDirectorPrompt,
} from "@/services/timed-storyboard-director";
import {
  assertBoardTiming,
  parseTraditionalScript,
  timedEpisodeSchema,
  timedShotDirectionVisual,
} from "@/lib/timed-storyboard";
import {
  directionStateSchema,
  formatTimedDirectionCues,
  storyboardReplanSchema,
  timedDirectionCuesSchema,
} from "@/lib/timed-storyboard-direction";
import { draftScenes, boardScenes } from "@/services/creation-series-source";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const acting = {
  name: "周砚",
  emotion: "迟疑",
  emotion_intensity: 0.45,
  facial_expression: "抿唇",
  eye_direction: "从桌面移到林昭",
  body_language: "肩膀微收",
  speaking_style: "听，不开口",
  movement_speed: "先停再慢抬眼",
  emotional_transition: "从回避到正视",
};
const cues = {
  beat: "reaction" as const,
  cutReason: "目光落定，转到悬停的手指",
  acting: [acting],
  audio: {
    delivery: "offscreen" as const,
    ambient: "室内底声",
    music: "无",
    sfx: "衣料声",
    speechStartMs: 400,
    speechEndMs: 2200,
  },
};

function plan() {
  const { board, episode, candidate, options } = directorV2Fixture();
  const input = storyboardDirectorInput(board, episode, options);
  const shot = candidate.scenes[0].segments[0].shots[1];
  Object.assign(shot.direction, structuredClone(cues));
  const run = () =>
    applyStoryboardDirection(
      board,
      input,
      storyboardReplanSchema.parse(candidate),
      options
    );
  return { input, shot, run, candidate };
}

describe("导演节拍随镜头进入制作", () => {
  it("八项表演、节拍、电话声和切点有结构，制作时不让听者代读", () => {
    const { run, input } = plan();
    expect(storyboardDirectorPrompt(input)).toContain("emotional_transition");
    const board = timedEpisodeSchema.parse(run());
    const shot = board.scenes[0].segments[0].shots[1];
    expect(shot.direction).toMatchObject(cues);
    const visual = timedShotDirectionVisual(shot);
    expect(visual).toContain("从回避到正视");
    expect(visual).toContain("400–2200ms");
    expect(visual).toContain(cues.cutReason);
    const rows = boardScenes(
      board,
      ["林昭", "周砚"].map((name) => ({ id: name, name, aliases: [name] }))
    );
    expect(rows[1].dialogue).toBe("VO：林昭：你签过字。");
    expect(rows[1].sceneCharacters).toEqual([
      { characterId: "周砚", dialogue: null },
    ]);
    expect(rows[1].description).toContain(acting.facial_expression);
    expect(formatTimedDirectionCues({})).toBe("");
  });
  it("旧导演稿保留对白和已有意图，未填写的表演不虚构", () => {
    const { board, episode, candidate, options } = directorV2Fixture();
    const result = applyStoryboardDirection(
      board,
      storyboardDirectorInput(board, episode, options),
      candidate,
      options
    );
    expect(result.scenes[0].segments[0].shots[1].direction).toMatchObject({
      beat: "reaction",
      audio: { delivery: "offscreen" },
    });
    expect(
      result.scenes[0].segments[0].shots[1].direction?.acting
    ).toBeUndefined();
  });
  it("拒绝非出镜者的表演、非法强度和错误的声源", () => {
    const { shot, run } = plan();
    expect(
      timedDirectionCuesSchema.safeParse({
        acting: [{ ...acting, emotion_intensity: 1.5 }],
      }).success
    ).toBe(false);
    shot.direction.acting = [{ ...acting, name: "陌生人" }];
    expect(run).toThrow(/表演/);
    shot.direction.acting = [acting];
    shot.direction.audio = { ...cues.audio, delivery: "onscreen" };
    expect(run).toThrow(/声源/);
  });
  it("对白时间窗必须容纳实读或估时，缩短镜头后重新核对", () => {
    const { shot, run } = plan();
    shot.direction.audio = { ...cues.audio, speechEndMs: 500 };
    expect(run).toThrow(/对白时间/);
    shot.direction.audio = { ...cues.audio, speechEndMs: 5500 };
    expect(run).toThrow(/对白时间/);
    shot.direction.audio = cues.audio;
    const edited = run();
    edited.scenes[0].segments[0].shots[1].endMs = 5200;
    expect(() => assertBoardTiming(edited)).toThrow(/对白时间/);
  });
  it("继承实例和手别，拒绝无持有人却被手持的道具", () => {
    const { run, candidate } = plan();
    const initial = candidate.scenes[0].initial;
    Object.assign(initial.props[0], {
      instanceId: "contract-1",
      hand: "right",
      isOpen: false,
    });
    const change = candidate.scenes[0].segments[0].shots[0].changes!.props![0];
    change.isOpen = true;
    const visual = timedShotDirectionVisual(
      run().scenes[0].segments[0].shots[0]
    );
    expect(visual).toContain("林昭右手持有");
    expect(visual).toContain("镜末");
    expect(visual).not.toContain("contract-1");
    expect(directionStateSchema.parse(initial).props[0].hand).toBe("right");
    expect(
      run().scenes[0].segments[0].shots[1].stateBefore?.props[0]
    ).toMatchObject({
      instanceId: "contract-1",
      hand: "right",
      isOpen: true,
    });
    change.holder = null;
    change.hand = "right";
    expect(run).toThrow(/持有人/);
  });
  it("无时间分镜时，分开处理镜头运动、画外电话和听者反应", () => {
    const scene = parseTraditionalScript(
      [
        "第1集",
        "1-1 内 日 客厅",
        "△【运镜】固定",
        "△林桂芳看着周岚。",
        "周岚：人走了。",
        "△【运镜】缓慢推近",
        "建平（电话）：没拍也说老房照卖。婚房尾款别提。",
      ].join("\n")
    ).episodes[0].scenes[0];
    const rows = draftScenes(
      scene,
      ["林桂芳", "周岚", "建平"].map((name) => ({
        name,
        aliases: [name],
        id: name,
      }))
    );
    expect(rows.map((r) => r.cameraMovement)).toEqual(["固定", "缓慢推近"]);
    expect(rows[1].shotType).toBe("近景");
    expect(rows[1].dialogue).toBe(
      "VO：建平（电话）：没拍也说老房照卖。婚房尾款别提。"
    );
    expect(rows[1].description).toContain("画外");
    expect(rows[1].description).toContain("反应");
    expect(rows[1].duration).toBeGreaterThan(rows[0].duration);
    expect(rows[1].selectedCharacterIds).not.toContain("建平");
  });
});
