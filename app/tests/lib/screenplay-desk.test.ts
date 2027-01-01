import { describe, expect, it } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  endingChoice,
  episodeCards,
  reviewHighlight,
  splitEndings,
} from "@/lib/screenplay/desk";
import { confirmedSuggestion } from "@/lib/screenplay/requirements-suggestions";
import {
  applyStoryCard,
  readStoryCard,
  StoryCardsZ,
} from "@/lib/screenplay/story-card";
import { storyFactText } from "@/lib/screenplay/story-facts";
import type {
  WritingReview,
  WritingSnapshot,
  WritingStoryFact,
} from "@/lib/screenplay/types";

const card = {
  protagonist: "沈桂兰，借钱给儿子买房的母亲",
  goal: "拿回养老钱",
  obstacle: "儿子只肯付一个月租金",
  ending: "她签下自己的租约",
};
const work = (content: Record<string, unknown>, ending = ""): WritingSnapshot =>
  ({
    title: "房本上的最后一笔",
    settings: applyStoryCard(
      defaultWritingSettings("short_drama"),
      "母亲要回养老钱",
      { ...card, ending }
    ),
    units: [],
    artifacts: [{ kind: "skeleton", revisionId: "r1", text: "", content }],
  }) as unknown as WritingSnapshot;

describe("故事卡", () => {
  it("四句话写进原有字段，再读出来一致", () => {
    const settings = applyStoryCard(
      defaultWritingSettings("short_drama"),
      " 一句话 ",
      card
    );
    expect(settings.requirements).toBe("一句话");
    expect(readStoryCard(settings)).toEqual(card);
  });
  it("故事清楚时只收一张卡", () => {
    const full = { title: "房本", ...card };
    expect(
      StoryCardsZ.safeParse({ kind: "card", cards: [full, full] }).success
    ).toBe(false);
    expect(
      StoryCardsZ.safeParse({ kind: "directions", cards: [full, full, full] })
        .success
    ).toBe(true);
  });
});

describe("结局选择", () => {
  it("作者定了结局，不再问", () => {
    expect(
      endingChoice(work({ endingOptions: ["甲", "乙"] }, "团圆"))
    ).toBeNull();
  });
  it("第一条是推荐的，稿子已按它写", () => {
    expect(endingChoice(work({ endingOptions: ["甲", "乙"] }))).toEqual({
      settled: true,
      options: [
        { text: "甲", recommended: true },
        { text: "乙", recommended: false },
      ],
    });
  });
  it("旧稿并列写了 A、B、C，拆成选项", () => {
    const ending =
      "当前状态为未定。可供确认的终局方向：A、周成远最终按表还清，母子恢复往来；B、周成远只能分期偿还，沈桂兰接受关系回不到从前；C、继续保留现实主义留白，只以母亲签下租约收束。以上均为待作者确认的结局建议。";
    const choice = endingChoice(work({ ending }));
    expect(choice?.settled).toBe(false);
    expect(choice?.options).toHaveLength(3);
    expect(choice?.options.map((item) => item.recommended)).toEqual([
      true,
      false,
      false,
    ]);
    expect(choice?.options[1].text).toMatch(/^周成远只能分期偿还/);
    expect(choice?.options[2].text).not.toContain("以上");
  });
  it("普通正文不乱拆", () => {
    expect(splitEndings("她把 A 座钥匙交给妹妹。")).toEqual([]);
  });
});

it("定稿先说最弱的一处和最要紧的问题", () => {
  const review = {
    dimensions: [
      { key: "a", label: "开头", score: 9 },
      { key: "b", label: "人物", score: 5 },
      { key: "c", label: "制作", score: null },
    ],
    issues: [
      { severity: "suggestion", message: "小问题" },
      { severity: "critical", message: "动机没交代" },
      { severity: "critical", message: "读演", followUp: "readthrough" },
    ],
  } as unknown as WritingReview;
  const { weakest, issue } = reviewHighlight(review);
  expect(weakest?.label).toBe("人物");
  expect(issue?.message).toBe("动机没交代");
});

it("分集卡用大纲里的悬念，没有大纲时用规划里的", () => {
  const unit = (order: number) => ({
    key: `episode-${order}`,
    order,
    title: `第${order}集`,
    unitType: "episode",
    parentKey: null,
    summary: "母亲拿出借条",
  });
  const snapshot = {
    artifacts: [
      {
        kind: "plan",
        revisionId: "p",
        content: { units: [unit(1), unit(2)] },
      },
      {
        kind: "outline",
        unitKey: "episode-1",
        content: { hook: "儿子认不认账" },
      },
    ],
  } as unknown as WritingSnapshot;
  expect(episodeCards(snapshot).map(({ hook }) => hook)).toEqual([
    "儿子认不认账",
    "",
  ]);
});

describe("待确认的建议", () => {
  it("采用后去掉标记，正文不动", () => {
    expect(confirmedSuggestion("建议方向（待确认）：儿子还钱")).toBe(
      "儿子还钱"
    );
    expect(confirmedSuggestion("待确认：儿子还钱")).toBe("儿子还钱");
    expect(confirmedSuggestion("合同待确认后，儿子还钱")).toBe(
      "合同待确认后，儿子还钱"
    );
  });
});

it("记录写成大白话，不露编号", () => {
  const names = new Map([
    ["shen-guilan", "沈桂兰"],
    ["zhou", "周成远"],
  ]);
  const text = (value: WritingStoryFact["value"], path = "x") =>
    storyFactText({ value, path } as WritingStoryFact, names);
  expect(text({ status: "undecided" }, "storyRequirements.ending")).toBe(
    "结局还没定"
  );
  expect(
    text({
      id: "rel",
      characterIds: ["shen-guilan", "zhou"],
      development: "从忍让到立字据",
    })
  ).toBe("沈桂兰和周成远：从忍让到立字据");
  expect(
    text({ id: "f", subjectId: "nobody", value: "欠款八万", unit: "元" })
  ).toBe("欠款八万元");
});
