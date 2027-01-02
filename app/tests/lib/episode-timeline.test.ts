import { describe, expect, it } from "vitest";
import {
  buildEpisodeTimeline,
  remainingClips,
  episodeTime,
  nextIssue,
  takeNumbers,
  type TimelineGroup,
} from "@/lib/episode-timeline";
import type { VideoBoardCard } from "@/lib/video-board";

const card = (id: string): VideoBoardCard => ({
  id,
  title: id,
  duration: 8,
  version: 2,
  aspectRatio: "9:16",
  videoConfigId: "model",
  prompt: "在雨里走远",
  sourceSceneIds: [],
  references: [
    { id: "pic", alias: "@雨-1", name: "雨", type: "image", mediaId: "m" },
  ],
});
const group = (
  cardId: string,
  status = "COMPLETED",
  version = 2
): TimelineGroup => ({
  cardId,
  cardVersion: version,
  status,
  results: [
    { id: cardId + version, status, videoUrl: "/clip.mp4", duration: 7 },
  ],
});
const cards = [card("a"), card("b"), card("c")];
const input = {
  cards,
  savedCards: cards,
  chosen: {},
  groups: [],
  submitting: [],
  unknown: [],
};

describe("整集片段时间线", () => {
  it("只累计计划时间，连播跳过无片、无地址及旧片", () => {
    const noUrl = group("b");
    noUrl.results[0].videoUrl = undefined;
    const t = buildEpisodeTimeline({
      ...input,
      groups: [group("a"), noUrl, group("c", "COMPLETED", 1)],
    });
    expect(t.duration).toBe(24);
    expect(t.items.map((x) => [x.start, x.end])).toEqual([
      [0, 8],
      [8, 16],
      [16, 24],
    ]);
    expect(t.playable.map((x) => x.result?.id)).toEqual(["a2"]);
    expect(episodeTime(60)).toBe("01:00");
    expect(episodeTime(6000)).toBe("100:00");
  });
  it("未保存修改仅影响所在片段，未持有输入版本的新片不混用历史", () => {
    const t = buildEpisodeTimeline({
      ...input,
      cards: [
        { ...cards[0], prompt: "改变动作" },
        { ...cards[1], version: undefined },
        cards[2],
      ],
      groups: cards.map((x) => group(x.id)),
    });
    expect(t.playable.map((x) => x.card.id)).toEqual(["c"]);
    expect(t.items[0].label).toBe("待保存");
  });
  it("保留同版本混合失败中的成片，优先选中的有效候选", () => {
    const mixed = group("a", "FAILED");
    mixed.results.push(
      { id: "first", status: "COMPLETED", videoUrl: "/a" },
      { id: "other", status: "COMPLETED", videoUrl: "/b" }
    );
    const t = buildEpisodeTimeline({
      ...input,
      groups: [mixed, group("b"), group("b", "COMPLETED", 1)],
      chosen: { a: "other", b: "b1" },
    });
    expect(t.playable.map((x) => x.result?.id)).toEqual(["other", "b2"]);
    expect(t.items[0].label).toBe("部分完成");
    expect(t.items[0].attention).toBe(true);
  });
  it("改过内容后旧片还在，编号从最早拍的算起，选用旧片就不用再拍", () => {
    const groups = [group("a"), group("b"), group("a", "COMPLETED", 1)];
    const t = buildEpisodeTimeline({ ...input, groups });
    expect(t.items[0].older.map(({ id }) => id)).toEqual(["a1"]);
    expect([...takeNumbers(groups)]).toEqual([
      ["a1", 1],
      ["b2", 1],
      ["a2", 2],
    ]);
    const old = buildEpisodeTimeline({
      ...input,
      groups: [group("a", "COMPLETED", 1)],
    });
    expect(old.playable).toEqual([]);
    expect(old.items[0].older.map(({ id }) => id)).toEqual(["a1"]);
  });
  it("同一片段等待前段、提交、排队、未知与生成中分开标注", () => {
    const t = buildEpisodeTimeline({
      ...input,
      groups: [
        group("a", "WAITING"),
        group("b", "QUEUED"),
        group("c", "PROCESSING"),
      ],
    });
    expect(t.items.map((x) => x.label)).toEqual([
      "等待前段",
      "排队中",
      "生成中",
    ]);
    const busy = buildEpisodeTimeline({
      ...input,
      submitting: ["a"],
      unknown: ["b"],
      groups: [group("c", "UNKNOWN", 1)],
    });
    expect(busy.items.map((x) => x.label)).toEqual([
      "提交中",
      "待核对",
      "待核对",
    ]);
    expect(busy.playable).toEqual([]);
  });
  it("根据失败、待核对和缺失素材定位下一处，末尾回到第一处", () => {
    const t = buildEpisodeTimeline({
      ...input,
      cards: [cards[0], cards[1], { ...cards[2], references: [] }],
      groups: [group("a", "FAILED"), group("b")],
    });
    expect(nextIssue(t.items, "a")?.card.id).toBe("c");
    expect(nextIssue(t.items, "c")?.card.id).toBe("a");
    expect(nextIssue([], "c")).toBeUndefined();
  });
  it("连播途中跳过已修改的下一片，不把新到的另一个候选塞进原播放列表", () => {
    const t = buildEpisodeTimeline({
      ...input,
      cards: [cards[0], { ...cards[1], duration: 7 }, cards[2]],
      groups: cards.map((c) => group(c.id)),
    });
    const queue = cards.map((c) => ({ cardId: c.id, resultId: c.id + "2" }));
    expect(remainingClips(queue, t.playable)).toEqual([
      { cardId: "c", resultId: "c2" },
    ]);
    queue[2].resultId = "removed";
    expect(remainingClips(queue, t.playable)).toEqual([]);
  });
  it("按当前顺序排序，起画图优先，未解析标记与前卡尾帧分别判定", () => {
    const a = {
      ...cards[0],
      references: [
        ...cards[0].references,
        {
          ...cards[0].references[0],
          id: "start",
          mediaId: "still",
          alias: "@开头-1",
        },
      ],
      startImageReferenceId: "start",
    };
    const b = { ...cards[1], references: [], predecessorCardId: "a" };
    const c = { ...cards[2], prompt: "@陌生人-1" };
    const t = buildEpisodeTimeline({
      ...input,
      cards: [a, c, b],
      savedCards: [a, b, c],
    });
    expect(t.items[0].image?.mediaId).toBe("still");
    expect(t.items.map((i) => i.label)).toEqual([
      "待生成",
      "待补素材",
      "待生成",
    ]);
    expect(t.items.filter((i) => i.attention).map((i) => i.card.id)).toEqual([
      "c",
    ]);
  });
  it("完成候选不会因其他卡片的输入和结果变动而丢失", () => {
    const t = buildEpisodeTimeline({
      ...input,
      cards: [{ ...cards[1], prompt: "切换镜头" }, cards[0]],
      groups: [group("b"), group("a"), group("c")],
    });
    expect(t.playable.map((i) => [i.number, i.card.id])).toEqual([["02", "a"]]);
    expect(t.items[0].label).toBe("待保存");
  });
  it("无卡片也能展示空状态", () => {
    expect(buildEpisodeTimeline({ ...input, cards: [] })).toMatchObject({
      duration: 0,
      items: [],
      playable: [],
    });
  });
});
