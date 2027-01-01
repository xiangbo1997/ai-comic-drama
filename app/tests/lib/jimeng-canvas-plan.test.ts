import { describe, expect, it } from "vitest";
import { planJimengCanvas, planJimengClip } from "@/lib/jimeng-canvas-plan";
import {
  emptyVideoBoardDocument,
  type VideoBoardCard,
} from "@/lib/video-board";

const image = (
  name: string,
  kind: "character" | "location" | "prop",
  n = 1
) => ({
  id: `${name}-${n}`,
  type: "image" as const,
  alias: `@${name}-${n}`,
  name,
  kind,
  assetId: `asset-${name}`,
  mediaId: `media-${name}-${n}`,
  contentHash: `hash-${name}-${n}`,
});
const jianguo = image("周建国", "character");
const xiulan = image("王秀莲", "character");
const ward = image("病房", "location");
const notice = image("病危通知书", "prop");
const cast = [
  { id: "c1", name: "周建国", aliases: ["老周"] },
  { id: "c2", name: "王秀莲", aliases: [] },
];
const shot = (seconds: number, visible: string[], dialogue?: string) => ({
  seconds,
  continuityPlan: {
    version: 1 as const,
    cast,
    visible,
    props: [],
    ...(dialogue && { dialogue, speaker: visible[0], speakerId: "c1" }),
  },
});
const card = (patch: Partial<VideoBoardCard> = {}): VideoBoardCard => ({
  id: "card-1",
  title: "第一段",
  prompt:
    "场景：@病房-1\n周建国@周建国-1把@病危通知书-1递给王秀莲@王秀莲-1，说：你签字。",
  references: [notice, jianguo, xiulan, ward],
  duration: 10,
  aspectRatio: "9:16",
  sourceSceneIds: [],
  ...patch,
});
const blocks = (value: VideoBoardCard) =>
  planJimengClip(value, "E01/S01")
    .issues.filter((i) => i.level === "block")
    .map((i) => i.message);

describe("导入即梦画布前的核对", () => {
  it("每个别名都有对应图片，人物在前", () => {
    const clip = planJimengClip(card(), "E01/S01");
    expect(clip.issues).toEqual([]);
    expect(clip.references.map((ref) => ref.alias)).toEqual([
      "周建国",
      "王秀莲",
      "病房",
      "病危通知书",
    ]);
    expect(clip.prompt).toContain(
      "{{周建国}}把{{病危通知书}}递给{{王秀莲}}，说：你签字。"
    );
    expect(clip.prompt).not.toMatch(/[@＠]/u);
    const used = new Set(
      [...clip.prompt.matchAll(/\{\{(.+?)\}\}/gu)].map((m) => m[1])
    );
    expect([...used].sort()).toEqual(
      clip.references.map((ref) => ref.alias).sort()
    );
  });

  it("截图里的问题：人物只有文字，场景为空", () => {
    const messages = blocks(
      card({
        prompt: "沿用，\n@周建国 把@病危通知书-1递给@王秀莲 。",
        references: [notice],
        direction: { shots: [shot(4, ["老周", "王秀莲"])] },
      })
    );
    expect(messages).toEqual(
      expect.arrayContaining([
        "人物“周建国”没有绑定图片，请先选择人物图。",
        "人物“王秀莲”没有绑定图片，请先选择人物图。",
        "没有绑定场景图，请先选择场景。",
        "正文里的 @周建国 没有对应素材，请重新选择。",
        "正文里的场景名称是空的，请补上场景。",
      ])
    );
  });

  it("截图里的问题：镜头合计 13 秒，片段写 10 秒", () => {
    const people = ["周建国", "王秀莲"];
    const clip = planJimengClip(
      card({
        direction: {
          shots: [shot(3, people), shot(3.5, people), shot(6.5, people)],
        },
      }),
      "E01/S01"
    );
    expect(clip.duration).toBe(13);
    expect(clip.issues).toEqual([
      {
        level: "notice",
        message: "镜头合计 13 秒，卡片写的是 10 秒，导入时设为 13 秒。",
      },
    ]);
  });

  it("合计有零头时向上取整，超过上限要求拆分", () => {
    expect(
      planJimengClip(
        card({ direction: { shots: [shot(4.2, []), shot(3, [])] } }),
        "k"
      ).duration
    ).toBe(8);
    expect(
      blocks(card({ direction: { shots: [shot(9, []), shot(7, [])] } }))
    ).toEqual(["镜头合计 16 秒，超过模型上限 15 秒，请拆成两段。"]);
  });

  it("没有写进正文的台词会被拦下", () => {
    expect(
      blocks(card({ direction: { shots: [shot(5, ["周建国"], "别怕。")] } }))
    ).toEqual(["台词“别怕。”没有写进正文，请核对后再导入。"]);
  });

  it("没有图片的素材和超出数量的参考图会被拦下", () => {
    expect(
      blocks(
        card({
          references: [
            jianguo,
            xiulan,
            { ...ward, mediaId: undefined },
            notice,
          ],
        })
      )
    ).toEqual(["场景“病房”还没有可用图片，请先生成或重新选择。"]);
    const extra = Array.from({ length: 6 }, (_, i) => image(`杯${i}`, "prop"));
    expect(
      blocks(card({ references: [jianguo, xiulan, ward, notice, ...extra] }))
    ).toEqual(["共 10 张参考图，模型最多接收 9 张，请移除 1 张。"]);
  });

  it("同名的两张图用不同别名，同一张图只送一次", () => {
    const suit = { ...image("周建国", "character", 2), purpose: "西装" };
    const clip = planJimengClip(
      card({
        references: [
          jianguo,
          suit,
          { ...jianguo, id: "again", alias: "@周建国-3" },
          xiulan,
          ward,
          notice,
        ],
      }),
      "k"
    );
    expect(clip.references.map((ref) => ref.alias)).toEqual([
      "周建国",
      "周建国·西装",
      "王秀莲",
      "病房",
      "病危通知书",
    ]);
  });

  it("Muse 编排过的卡片从导演记录重写，台词逐字且只出现一次", () => {
    const clip = planJimengClip(
      card({
        prompt: "真人实拍，@Image1 按 Muse 写法的正文",
        generationPlan: {} as VideoBoardCard["generationPlan"],
        direction: {
          shots: [
            {
              ...shot(4.5, ["周建国", "王秀莲"], "你签字吧。"),
              referenceIds: [jianguo.id, xiulan.id, ward.id],
              performance: "周建国递出纸，说“你签字吧。”",
            },
          ],
        },
      }),
      "k"
    );
    expect(clip.issues.filter((i) => i.level === "block")).toEqual([]);
    expect(clip.prompt).not.toContain("Muse");
    expect(clip.prompt.split("你签字吧。")).toHaveLength(2);
    expect(clip.prompt).toContain(
      '{{周建国}}嘴唇随字张合，用普通话说："你签字吧。"'
    );
    expect(clip.prompt).toContain("{{王秀莲}}嘴唇紧闭不说话");
    expect(clip.prompt).toContain("分镜1：5秒：");
    // 镜头没有勾选的图片不送
    expect(clip.references.map((ref) => ref.alias)).not.toContain("病危通知书");
  });

  it("按顺序编号，任意一段有问题整集都不算就绪", () => {
    const document = {
      ...emptyVideoBoardDocument(),
      cards: [card(), card({ id: "card-2", references: [] })],
    };
    const plan = planJimengCanvas(document, 2);
    expect(plan.clips.map((clip) => clip.key)).toEqual(["E02/S01", "E02/S02"]);
    expect(plan.ready).toBe(false);
    expect(planJimengCanvas({ ...document, cards: [card()] }).ready).toBe(true);
    expect(planJimengCanvas(emptyVideoBoardDocument()).ready).toBe(false);
  });
});
