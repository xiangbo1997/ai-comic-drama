import { describe, expect, it } from "vitest";
import type { AssetSetMember } from "@/lib/assets/sets";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";
import {
  compileMuseTaskPrompt,
  planMuseGeneration,
} from "@/lib/muse-task-planner";
import type { VideoBoardCard } from "@/lib/video-board";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import {
  addClipAsset,
  linkClipAssets,
  removeClipAsset,
  swapClipAsset,
} from "@/lib/video-clip-assets";

const image = (name: string, kind: "character" | "location" | "prop") => ({
  id: "ref-" + name,
  type: "image" as const,
  alias: `@${name}-1`,
  name,
  kind,
  assetId: "asset-" + name,
  mediaId: "media-" + name,
  contentHash: "h".repeat(64),
  purpose: "主图",
});
const raincoat = {
  type: "image" as const,
  name: "沈桂兰",
  kind: "character" as const,
  assetId: "asset-沈桂兰",
  mediaId: "media-雨衣",
  contentHash: "r".repeat(64),
  purpose: "雨夜的雨衣",
};
const letter = { ...image("旧借条", "prop"), id: undefined, alias: undefined };
const base = {
  id: "clip",
  title: "第一段",
  duration: 8,
  aspectRatio: "9:16",
  sourceSceneIds: [],
  references: [image("沈桂兰", "character"), image("客厅", "location")],
  prompt: [
    "本段资产：@沈桂兰-1 @客厅-1",
    "镜头 1：",
    "本镜资产：@沈桂兰-1 @客厅-1",
    "沈桂兰推门进来。",
    "镜头 2：",
    "本镜资产：@客厅-1",
    "桌上放着旧借条。",
  ].join("\n"),
  direction: {
    shots: [
      { focus: "沈桂兰推门", referenceIds: ["ref-沈桂兰", "ref-客厅"] },
      { focus: "桌上的旧借条", referenceIds: ["ref-客厅"] },
    ],
  },
} as unknown as VideoBoardCard;
const sent = (card: VideoBoardCard) =>
  compileVideoBoardCardPrompt(card, "jimeng-cli").attachments.map(
    ({ mediaId }) => mediaId
  );

describe("这一段用到的素材", () => {
  it("换一身衣服后，发给模型的就是那一身，台词和镜头勾选不变", () => {
    const next = swapClipAsset(base, "ref-沈桂兰", raincoat);
    expect(sent(next)).toEqual(["media-雨衣", "media-客厅"]);
    expect(next.prompt).toBe(base.prompt);
    expect(next.direction).toEqual(base.direction);
    expect(next.references[0]).toMatchObject({
      id: "ref-沈桂兰",
      purpose: "雨夜的雨衣",
    });
  });

  it("换成四个角度的拼图时，不再拿它当开场画面", () => {
    const next = swapClipAsset(
      { ...base, startImageReferenceId: "ref-沈桂兰" },
      "ref-沈桂兰",
      { ...raincoat, imageLayout: CHARACTER_SHEET_INTENT }
    );
    expect(next.startImageReferenceId).toBeUndefined();
  });

  it("加一样只放进提到它的镜头，资产行跟着更新", () => {
    const next = addClipAsset(base, letter);
    const added = next.references.at(-1)!;
    expect(next.direction?.shots.map((shot) => shot.referenceIds)).toEqual([
      ["ref-沈桂兰", "ref-客厅"],
      ["ref-客厅", added.id],
    ]);
    expect(next.prompt).toContain(`本镜资产：@客厅-1 ${added.alias}`);
    expect(sent(next)).toContain("media-旧借条");
  });

  it("说过这段不用的，同名图做好了也不会自动放回来；再加就恢复", () => {
    const removed = removeClipAsset(base, "ref-沈桂兰");
    expect(sent(removed)).toEqual(["media-客厅"]);
    expect(removed.prompt).not.toContain("@沈桂兰");
    expect(removed.prompt).toContain("沈桂兰推门进来。");
    const need = {
      cardId: "clip",
      kind: "character" as const,
      name: "沈桂兰",
      message: "还没有选好的图。",
    };
    const catalog = [
      {
        name: "沈桂兰",
        kind: "character",
        assetId: "asset-沈桂兰",
        revisionId: "r1",
        definition: {},
        images: [
          {
            variantId: "v1",
            variantName: "主图",
            mediaId: "media-沈桂兰",
            contentHash: "h".repeat(64),
            autoBind: true,
          },
        ],
      },
    ] as AssetSetMember[];
    expect(linkClipAssets([removed], [need], catalog).added).toBe(0);
    const empty = { ...removed, unusedAssets: undefined };
    const linked = linkClipAssets([empty], [need], catalog);
    expect(linked.added).toBe(1);
    expect(linked.cards[0].prompt).toContain("@沈桂兰");
    expect(linked.cards[0].direction?.shots[0].referenceIds).toHaveLength(2);
    expect(addClipAsset(removed, raincoat).unusedAssets).toBeUndefined();
  });

  it("导演排好的 Muse 片段换图后重新编排，作者改过的字不覆盖", () => {
    const card = {
      ...base,
      direction: {
        shots: [
          {
            seconds: 4,
            size: "中景",
            referenceIds: ["ref-沈桂兰", "ref-客厅"],
            continuityPlan: {
              version: 1,
              cast: [{ id: "c1", name: "沈桂兰", aliases: [] }],
              visible: ["沈桂兰"],
              props: [],
              dialogueLines: [],
              action: "推门进来，停住",
            },
          },
        ],
      },
    } as unknown as VideoBoardCard;
    const plan = planMuseGeneration(card)!;
    const drafted = { ...card, generationPlan: plan };
    const planned = {
      ...drafted,
      prompt: compileMuseTaskPrompt(drafted, plan.tasks[0]),
    };
    const removed = removeClipAsset(planned, "ref-客厅");
    expect(removed.generationPlan).toBeDefined();
    expect(removed.prompt).toBe(
      compileMuseTaskPrompt(removed, planMuseGeneration(removed)!.tasks[0])
    );
    const edited = { ...planned, prompt: "我自己写的。" };
    expect(removeClipAsset(edited, "ref-客厅").prompt).toBe("我自己写的。");
  });
});
