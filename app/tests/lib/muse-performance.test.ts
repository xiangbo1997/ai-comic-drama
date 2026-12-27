import { describe, expect, it } from "vitest";
import { compileMusePerformance } from "@/lib/muse-performance";
import type { VideoBoardCard } from "@/lib/video-board";
import type { MuseV2DialogueLine } from "@/lib/muse-v2-contract";
import {
  parseDirectorDecision,
  productionIntent,
} from "@/services/creation-director-decision";

function pilot() {
  const lines: Record<string, MuseV2DialogueLine[]> = {};
  const sheet = new Set(["兰", "丽", "国", "芬"]);
  const actors = ["兰", "国", "丽", "丽", "兰", "国", "芬", "兰", "兰"];
  const dialogue = [
    "哥，妈手术费三万，你去交吧。",
    "",
    "",
    "我们攒的钱得提前还房贷。妈跟你住，你先垫。",
    "",
    "听你嫂子的。",
    "秀兰，你先给妈垫上吧。",
    "",
    "妈，你的退休金呢？",
  ];
  let start = 0;
  const cards = [4150, 1550, 1500, 4777, 1400, 2800, 4200, 2650, 2882].map(
    (ms, i) => {
      const name = actors[i],
        text = dialogue[i],
        shotId = "1-1/S" + (i + 1),
        startMs = start;
      start += ms;
      const state = {
        locationId: "room",
        continuityGroupId: "ward",
        background: "病房",
        light: "日光",
        characters: [
          {
            name,
            characterId: name,
            screenSide: "left",
            position: "床边",
            gaze: "缴费单",
          },
        ],
        props: [
          {
            instanceId: "bill",
            name: "缴费单",
            holder: "兰",
            hand: "right",
            position: "胸前",
            state: "持单",
          },
        ],
      };
      lines[shotId] = text
        ? [
            {
              id: shotId,
              sourceLine: i + 1,
              speakerName: name,
              speakerId: name,
              delivery: "onscreen",
              text,
              lipSync: true,
            },
          ]
        : [];
      const references = [name, "room"].map((id) => ({
        id: id + i,
        kind: id === "room" ? "location" : "character",
        assetId: id,
        name: id,
        type: "image",
        mediaId: id,
        revisionId: "rev",
        variantId: "v",
        contentHash: "a".repeat(64),
      }));
      return {
        id: i === 5 ? "card4" : "card" + i,
        prompt: "原稿",
        aspectRatio: "9:16",
        duration: 5,
        references,
        shotSources: [
          {
            episodeId: "1",
            sceneId: "1-1",
            revisionId: "revision",
            shotId,
            startMs,
            endMs: start,
          },
        ],
        direction: {
          shots: [
            {
              seconds: ms / 1000,
              axis: "A",
              size: "近景",
              movement: "固定",
              composition: "承接S5，968毫秒开口",
              referenceIds: references.map((r) => r.id),
              stateBefore: structuredClone(state),
              stateAfter: state,
              cues: {
                audio: {
                  speechStartMs: [0, 0, 0, 0, 0, 968, 1042, 0, 0][i],
                  speechEndMs: [3285, 0, 0, 4577, 0, 2450, 3950, 0, 2382][i],
                },
              },
              continuityPlan: {
                version: 1,
                sourceLine: i + 1,
                visible: [name],
                cast: [{ name, id: name, aliases: [] }],
                props: ["缴费单"],
                action: i === 2 ? "丽推回缴费单。" : name + "看向缴费单。",
                speaker: text ? name : undefined,
                speakerId: text ? name : undefined,
                dialogue: text || undefined,
                pauseMs: [250, 350, 150, 200, 400, 350, 250, 950, 500][i],
              },
            },
          ],
        },
      } as unknown as VideoBoardCard;
    }
  );
  return { cards, lines, sheet };
}
const compile = ({ cards, lines, sheet }: ReturnType<typeof pilot>) =>
  compileMusePerformance(cards, lines, sheet);

describe("Muse 表演预览", () => {
  it("保留导演稿和台词，按动作、发话和听者反应分组，分别计算三条时间线", () => {
    const data = pilot(),
      original = structuredClone(data.cards);
    const result = compile(data);
    expect(data.cards).toEqual(original);
    expect(result.submissionAuthorized).toBe(false);
    expect(
      result.segments.map((s) => s.shots.map((x) => x.shotId.slice(4)))
    ).toEqual([["S1", "S2"], ["S3", "S4"], ["S5", "S6"], ["S7", "S8"], ["S9"]]);
    const all = result.segments.flatMap((s) => s.shots);
    expect(all[3].durationMs).toBe(5800);
    expect(all[3].directorMs).toBe(4777);
    expect(all[3].speech![0].startMs).toBeGreaterThanOrEqual(all[2].durationMs);
    expect(all[3].speech![0].endMs - all[3].speech![0].startMs).toBeGreaterThan(
      5000
    );
    expect(all[4].editStartMs).toBe(all[3].editStartMs + all[3].editMs);
    expect(all[4].generationStartMs).toBe(
      (result.segments[0].seconds + result.segments[1].seconds) * 1000
    );
    expect(result.directorMs).toBe(25909);
    for (const s of result.segments) {
      expect(s.seconds).toBeLessThanOrEqual(30);
      expect(s.seconds).toBeGreaterThanOrEqual(4);
      expect(s.prompt).not.toMatch(/毫秒|承接S|待补/u);
      expect(s.prompt.match(/@Image\d+/gu)).toHaveLength(s.references.length);
      expect(s.references.filter((r) => r.name === "room")).toHaveLength(1);
      for (const shot of s.shots) {
        expect(shot.actualState).toBeNull();
        for (const line of data.lines[shot.shotId])
          expect(s.prompt.split(line.text)).toHaveLength(2);
        for (const line of shot.speech)
          expect(line.endMs).toBeLessThanOrEqual(shot.startMs + shot.editMs);
      }
    }
  });
  it("越轴、重置与换手打断合并，转头不改变站位", () => {
    for (const change of [
      { axis: "B" },
      { resetReason: "转场" },
      { holder: "国" },
      { hand: "left" },
      { position: "桌面" },
    ]) {
      const data = pilot(),
        shot = data.cards[1].direction!.shots[0];
      if ("axis" in change) shot.axis = "B";
      else if ("resetReason" in change)
        Object.assign(shot.stateBefore!, change);
      else Object.assign(shot.stateBefore!.props[0], change);
      expect(compile(data).segments[0].shots).toHaveLength(1);
    }
  });
  it("不把普通陈设、未绑定的交接道具或重复四栏图当成额外附件", () => {
    const data = pilot();
    const first = compile(data);
    expect(first.missingProps[0].required).toBe(false);
    data.cards[0].direction!.shots[0].stateAfter!.props[0].position =
      "兄妹之间";
    const plan = compile(data);
    expect(plan.missingProps[0].required).toBe(true);
    expect(plan.segments[0].shots[0].checks).toContainEqual(
      expect.objectContaining({ status: "PENDING", field: "prop_reference" })
    );
    expect(plan.segments[0].references.some((r) => r.purpose === "prop")).toBe(
      false
    );
    expect(plan.segments[0].references[0].purposes).toEqual([
      "identity",
      "costume",
    ]);
  });
  it("不为合并压缩长表演，角色转头不打断相邻镜头", () => {
    const data = pilot();
    const shot = data.cards[1].direction!.shots[0];
    shot.stateBefore!.characters[0].gaze = "窗外";
    expect(compile(data).segments[0].shots).toHaveLength(2);
    shot.continuityPlan!.performanceMs = 28000;
    expect(compile(data).segments[0].shots).toHaveLength(1);
    expect(compile(data).segments[1].seconds).toBe(29);
  });
  it("不接受跨场、缺图、超长单镜、说话人和原文差异", () => {
    for (const field of [
      "scope",
      "sheet",
      "length",
      "speaker",
      "text",
      "delivery",
    ]) {
      const data = pilot(),
        source = data.cards[0].shotSources![0];
      if (field === "scope") source.sceneId = "1-2";
      if (field === "sheet") data.sheet.clear();
      if (field === "length") source.endMs = 31000;
      if (field === "speaker") data.lines[source.shotId][0].speakerId = "芬";
      if (field === "text") data.lines[source.shotId][0].text += "。";
      if (field === "delivery")
        data.lines[source.shotId][0].delivery = "offscreen";
      expect(() => compile(data)).toThrow();
    }
  });
  it("自由对话的重编排意图只能预览，不能授权生成", () => {
    const d = parseDirectorDecision(
      '{"intent":"preview_muse_performance","confidence":0.95,"episode":1}',
      "接上刚刚那段表演，给我看看新的节奏"
    );
    expect(d.intent).toBe("preview_muse_performance");
    if (d.intent === "preview_muse_performance")
      expect(productionIntent(d)).toEqual({
        command: "video",
        episode: 1,
        performancePreview: true,
        previewOnly: true,
      });
  });
});
