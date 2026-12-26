import { expect, it, vi } from "vitest";
import { CreationBriefZ } from "@/lib/creation-agent";
import { creationWritingSettings } from "@/services/creation-agent-artifacts";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseTraditionalScript,
} from "@/lib/timed-storyboard";
import { storyboardVideoCards } from "@/lib/video-board-file";
import { emptyVideoBoardDocument } from "@/lib/video-board";
import {
  episodeVideoCards,
  conflictsWithLiveAction,
  upgradeSilentCard,
} from "@/services/creation-episode-direction";
import { CREATION_PICTURE_ONLY } from "@/services/creation-picture-only";
import { episodeMentionIssue } from "@/lib/video-board-shot-mentions";
import { withEpisodeMentions } from "@/services/episode-shot-mentions";
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
const style = "家庭真人实拍";
const source =
  "第1集\n1-1 内 日 站台\n△小林合上书。\n小林：我在看动漫风格的画。";
const board = buildTimedEpisode(
  parseTraditionalScript(source).episodes[0],
  emptyTimedDocument.options
);
board.scenes[0].anchor = "窗边放着花瓶。竖屏动漫风格，保持光照。";
const doc = { ...emptyTimedDocument, source, boards: [board] };
const defaults = emptyVideoBoardDocument().defaults;
const legacy = storyboardVideoCards(doc, defaults)[0];
const render = () =>
  episodeVideoCards(doc, defaults, style, new Map([["小林", "32岁"]]))[0];
it("创作目标的风格写到剧本设置", () => {
  expect(
    creationWritingSettings(
      CreationBriefZ.parse({ title: "站台", style, requirements: source })
    ).style
  ).toBe(style);
});
it("只清理场景画风指令，保留原文中的动漫和原分镜，原声直出", () => {
  const card = render();
  expect(card.prompt).not.toContain("竖屏动漫风格");
  expect(card.prompt).toContain("窗边放着花瓶");
  expect(card.prompt).toContain("我在看动漫风格的画。");
  expect(card.prompt).toContain("真人实拍");
  expect(card.prompt).toContain("普通话");
  expect(card.prompt).toContain("32岁");
  expect(card.prompt).not.toContain("仅生成无声");
  expect(legacy.prompt).toContain("竖屏动漫风格");
  expect(
    episodeVideoCards(doc, defaults, "anime", new Map())[0].prompt
  ).toContain("竖屏动漫风格");
  expect(conflictsWithLiveAction("禁止动画风格，保持真人实拍")).toBe(false);
  expect(conflictsWithLiveAction("桌面有一张动漫海报。")).toBe(false);
});
it("修复旧卡保留作者选择与图片引用，无关编辑不覆盖", () => {
  const card = {
    ...legacy,
    id: "old",
    version: 3,
    prompt: "@小林-1" + legacy.prompt + "\n" + CREATION_PICTURE_ONLY,
    references: [
      { type: "image" as const, id: "ref", name: "小林", alias: "@小林-1" },
    ],
  };
  const next = upgradeSilentCard(card, legacy, render());
  expect(next?.id).toBe("old");
  expect(next?.version).toBe(4);
  expect(next?.prompt).toContain("@小林-1");
  expect(next?.references).toEqual(card.references);
  expect(
    upgradeSilentCard(
      { ...card, prompt: "作者调整过" + card.prompt },
      legacy,
      render()
    )
  ).toBeUndefined();
  expect(
    upgradeSilentCard(
      { ...card, prompt: card.prompt.replace("花瓶", "门锁") },
      legacy,
      render()
    )
  ).toBeUndefined();
});
it("逐镜仅引用本镜图片，闪回异地、屏幕与黑场跳过主场景，回到原地恢复，编辑冲突阻止生成", () => {
  const references = [
    {
      type: "image" as const,
      id: "set",
      name: "站台",
      alias: "@站台-1",
      kind: "location" as const,
    },
    {
      type: "image" as const,
      id: "person",
      name: "小林",
      alias: "@小林-1",
      kind: "character" as const,
    },
  ];
  const sources = [
    "小林招手。",
    "短暂闪回。小林还在学校。",
    "闪回站台，小林在等车。",
    "信息占满画面。",
    "画面全黑。",
    "回到站台。",
  ].map((visual, i) => ({
    ...board.scenes[0].segments[0].shots[0],
    visual,
    continuity: i === 3 ? "只见屏幕。" : "",
  }));
  const base = {
    ...render(),
    references,
    prompt: sources
      .map((s, i) => "镜头 " + (i + 1) + "：\n" + s.visual)
      .join("\n\n"),
    direction: {
      shots: sources.map((_, i) => ({
        referenceIds:
          i === 3 || i === 4 ? ["set"] : ["set", "person", "person"],
      })),
    },
  };
  const card = withEpisodeMentions(base, sources);
  expect(card.prompt).toContain("镜头 1：\n本镜资产：@站台-1 @小林-1\n");
  expect(card.prompt).toContain("镜头 2：\n本镜资产：@小林-1\n");
  expect(card.prompt).toContain("镜头 3：\n本镜资产：@站台-1 @小林-1\n");
  expect(card.prompt.match(/无匹配图/gu)).toHaveLength(2);
  expect(card.prompt).toContain("镜头 6：\n本镜资产：@站台-1 @小林-1");
  expect(base.direction.shots[1].referenceIds).toContain("set");
  expect(
    episodeMentionIssue({
      ...card,
      prompt: card.prompt.replace("@站台-1 @小林-1", "@小林-1 @站台-1"),
    })
  ).toBeUndefined();
  expect(
    episodeMentionIssue({
      ...card,
      prompt: card.prompt.replace("@站台-1 ", ""),
    })
  ).toContain("镜头 1");
  expect(episodeMentionIssue({ ...card, direction: { shots: [] } })).toContain(
    "数量"
  );
  expect(() =>
    withEpisodeMentions(
      { ...base, references: references.slice(0, 1) },
      sources
    )
  ).toThrow("参考图已变化");
  expect(() =>
    withEpisodeMentions(
      { ...base, prompt: base.prompt + "长".repeat(47900) },
      sources
    )
  ).toThrow("过长");
  expect(
    withEpisodeMentions(
      { ...render(), references, direction: undefined },
      sources
    ).prompt
  ).toContain("本段资产：@站台-1 @小林-1");
});
it("表演括号保留在对白中，同一角色的声线和年龄只列一次", () => {
  const episode = structuredClone(board);
  const segment = episode.scenes[0].segments[0];
  const shot = segment.shots[0];
  segment.shots = ["小林（低声）", "小林(提高嗓门)", "小林"].map(
    (speaker, i) => ({
      ...shot,
      speaker,
      dialogue: ["有人吗？", "我来了。", "走吧。"][i],
    })
  );
  const card = episodeVideoCards(
    { ...doc, boards: [episode] },
    defaults,
    style,
    new Map([["小林", "32岁"]])
  )[0];
  expect(card.prompt).toContain("声线按角色固定：小林（32岁），");
  expect(card.prompt).toContain("小林（低声）：有人吗？");
  expect(card.prompt).toContain("小林(提高嗓门)：我来了。");
});
it("超过20秒的有声对白才提示网关按句拆拍，静景保留现场音", () => {
  const long = structuredClone(doc);
  const segment = long.boards[0].scenes[0].segments[0];
  segment.endMs = 30000;
  const prompt = () =>
    episodeVideoCards(long, defaults, style, new Map())[0].prompt;
  expect(prompt()).toContain("用中文逐句说出");
  expect(prompt()).toContain("10–15 秒");
  for (const shot of segment.shots) delete shot.dialogue;
  expect(prompt()).not.toContain("用中文逐句说出");
  expect(prompt()).toContain("本段没有台词");
});

it("只按当前剧本明确且唯一的称谓绑定角色，不改原镜头署名", async () => {
  const { episodeAliases } = await import("@/services/episode-cast");
  const roles = [
    { name: "周远的妻子", aliases: ["嫂子", "阿姨"] },
    { name: "徐佳", aliases: ["老师", "阿姨", "杨静"] },
  ];
  const assets = [
    { name: "杨静", description: "| 身份 | 儿媳、周远妻子 |" },
    { name: "徐佳", description: "与周远的妻子邻座" },
  ];
  const result = episodeAliases(roles, assets);
  expect(result.get("嫂子")).toBe("杨静");
  expect(result.get("周远的妻子")).toBe("杨静");
  expect(result.get("老师")).toBe("徐佳");
  expect(result.has("阿姨")).toBe(false);
  expect(result.has("杨静")).toBe(false);
  expect(
    episodeAliases(roles, [
      ...assets,
      { name: "伍宁", description: "身份：周远的妻子" },
    ]).has("嫂子")
  ).toBe(false);
  expect(episodeAliases(roles, [assets[1]]).has("嫂子")).toBe(false);
});
