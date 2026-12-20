import { describe, expect, it } from "vitest";
import {
  summarizeVideoCandidates,
  type CandidateTimeline,
} from "@/lib/video-candidate-status";
import type { VideoBoardCard } from "@/lib/video-board";

const card: VideoBoardCard = {
  id: "door",
  title: "门口",
  version: 2,
  prompt: "走过门口",
  duration: 8,
  aspectRatio: "9:16",
  sourceSceneIds: [],
  references: [],
};
const input: CandidateTimeline = {
  cards: [card],
  savedCards: [card],
  chosen: {},
  groups: [],
  unknown: [],
  submitting: [],
};
function group(
  cardVersion: number,
  status = "COMPLETED",
  id = "v" + cardVersion
) {
  return {
    cardVersion,
    status,
    cardId: card.id,
    results: [
      { id, status, videoUrl: "/" + id + ".mp4", cost: 0, duration: 7 },
    ],
  };
}
function summarize(
  groups: CandidateTimeline["groups"],
  overrides?: Partial<CandidateTimeline>
) {
  return summarizeVideoCandidates({ ...input, groups, ...overrides });
}

describe("画板候选比较", () => {
  it("有旧版时按当前版判断，汇集同版多个批次并保留历史顺序和零积分", () => {
    const result = summarize([
      group(1),
      group(2),
      group(2, "COMPLETED", "retry"),
    ]);
    expect(result).toMatchObject({ available: 1, stale: 0 });
    expect(
      result.items[0].candidates.map((c) => [c.id, c.current, c.cost])
    ).toEqual([
      ["v2", true, 0],
      ["retry", true, 0],
      ["v1", false, 0],
    ]);
  });
  it("只有历史视频时才标为过期，当前失败与失败历史不混用", () => {
    expect(summarize([group(1)]).stale).toBe(1);
    expect(summarize([group(1, "FAILED")]).empty).toBe(1);
    expect(summarize([group(1), group(2, "FAILED")])).toMatchObject({
      stale: 0,
      failed: 1,
      items: [{ candidates: [{ id: "v1", current: false }] }],
    });
    expect(summarize([]).empty).toBe(1);
  });
  it("原请求未核对或处理中时显示真实状态，即使已有可用成片", () => {
    expect(summarize([group(1, "UNKNOWN"), group(2)]).unknown).toBe(1);
    expect(summarize([group(2)], { unknown: [card.id] }).unknown).toBe(1);
    expect(summarize([group(2, "QUEUED")]).processing).toBe(1);
    expect(summarize([], { submitting: [card.id] }).processing).toBe(1);
  });
  it("草稿修改后原成片可对照，不视为当前结果", () => {
    const result = summarize([group(2)], {
      cards: [{ ...card, prompt: "改稿" }],
    });
    expect(result.items[0]).toMatchObject({
      dirty: true,
      candidates: [{ current: false }],
    });
    expect(result.available).toBe(0);
  });
  it("已完成但缺少地址时提示核对并排除不可播放的视频", () => {
    const item = group(2);
    item.results[0].videoUrl = "";
    expect(summarize([item])).toMatchObject({
      unknown: 1,
      items: [{ candidates: [] }],
    });
  });
});
