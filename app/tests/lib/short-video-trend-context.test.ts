import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import {
  selectTrendEvidence,
  assertTrendBinding,
  selectedTrendFromBrief,
} from "@/lib/short-video/trend-context";
const observedAt = "2026-11-25T13:37:00.000Z";
const topic = (id: string, title: string) => ({
  id,
  title,
  platform: "DOUYIN" as const,
  url: `https://www.douyin.com/hot/${id}`,
  sourceName: "公开榜",
  sourceUrl: "https://www.douyin.com/hot",
  evidenceKind: "PUBLIC_BOARD" as const,
  rank: 13,
  heat: 8822149,
  heatLabel: null,
  fetchedAt: observedAt,
  snapshotAt: observedAt,
  publishedAt: null,
  timeBasis: "SOURCE_TEXT" as const,
  snippet: "",
});
describe("热点到脚本的事实绑定", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-26T00:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("优先AI首推真实话题，保留榜单快照而不冒充发布时间", () => {
    const selected = selectTrendEvidence({
      topics: [topic("news", "某重要会议召开"), topic("dj", "来一份DJ炒饭")],
      ai: { answer: "最推荐：来一份DJ炒饭，改编方向是锅被当成打碟机。" },
    });
    expect(selected).toMatchObject({
      topicTitle: "来一份DJ炒饭",
      sourceUrl: "https://www.douyin.com/hot/dj",
      observedAt,
      evidenceKind: "PUBLIC_BOARD",
    });
    expect(selected).not.toHaveProperty("publishedAt");
  });
  it("选题锁定在作品brief不依赖可复用来源行，前缀省略仍保留官方话题", () => {
    const selected = selectTrendEvidence({
      topics: [topic("dj", "来一份DJ炒饭")],
      ai: { answer: "首推DJ炒饭，锅就是唱盘。\n| 候选 |" },
    })!;
    expect(selected.topicTitle).toBe("来一份DJ炒饭");
    expect(
      selectedTrendFromBrief(
        `AI热点简报 abc\n本片唯一选题（不得改成其他梗）：${JSON.stringify(selected)}\n其他材料`
      )
    ).toEqual(selected);
    expect(selectedTrendFromBrief("普通简报")).toBeNull();
    expect(() =>
      assertTrendBinding(
        { ...selected, observedAt: "2026-11-26T00:00:00Z" },
        selected
      )
    ).toThrow();
  });
  it("无匹配或已过期不硬选榜一，不把泛话题称新梗", () => {
    expect(
      selectTrendEvidence({
        topics: [topic("x", "猫咪午睡")],
        ai: { answer: "没有可靠推荐" },
      })
    ).toBeNull();
    expect(
      selectTrendEvidence(
        {
          topics: [topic("dj", "来一份DJ炒饭")],
          ai: { answer: "推荐来一份DJ炒饭" },
        },
        new Date("2026-12-05T00:00:00Z")
      )
    ).toBeNull();
  });
  it("拒绝丢失选题或伪造引用，允许真实源上明确原创改编", () => {
    const selected = selectTrendEvidence({
      topics: [topic("dj", "来一份DJ炒饭")],
      ai: { answer: "推荐来一份DJ炒饭" },
    })!;
    expect(() =>
      assertTrendBinding(
        { topicTitle: "夜班年会", sourceUrl: selected.sourceUrl },
        selected
      )
    ).toThrow();
    expect(() =>
      assertTrendBinding(
        {
          ...selected,
          topicTitle: selected.topicTitle,
          sourceUrl: "https://fake.test",
        },
        selected
      )
    ).toThrow();
    expect(() => assertTrendBinding(selected, selected)).not.toThrow();
    expect(() => assertTrendBinding(selected, null)).toThrow();
    expect(() =>
      assertTrendBinding(
        {
          topicTitle: "常青原创",
          sourceUrl: null,
          evidenceKind: "EVERGREEN",
          observedAt: null,
        },
        null
      )
    ).not.toThrow();
  });
});
