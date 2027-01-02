import { describe, expect, it } from "vitest";
import { museV2Episode11Fixture } from "../fixtures/muse-v2-episode1-1";
import {
  compileMuseTaskPrompt,
  museGenerationPlanSchema,
  museTaskCards,
  planMuseGeneration,
  type MuseGenerationPlan,
} from "@/lib/muse-task-planner";
import {
  compileVideoBoardCardPrompt,
  museRepairSubmission,
} from "@/lib/video-board-shot-mentions";
import type { VideoBoardCard } from "@/lib/video-board";
import { clipText, writeClipText } from "@/lib/clip-prompt";
import { directClip, restoreDirectorText } from "@/lib/video-clip-assets";

type Row = Record<string, unknown>;
// 医院九镜转成画板卡片，只搬运样例已有的内容。
function hospital(index: number): VideoBoardCard {
  const shot = structuredClone(
    museV2Episode11Fixture.shots[index]
  ) as never as {
    shotId: string;
    directorDurationMs: number;
    stateBefore: { state: { characters: Row[]; props: Row[] } };
    stateAfter: { state: { characters: Row[]; props: Row[] } };
    actions: { text: string }[];
    dialogue: Row[];
    camera: Record<string, string>;
    sound: Record<string, string>;
  };
  const state = ({ state }: typeof shot.stateBefore) => ({
    ...state,
    characters: state.characters.map((c) => ({
      ...c,
      characterId: c.id,
      screenSide: c.screen,
    })),
    props: state.props.map((p) => ({ ...p, hand: p.hand ?? undefined })),
  });
  const before = state(shot.stateBefore);
  const cast = before.characters.map((c) => ({
    id: c.characterId,
    name: (c as Row).name as string,
    aliases: [],
  }));
  const names = [...cast.map((c) => c.name), "医院病房"];
  const references = names.map((name, i) => ({
    id: "r" + i,
    type: "image",
    alias: "@" + name,
    name,
    kind: i < cast.length ? "character" : "location",
    mediaId: "m" + i,
  }));
  return {
    id: "card-" + index,
    title: shot.shotId,
    prompt: "",
    duration: 5,
    aspectRatio: "9:16",
    sourceSceneIds: [],
    references,
    shotSources: [
      {
        episodeId: "1",
        sceneId: "1-1",
        shotId: shot.shotId,
        startMs: 0,
        endMs: shot.directorDurationMs,
      },
    ],
    direction: {
      shots: [
        {
          seconds: shot.directorDurationMs / 1000,
          size: shot.camera.size,
          position: shot.camera.position,
          composition: shot.camera.composition,
          movement: shot.camera.movement,
          focus: shot.camera.subject,
          light: "左侧窗光，顶灯补光",
          referenceIds: references.map((r) => r.id),
          stateBefore: before,
          stateAfter: state(shot.stateAfter),
          cues: { audio: { delivery: "onscreen", ...shot.sound } },
          continuityPlan: {
            version: 1,
            cast,
            visible: cast.map((c) => c.name),
            props: [],
            action: shot.actions[0]?.text,
            visual: shot.camera.composition,
            dialogueLines: shot.dialogue.map((l) => ({
              ...l,
              originalLabel: l.speakerName,
              listenerIds: [],
            })),
          },
        },
      ],
    },
  } as unknown as VideoBoardCard;
}
const unit = (card: VideoBoardCard) => museTaskCards(card, false, true)[0];
const first = (card: VideoBoardCard) => card.direction!.shots[0];
// 上线前保存的计划没有提示词版本。
function legacy(card: VideoBoardCard, shootingUnit: boolean): VideoBoardCard {
  const plan = {
    ...planMuseGeneration(card, shootingUnit)!,
    promptVersion: undefined,
  } as MuseGenerationPlan;
  const old = { ...card, generationPlan: plan };
  return { ...old, prompt: compileMuseTaskPrompt(old, plan.tasks[0]) };
}

describe("Muse 提示词补回导演细节", () => {
  it("单段拍摄写入运镜、听者视线、道具归属和动作声", () => {
    const { prompt, generationPlan } = unit(hospital(0));
    expect(generationPlan?.promptVersion).toBe(5);
    expect(museGenerationPlanSchema.parse(generationPlan)).toEqual(
      generationPlan
    );
    for (const text of [
      "沿缴费单方向缓慢前推",
      "王建国在画右看着缴费单",
      "孙丽在画右看着王秀兰",
      "住院缴费通知单，王秀兰右手持有，兄妹之间，递出未交",
      "王建国、孙丽、刘桂芬闭口",
      "没有配乐和字幕",
      "王秀兰（@王秀兰）、王建国（@王建国）、孙丽（@孙丽）",
      "医院病房（@医院病房）",
      "王秀兰用普通话说：“哥，妈手术费三万，你去交吧。”，口型同步",
    ])
      expect(prompt).toContain(text);
    expect(prompt).not.toContain("同一机位");
    expect(prompt.split("哥，妈手术费三万，你去交吧。")).toHaveLength(2);
    expect(prompt.length).toBeLessThanOrEqual(600);
  });

  it("三镜均带运镜，听者各有视线，画外人物没有反应", () => {
    expect(unit(hospital(2)).prompt).toContain(
      "王秀兰右手持有，秀兰胸前，退回"
    );
    const card = hospital(3);
    expect(unit(card).prompt).toMatch(
      /王建国在画右看着手机；王秀兰在画左看着缴费单/u
    );
    first(card).stateBefore!.characters[1].screenSide = "out";
    expect(unit(card).prompt).not.toMatch(/王建国(?:在画右)?看着手机/u);
  });

  it("优先用导演表演，不输出情绪强度和说话方式，没有依据时不编造", () => {
    const card = hospital(3);
    first(card).cues!.acting = [
      {
        name: "王秀兰",
        emotion: "委屈",
        emotion_intensity: 0.6,
        facial_expression: "抿紧嘴唇",
        eye_direction: "目光移向缴费单",
        body_language: "肩膀微收",
        speaking_style: "无对白，轻呼吸",
        movement_speed: "慢",
        emotional_transition: "隐忍",
      },
    ];
    const { prompt } = unit(card);
    expect(prompt).toContain("王秀兰目光移向缴费单，抿紧嘴唇");
    expect(prompt).not.toMatch(/0\.6|委屈|轻呼吸/u);

    const bare = hospital(3);
    for (const actor of first(bare).stateBefore!.characters)
      actor.gaze = "镜头方向";
    first(bare).stateAfter = structuredClone(first(bare).stateBefore);
    const text = unit(bare).prompt;
    expect(text).toContain("王建国、王秀兰闭口");
    expect(text).not.toMatch(/看着|镜头方向/u);
  });

  it("保留以自然开头的具体声音，物件名含视字时仍补方向动词", () => {
    const card = hospital(3);
    first(card).cues!.audio!.sfx = "自然衣物与纸张声";
    first(card).stateBefore!.characters[1].gaze = "电视";
    first(card).stateAfter!.characters[1].gaze = "电视";
    const { prompt } = unit(card);
    expect(prompt).toContain("现场声有自然衣物与纸张声");
    expect(prompt).toContain("王建国在画右看着电视");
  });

  it("补充细节放不下时略去，不会让原来能提交的镜头超限", () => {
    const card = hospital(0);
    first(card).continuityPlan!.action += "，" + "她把手停住".repeat(20);
    first(card).movement = "沿走廊方向" + "慢慢".repeat(150) + "前推";
    const old = legacy(card, true);
    const now = unit(card);
    expect(old.prompt.length).toBeLessThanOrEqual(400);
    expect(now.prompt).not.toContain("沿走廊方向");
    expect(now.prompt).toContain("哥，妈手术费三万，你去交吧。");
    expect(
      compileVideoBoardCardPrompt(now, "muse2api").submissionPrompt.length
    ).toBeLessThanOrEqual(600);
  });

  it("旧卡逐字沿用原写法，补字段和复算不会自动升级", () => {
    const old = legacy(hospital(0), true);
    expect(old.prompt).toBe(
      "真人实拍，同一机位连续拍摄。画面中只有王秀兰、王建国、孙丽、刘桂芬。\n@王秀兰 王秀兰，@王建国 王建国，@孙丽 孙丽，@刘桂芬 刘桂芬，@医院病房 医院病房\n四人中景转双人中近景，床尾偏过道一侧，胸口齐高，左侧窗光，顶灯补光\n王秀兰指向三万元并把缴费单递向王建国\n王秀兰画内口型同步，普通话说一次：“哥，妈手术费三万，你去交吧。”，王建国、孙丽、刘桂芬闭口\n保持人物发型、服装、房间布局与道具归属一致。只保留现场声，不加配乐和字幕，不复刻分栏。动作结束后自然停留，不重复台词或动作。"
    );
    expect(planMuseGeneration(old)!.promptVersion).toBeUndefined();
    expect(compileVideoBoardCardPrompt(old, "muse2api").sourcePrompt).toBe(
      old.prompt
    );
    const long = legacy(hospital(0), false);
    expect(long.prompt).toContain("孙丽，画右，建国身旁，王建国，王秀兰，站立");
    expect(long.prompt).not.toContain("表演：");
    expect(compileVideoBoardCardPrompt(long, "muse2api").sourcePrompt).toBe(
      long.prompt
    );
  });

  it("逐镜写法区分朝向和视线，补听者反应与配乐要求", () => {
    const [{ prompt }] = museTaskCards(hospital(0));
    expect(prompt).toContain(
      "孙丽，画右，建国身旁，面向王建国，看着王秀兰，站立"
    );
    expect(prompt).toContain("表演：王建国看着缴费单；孙丽看着王秀兰");
    expect(prompt).toContain("不加配乐。画面没有字幕");
  });

  it("返工意见放不下时退回精简写法，结果可重复核对", () => {
    const card = unit(hospital(0));
    const { submissionPrompt } = compileVideoBoardCardPrompt(card, "muse2api");
    const short = "保持手部完整";
    expect(
      museRepairSubmission(card, "muse2api", submissionPrompt, short)
    ).toBe(submissionPrompt + "\n" + short);
    const guidance = "修".repeat(600 - submissionPrompt.length);
    const repaired = museRepairSubmission(
      card,
      "muse2api",
      submissionPrompt,
      guidance
    );
    expect(repaired.length).toBeLessThanOrEqual(600);
    expect(repaired).toContain("王秀兰（@Image2 ）");
    expect(repaired).not.toContain("现场声有");
    expect(repaired.endsWith(guidance)).toBe(true);
    expect(
      museRepairSubmission(card, "muse2api", submissionPrompt, guidance)
    ).toBe(repaired);
  });
});

describe("作者直接改过编排写的文字", () => {
  it("照作者的字发，能超过编排的字数上限，也能用回导演写的", () => {
    const card = unit(hospital(0));
    const text =
      clipText(card.prompt).text + "\n" + "王秀兰先看门口。".repeat(60);
    const edited = writeClipText(card, { text });
    expect(edited.promptEdited).toBe(true);
    const sent = compileVideoBoardCardPrompt(edited, "muse2api");
    expect(sent.submissionPrompt).toContain("王秀兰先看门口。");
    expect(sent.submissionPrompt).not.toMatch(/@王秀兰/u);
    expect(sent.submissionPrompt.length).toBeGreaterThan(400);
    expect(directClip(edited, edited.direction).prompt).toBe(edited.prompt);
    const back = restoreDirectorText(edited);
    expect(back.prompt).toBe(card.prompt);
    expect(back).not.toHaveProperty("promptEdited");
  });
});
