import { describe, expect, it } from "vitest";
import { pilot } from "../fixtures/muse-performance";
import {
  compileMuseTaskPrompt,
  museGenerationPlanSchema,
  museExecutionIssue,
  museTaskCards,
} from "@/lib/muse-task-planner";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import { videoBoardInputCheck } from "@/lib/video-board-generation";
import type { VideoBoardCard } from "@/lib/video-board";

const voice = (role: string, n: number) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  kind: "audio" as const,
  name: role + "样本",
  contentHash: String(n).repeat(64),
  role,
});

// 兰问、国答。借用首场的两镜，换成普通场次的镜号。
function exchange(): VideoBoardCard {
  const { cards } = pilot();
  const [ask, answer] = [cards[0], cards[5]].map((c) => structuredClone(c));
  const shots = [ask.direction!.shots[0], answer.direction!.shots[0]];
  const people = [...shots[0].stateBefore!.characters];
  people.push({
    ...structuredClone(people[0]),
    name: "国",
    characterId: "国",
    screenSide: "right",
    position: "床尾",
  });
  for (const a of people)
    Object.assign(a, {
      anchorId: a.name + "-anchor",
      pose: "站立",
      facing: a.name === "兰" ? "国" : "兰",
      gaze: a.name === "兰" ? "国" : "兰",
    });
  const cast = ["兰", "国"].map((id) => ({ id, name: id, aliases: [] }));
  const references = [
    ask.references[0],
    answer.references[0],
    ask.references[1],
  ];
  let at = 0;
  shots.forEach((s, i) => {
    s.lens = "50mm";
    s.position = i ? "国正面" : "兰正面";
    s.size = "近景";
    s.movement = "固定";
    s.composition = "单人居中";
    s.referenceIds = references.map((r) => r.id);
    s.stateBefore = {
      ...structuredClone(shots[0].stateBefore!),
      characters: structuredClone(people),
      props: [],
    };
    s.stateAfter = structuredClone(s.stateBefore);
    s.cues!.audio!.delivery = "onscreen";
    const p = s.continuityPlan!;
    p.cast = cast;
    p.visible = ["兰", "国"];
    p.props = [];
    p.action = i ? "国低头避开" : "兰看着国";
    p.characterReferences = undefined;
    if (i) p.previousShotId = "2-1/S1";
  });
  return {
    ...ask,
    id: "pair",
    title: "问答",
    references: references.map((r, i) => ({ ...r, alias: "@参考-" + (i + 1) })),
    direction: { shots },
    shotSources: shots.map((s, i) => {
      const startMs = at;
      at += Math.round(s.seconds! * 1000);
      return {
        ...ask.shotSources![0],
        sceneId: "2-1",
        shotId: "2-1/S" + (i + 1),
        startMs,
        endMs: at,
      };
    }),
    duration: Math.ceil(at / 1000),
  };
}
const config = { protocol: "muse2api", model: "muse-video-2.0" };

describe("两人对白同段", () => {
  it("新卡按一场戏连续拍，旧的两人同段写法仍可复算", () => {
    const [take] = museTaskCards(exchange(), false, true);
    expect(take.generationPlan?.promptVersion).toBe(5);
    expect(take.direction!.shots).toHaveLength(2);
    expect(museExecutionIssue(take, take.references)).toBe(
      museExecutionIssue(
        museTaskCards(exchange(), false, true, true)[0],
        take.references
      )
    );
    const cards = museTaskCards(exchange(), false, true, true);
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card.generationPlan).toMatchObject({
      dialoguePair: true,
      promptVersion: 4,
      shootingUnit: true,
    });
    expect(museGenerationPlanSchema.parse(card.generationPlan)).toEqual(
      card.generationPlan
    );
    expect(card.prompt).toContain(
      "第1镜，0–4.2秒，近景，从国肩后拍兰，国只露肩背"
    );
    expect(card.prompt).toContain(
      "第2镜，4.2–7秒，近景，从兰肩后拍国，兰只露肩背"
    );
    expect(card.prompt).toContain(
      "兰用普通话说：“哥，妈手术费三万，你去交吧。”，口型同步，国闭口听"
    );
    expect(card.prompt).toContain(
      "国用普通话说：“听你嫂子的。”，口型同步，兰闭口听"
    );
    expect(card.prompt).not.toMatch(/不要|不加|禁止/u);
  });

  it("挂上两人的声音样本后正文不变，提交稿不超 400 字并通过核对", () => {
    const [card] = museTaskCards(exchange(), false, true, true);
    const withVoice = {
      ...card,
      muse: { media: [voice("兰", 1), voice("国", 2)] },
    };
    const compiled = compileVideoBoardCardPrompt(withVoice, "muse2api");
    expect(compiled.sourcePrompt).toBe(card.prompt);
    expect(compiled.submissionPrompt).toContain("兰的嗓音用 @Audio1。");
    expect(compiled.submissionPrompt).toContain("国的嗓音用 @Audio2。");
    expect(compiled.submissionPrompt.length).toBeLessThanOrEqual(400);
    expect(videoBoardInputCheck(withVoice, compiled, config).issue).toBeNull();
    expect(
      compileVideoBoardCardPrompt(
        JSON.parse(JSON.stringify(withVoice)),
        "muse2api"
      )
    ).toEqual(compiled);
  });

  it("去掉标记或改成不合条件的内容时拦下", () => {
    const [card] = museTaskCards(exchange(), false, true, true);
    const unmarked = {
      ...card,
      generationPlan: { ...card.generationPlan!, dialoguePair: undefined },
    };
    expect(() => compileVideoBoardCardPrompt(unmarked, "muse2api")).toThrow(
      /拆为独立生成卡/
    );
    const long = structuredClone(card);
    long.direction!.shots[1].seconds = 8;
    expect(() => compileVideoBoardCardPrompt(long, "muse2api")).toThrow(
      /拆为独立生成卡/
    );
  });

  it("画外声、后期配音、超 400 字和首场试拍都不合并", () => {
    const change = (edit: (card: VideoBoardCard) => void) => {
      const card = exchange();
      edit(card);
      return museTaskCards(card, false, true, true).length;
    };
    const plans = (c: VideoBoardCard) =>
      c.direction!.shots.map((s) => s.continuityPlan!);
    expect(
      change((c) => {
        const line = plans(c)[1].dialogueLines?.[0];
        if (line)
          Object.assign(line, { delivery: "offscreen", lipSync: false });
        else c.direction!.shots[1].cues!.audio!.delivery = "offscreen";
      })
    ).toBe(2);
    expect(
      change((c) => plans(c).forEach((p) => (p.audioMode = "post_dub")))
    ).toBe(2);
    expect(
      change((c) => (plans(c)[0].action = "兰看着国" + "慢慢走近".repeat(50)))
    ).toBe(2);
    expect(
      change((c) =>
        c.shotSources!.forEach((s, i) => {
          s.sceneId = "1-1";
          s.shotId = "1-1/S" + (i + 1);
        })
      )
    ).toBe(2);
  });

  it("第三版声音说明简短，第二版卡片仍用原说明", () => {
    const [card] = museTaskCards(exchange(), true, true);
    const old: VideoBoardCard = {
      ...card,
      generationPlan: { ...card.generationPlan!, promptVersion: 2 },
      muse: { media: [voice("兰", 1)] },
    };
    old.prompt = compileMuseTaskPrompt(old, old.generationPlan!.tasks[0]);
    const text = compileVideoBoardCardPrompt(old, "muse2api").submissionPrompt;
    expect(text).toContain("@Audio1 仅参考角色「兰」的说话音色和语气");
    expect(text).toContain("普通话说一次");
  });
});
