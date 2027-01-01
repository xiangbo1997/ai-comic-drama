import { describe, expect, it } from "vitest";
import { pilot } from "../fixtures/muse-performance";
import {
  attachVoiceSamples,
  missingVoiceSpeakers,
  museCardSpeakers,
  withMuseMedia,
} from "@/lib/muse-voice-samples";
import { compileMuseTaskPrompt, museTaskCards } from "@/lib/muse-task-planner";
import { prepareDirectorCard } from "@/lib/director-preparation";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import type { AssetSetMember } from "@/lib/assets/sets";
import type { VideoBoardCard } from "@/lib/video-board";

const cards = () =>
  [0, 3, 8].map((i) => {
    const card = pilot().cards[i];
    card.title = "片段" + i;
    card.references.forEach((r, n) => (r.alias = "@参考-" + n));
    return museTaskCards(prepareDirectorCard(card).card, false, true)[0];
  });
const member = (assetId: string, voiceId?: string) =>
  ({
    assetId,
    revisionId: "r",
    kind: "character",
    name: assetId,
    definition: voiceId
      ? { voiceId, voiceName: voiceId + "名", voiceProvider: "volcano" }
      : {},
    images: [],
  }) as unknown as AssetSetMember;
const sample = (assetId: string, n = 1) => ({
  assetId,
  media: {
    id: `00000000-0000-4000-8000-00000000000${n}`,
    kind: "audio" as const,
    name: "样本" + n,
    contentHash: String(n).repeat(64),
  },
});

describe("角色声音样本", () => {
  it("列出说话角色、卡片数和是否选过音色", () => {
    expect(
      missingVoiceSpeakers(cards(), [member("兰", "v1"), member("丽")])
    ).toEqual([
      { assetId: "兰", name: "兰", cards: 2, voiceName: "v1名" },
      { assetId: "丽", name: "丽", cards: 1 },
    ]);
  });

  it("挂到本人说话的卡片，正文不变并能重新核对，再次执行不重复", () => {
    const before = cards();
    const first = attachVoiceSamples(before, [sample("兰")]);
    expect(first.attached).toBe(2);
    expect(first.skipped).toEqual([]);
    expect(first.cards[1]).toBe(before[1]);
    expect(first.cards[0].muse?.media).toEqual([
      { ...sample("兰").media, role: "兰" },
    ]);
    expect(first.cards[0].prompt).toBe(before[0].prompt);
    expect(
      compileVideoBoardCardPrompt(first.cards[0], "muse2api").submissionPrompt
    ).toContain("兰的嗓音用 @Audio1。");
    expect(attachVoiceSamples(first.cards, [sample("兰")]).attached).toBe(0);
    expect(missingVoiceSpeakers(first.cards, [])).toHaveLength(1);
  });

  it("后期配音和编辑卡不处理，生成中、已满和自备声音的卡不改", () => {
    const [card] = cards();
    const dub = structuredClone(card);
    dub.direction!.shots[0].continuityPlan!.audioMode = "post_dub";
    expect(museCardSpeakers(dub).size).toBe(0);
    expect(
      museCardSpeakers({ ...card, muse: { media: [], mode: "edit" } }).size
    ).toBe(0);
    const busy = attachVoiceSamples([card], [sample("兰")], () => true);
    expect(busy).toMatchObject({ attached: 0, cards: [card] });
    expect(busy.skipped[0]).toContain("正在生成");
    const own = {
      ...card,
      muse: { media: [{ ...sample("兰", 2).media, role: "兰" }] },
    };
    expect(attachVoiceSamples([own], [sample("兰")]).cards[0]).toBe(own);
    const files = Array.from({ length: 7 }, (_, i) => ({
      ...sample("x", i + 2).media,
      kind: "file" as const,
    }));
    const full = withMuseMedia(card, { media: files });
    const result = attachVoiceSamples([full], [sample("兰")]);
    expect(result.attached).toBe(0);
    expect(result.skipped[0]).toContain("附件已满");
  });

  it("旧版正文随附件重新计算，作者改过的正文原样保留", () => {
    const [card] = cards();
    const old: VideoBoardCard = {
      ...card,
      generationPlan: { ...card.generationPlan!, promptVersion: 2 },
    };
    old.prompt = compileMuseTaskPrompt(old, old.generationPlan!.tasks[0]);
    const next = withMuseMedia(old, {
      media: [{ ...sample("兰").media, role: "兰" }],
    });
    expect(next.generationPlan?.promptVersion).toBe(2);
    expect(() => compileVideoBoardCardPrompt(next, "muse2api")).not.toThrow();
    const edited = { ...old, prompt: old.prompt + "作者补充" };
    expect(withMuseMedia(edited, { media: [] }).prompt).toBe(edited.prompt);
  });
});
