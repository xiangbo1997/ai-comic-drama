import { describe, expect, it } from "vitest";
import { chooseStory, type StoryTurn } from "@/services/creation-story-choice";
import { askedEpisodeCount } from "@/lib/creation-conversation";
import { spokenTiming } from "@/lib/creation-duration";
import { ScreenplayDirectionsZ } from "@/lib/screenplay/research";
import { readAuthorQuestions } from "@/services/creation-choices";

const proposal = (title: string): StoryTurn => ({
  canAdopt: false,
  receipt: { text: `《${title}》`, storyProposal: true },
});
const topic = (selected?: number): StoryTurn => ({
  canAdopt: true,
  receipt: {
    text: "",
    topic: {
      platforms: ["wechat_channels"],
      selected,
      report: {
        keywords: "短剧",
        platforms: [],
        directions: ["《守夜》", "分家饭"].map((title) => ({
          title,
          premise: "a",
          opening: "a",
          progression: "a",
          rationale: "a",
          sourceIds: [],
        })),
      },
    },
  },
});

describe("A-187 A-188 写哪个故事", () => {
  it("取最后一次选定的", () => {
    expect(chooseStory([topic(0), topic(), proposal("船票")], "写吧")).toEqual({
      kind: "topic",
      turn: 0,
      direction: 0,
    });
    expect(chooseStory([proposal("船票"), topic(0)], "写吧")).toEqual({
      kind: "proposal",
      turn: 0,
    });
  });
  it("点名的优先，新方向没选时先问，什么都没有时不管", () => {
    const turns = [topic(), proposal("船票")];
    expect(chooseStory(turns, "写《船票》")).toMatchObject({
      kind: "proposal",
      turn: 1,
    });
    expect(chooseStory(turns, "就写分家饭")).toMatchObject({ direction: 1 });
    expect(chooseStory(turns, "第二个方向吧，写")).toMatchObject({
      direction: 1,
    });
    expect(chooseStory(turns, "写吧")).toEqual({
      kind: "ask",
      titles: ["守夜", "分家饭"],
      previous: "船票",
    });
    expect(chooseStory([topic()], "写吧")).toBeUndefined();
    expect(chooseStory([], "写吧")).toBeUndefined();
  });
});

it.each([
  ["写两集吧，分为上下两集，一集大概90S也可以，剧情要完整", 2, 90],
  ["做成3集，每集60秒", 3, 60],
  ["写一集就行", 1, undefined],
  ["先写第2集", undefined, undefined],
  ["前两集节奏快一点", undefined, undefined],
  ["每集大约2分钟", undefined, 120],
  ["写吧", undefined, undefined],
] as const)("认得集数和时长：%s", (message, count, seconds) => {
  expect(askedEpisodeCount(message)).toBe(count);
  expect(spokenTiming(message)?.seconds).toBe(seconds);
});

it("A-191 问题卡多写了也能显示，执行选项不合格仍然拒绝", () => {
  const read = (options: unknown[], question = "选哪个？") =>
    readAuthorQuestions({ questions: [{ question, options }] });
  const long = read([
    { label: "甲", description: "长".repeat(400), recommended: true },
    { label: "乙", recommended: true },
    "丙",
    "丁",
    "戊",
  ])!;
  expect(long[0].options).toHaveLength(4);
  expect(
    (long[0].options[0] as { description: string }).description
  ).toHaveLength(220);
  expect(
    long[0].options.filter((o) => typeof o !== "string" && o.recommended)
  ).toHaveLength(1);
  expect(read(["只有一个"])![0].options).toEqual([]);
  expect(read(["一样", "一样"])).toBeUndefined();
  expect(read([{ label: "做", revision: { episode: "x" } }, "不做"])).toBe(
    undefined
  );
});

it("A-192 方向写长了、多给了或片名带书名号都能用", () => {
  const item = {
    title: "《守夜》",
    premise: "长".repeat(1500),
    opening: "a",
    progression: "a",
    rationale: "a",
  };
  const { directions } = ScreenplayDirectionsZ.parse({
    directions: [item, item, item, item],
  });
  expect(directions).toHaveLength(3);
  expect(directions[0]).toMatchObject({ title: "守夜", sourceIds: [] });
});
