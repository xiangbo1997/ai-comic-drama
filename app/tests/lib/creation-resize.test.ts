import { describe, expect, it } from "vitest";
import {
  confirmResizeMessage,
  episodePlan,
  episodeResize,
  plannedEpisodes,
  resizedRequirements,
  unsavedPlan,
} from "@/lib/creation-resize";

const line = "妹妹推开钟表店的门，姐姐把旧表放到她手里，两个人都没有先开口。";
const plan = `两集方案如下。\n第1集：${line.repeat(6)}\n第2集：${line.repeat(6)}`;

describe("A-194、A-198 一句话改集数", () => {
  it.each([
    ["没卡吧接着做：是两集，一集大概90s；不要某某这个名称", 2],
    ["是两集 一集大概90s", 2],
    ["写两集吧，分为上下两集，一集大概90S也可以，剧情要完整", 2],
    ["改成3集", 3],
  ])("%s", (message, count) => {
    expect(episodeResize(message, 1)).toMatchObject({
      count,
      confirmed: false,
    });
  });
  it.each([
    "第 2 集改一下",
    "再写两集",
    "两集之间怎么接",
    "要不要改成两集？",
    "先别改成两集",
    "每一集都要有反转",
  ])("不改集数：%s", (message) => {
    expect(episodeResize(message, 1)).toBeUndefined();
  });
  it("已经是这个集数就不动，确认按钮原话才算确认", () => {
    expect(episodeResize("是两集", 2)).toBeUndefined();
    expect(episodeResize(confirmResizeMessage(2, 90), 1)).toEqual({
      count: 2,
      confirmed: true,
      go: true,
    });
  });
});

describe("A-207 聊天里的分集方案", () => {
  it("逐集写明才算方案，说明没存进剧本并给按钮，不重复加", () => {
    expect(plannedEpisodes(plan)).toBe(2);
    expect(plannedEpisodes("第1集和第2集之间差一个钩子")).toBeUndefined();
    const found = unsavedPlan(plan, 1, 90)!;
    expect(found.text).toMatch(/^这份方案还没有存进剧本，剧本现在还是 1 集/u);
    expect(episodeResize(found.suggestion.message, 1)).toMatchObject({
      count: 2,
      confirmed: true,
    });
    expect(unsavedPlan(found.text, 1, 90)).toBeUndefined();
  });
  it("开写时找回最近的方案，作者后来不要的不用", () => {
    const turns = [
      {
        author: "分两集怎么写",
        director: unsavedPlan(plan, 1, 90)!.text,
      },
    ];
    expect(episodePlan(turns, 2, "接着做：是两集")).toEqual({
      text: plan,
      author: "分两集怎么写",
    });
    expect(episodePlan(turns, 3, "写三集")).toBeUndefined();
    expect(episodePlan(turns, 2, "换个方案，写两集")).toBeUndefined();
  });
  it("再次改集数时替换上一次的最新要求", () => {
    const input = { count: 2, seconds: 90, words: ["是两集"], scripts: "旧稿" };
    const once = resizedRequirements({ ...input, requirements: "修表的故事" })!;
    const twice = resizedRequirements({
      ...input,
      count: 3,
      requirements: once,
    })!;
    expect(twice).toMatch(/^修表的故事/u);
    expect(twice).toContain("共 3 集");
    expect(twice).not.toContain("共 2 集");
  });
});
