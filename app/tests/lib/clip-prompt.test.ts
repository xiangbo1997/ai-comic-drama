import { describe, expect, it } from "vitest";
import {
  assetImageName,
  cleanImageName,
  lookImageNames,
  uploadImageName,
} from "@/lib/assets/image-name";
import {
  clipPieces,
  clipText,
  clipView,
  mentionClipAsset,
  writeClipText,
} from "@/lib/clip-prompt";
import type { VideoBoardCard } from "@/lib/video-board";
import type { VideoBoardReferenceCandidate } from "@/lib/video-board-references";
import {
  removeClipAsset,
  renameClipAsset,
  swapClipAsset,
  syncImageNames,
} from "@/lib/video-clip-assets";
import { episodeMentionIssue } from "@/lib/video-board-shot-mentions";

const picture = (
  name: string,
  look: string,
  kind: "character" | "location" | "prop" = "character"
): VideoBoardReferenceCandidate => ({
  type: "image",
  name,
  title: look ? `${name}-${look}` : name,
  kind,
  assetId: name,
  revisionId: "r",
  variantId: name + look,
  mediaId: name + look,
  contentHash: name + look,
  purpose: look || "主参考",
});
const ref = (item: VideoBoardReferenceCandidate) => ({
  ...item,
  id: item.mediaId!,
  alias: `@${item.title}`,
});
const woman = ref(picture("王秀莲", "常态"));
const room = ref(picture("周家堂屋", "基础场景", "location"));
const prompt = [
  "本段资产：@王秀莲-常态 @周家堂屋-基础场景",
  "全片统一：真实摄影。",
  "",
  "周家堂屋，傍晚。",
  "",
  "镜头 1：",
  "本镜资产：@王秀莲-常态 @周家堂屋-基础场景",
  "王秀莲（@王秀莲-常态）掀开锅盖。",
  "承接上一动作。",
  "",
  "镜头 2：",
  "本镜资产：@周家堂屋-基础场景",
  "空屋子。",
  "承接上一动作。",
].join("\n");
const card = {
  id: "c",
  title: "第 1 段",
  prompt,
  duration: 8,
  aspectRatio: "9:16",
  sourceSceneIds: [],
  references: [woman, room],
  direction: {
    shots: [{ referenceIds: [woman.id, room.id] }, { referenceIds: [room.id] }],
  },
} as unknown as VideoBoardCard;

describe("给作者改的文字", () => {
  it("不显示给程序看的行，原样写回时一个字都不变", () => {
    const shown = clipText(prompt);
    expect(shown.text).not.toMatch(/资产：|承接上一动作|全片统一/u);
    expect(shown.rules).toBe("全片统一：真实摄影。");
    const back = writeClipText(card, { text: shown.text });
    expect(clipText(back.prompt)).toEqual(shown);
    expect(writeClipText(back, { text: shown.text }).prompt).toBe(back.prompt);
    expect(episodeMentionIssue(back)).toBeUndefined();
  });
  it("在第 2 镜 @ 一样素材，只有第 2 镜参考它", () => {
    const { card: next, alias } = mentionClipAsset(
      card,
      picture("铁锅", "", "prop")
    );
    expect(alias).toBe("@铁锅");
    const pot = next.references.at(-1)!;
    const written = writeClipText(next, {
      text: clipText(prompt).text.replace("空屋子。", `${alias}在灶上冒气。`),
    });
    expect(
      written.direction?.shots.map(({ referenceIds }) => referenceIds)
    ).toEqual([
      [woman.id, room.id],
      [room.id, pot.id],
    ]);
    expect(episodeMentionIssue(written)).toBeUndefined();
  });
  it("删掉一个镜头标题也不拦着，改用整段的图", () => {
    const written = writeClipText(card, { text: "王秀莲掀开锅盖。" });
    expect(written.prompt).not.toContain("本镜资产");
  });
  it("名字也画成小图，一镜一次，那一镜不用它的图就不画", () => {
    const text =
      "王秀莲进门。\n镜头 1：\n王秀莲看王秀莲。\n镜头 2：\n王秀莲走。";
    const pieces = clipView(text, card);
    expect(pieces.map((piece) => piece.text).join("")).toBe(text);
    expect(
      pieces.flatMap((piece, index) =>
        piece.referenceId ? [[index, piece.text]] : []
      )
    ).toEqual([
      [0, "王秀莲"],
      [3, "王秀莲"],
    ]);
    expect(
      clipView("王秀莲（@王秀莲-常态）笑。", card).filter(
        ({ mention }) => mention
      )
    ).toHaveLength(1);
  });
  it("没认出来的 @ 单独标出来", () => {
    expect(
      clipPieces("王秀莲@王秀莲-常态看@猫", [woman]).map((piece) => [
        piece.text,
        piece.referenceId,
      ])
    ).toEqual([
      ["王秀莲", undefined],
      ["@王秀莲-常态", woman.id],
      ["看", undefined],
      ["@猫", undefined],
    ]);
  });
});

describe("句子和这一段用到的保持一致", () => {
  it("换造型时整段的名字一起换", () => {
    const next = swapClipAsset(card, woman.id, picture("王秀莲", "雨衣"));
    expect(next.prompt).toContain("王秀莲（@王秀莲-雨衣）掀开锅盖");
    expect(next.prompt).not.toContain("常态");
    expect(episodeMentionIssue(next)).toBeUndefined();
  });
  it("换成另一个人时，句子里换成新的图", () => {
    const next = swapClipAsset(card, woman.id, picture("李桂芬", "常态"));
    expect(next.prompt).toContain("（@李桂芬-常态）掀开锅盖");
    expect(next.prompt).not.toContain("@王秀莲");
    expect(next.direction?.shots[0].referenceIds).toContain(
      next.references.find(({ name }) => name === "李桂芬")!.id
    );
    expect(episodeMentionIssue(next)).toBeUndefined();
  });
  it("这段不用它时，句子还读得通", () => {
    const next = removeClipAsset(card, woman.id);
    expect(next.prompt).toContain("王秀莲掀开锅盖。");
    expect(next.prompt).not.toContain("（）");
  });
  it("旧的编号换成图名，拍过的不动，改名也一样", () => {
    const old = {
      ...card,
      prompt: prompt.replaceAll("@王秀莲-常态", "@王秀莲-1"),
      references: [{ ...woman, title: undefined, alias: "@王秀莲-1" }, room],
    };
    const catalog = [picture("王秀莲", "常态")];
    expect(syncImageNames([old], catalog, new Set())[0].prompt).toBe(prompt);
    expect(syncImageNames([old], catalog, new Set(["c"]))[0]).toBe(old);
    expect(syncImageNames([card], catalog, new Set())[0]).toBe(card);
    expect(renameClipAsset(card, woman.id, "妈妈").prompt).toContain(
      "王秀莲（@妈妈）掀开锅盖"
    );
  });
});

describe("每张图的名字", () => {
  const media = (id: string, name?: string) => ({
    id,
    name,
    technicalStatus: "valid",
    createdAt: `2027-01-0${id}T00:00:00Z`,
  });
  const base = {
    id: "b",
    name: "主参考",
    role: "base",
    axes: {},
    selectedMediaId: "2",
    media: [media("3", "自己起的"), media("2"), media("1")],
  };
  const asset = { kind: "character" as const, name: "王秀莲" };
  it("主图叫常态，候选写第几张，作者起的名字优先", () => {
    expect(
      ["1", "2", "3"].map((id) =>
        assetImageName(
          asset,
          [base],
          base,
          base.media.find((item) => item.id === id)!
        )
      )
    ).toEqual(["王秀莲-常态，第 1 张", "王秀莲-常态", "自己起的"]);
  });
  it("场景、道具和重名的样子", () => {
    const look = (id: string, name: string, role = "derived") => ({
      id,
      name,
      role,
      axes: {},
    });
    expect([
      ...lookImageNames({ kind: "location", name: "周家堂屋" }, [
        look("a", "主参考", "base"),
        look("b", "深夜"),
        look("c", "深夜"),
      ]).values(),
    ]).toEqual(["周家堂屋-基础场景", "周家堂屋-深夜", "周家堂屋-深夜2"]);
    expect([
      ...lookImageNames({ kind: "prop", name: "铁锅" }, [
        look("a", "主参考", "base"),
      ]).values(),
    ]).toEqual(["铁锅"]);
  });
  it("看不懂的文件名不拿来当名字", () => {
    for (const name of [
      "image-1 (48).png",
      "IMG_2031.JPG",
      "CleanShot 2027-01-02 at 9.46.27 AM@2x.png",
      "微信图片_20260101.jpg",
      "1735800000.png",
      "3f2504e0-4f89-11d3-9a0c-0305e82c3301.png",
    ])
      expect(uploadImageName(name, "第 1 段参考图")).toBe("第 1 段参考图");
    expect(uploadImageName("王秀莲雨衣.png", "x")).toBe("王秀莲雨衣");
    expect(uploadImageName("image of kitchen.png", "x")).toBe(
      "image of kitchen"
    );
    expect(cleanImageName(" @铁锅\n ")).toBe("铁锅");
  });
});
