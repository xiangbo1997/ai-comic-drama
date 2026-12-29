import { describe, expect, it } from "vitest";
import {
  canUseTopicAction,
  topicActionLabel,
  TopicActionZ,
  type TopicCard,
} from "@/lib/creation-research";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { writingHandoff } from "@/services/director/tools/writing";

const unsized = {
  platforms: ["wechat_channels"],
  report: { directions: [{ title: "旧表" }] },
  selected: 0,
  canCreate: true,
} as TopicCard;
const create = {
  action: "create" as const,
  turnId: "00000000-0000-4000-8000-000000000000",
};

describe("导演建稿范围", () => {
  it("没有规模时不能使用默认一集60秒建稿", () => {
    expect(canUseTopicAction(unsized, create)).toBe(false);
    expect(canUseTopicAction(unsized, { ...create, seconds: 120 })).toBe(false);
    const explicit = { ...create, seconds: 120, episodeCount: 1 };
    expect(canUseTopicAction(unsized, explicit)).toBe(true);
    expect(topicActionLabel(unsized, "create", undefined, explicit)).toContain(
      "120 秒"
    );
    expect(canUseTopicAction({ ...unsized, seconds: 180 }, explicit)).toBe(
      false
    );
    expect(
      TopicActionZ.safeParse({ ...explicit, action: "search" }).success
    ).toBe(false);
    expect(
      TopicActionZ.safeParse({ ...explicit, episodeCount: 21 }).success
    ).toBe(false);
  });
  it("在途任务和未知调用优先，没有恢复依据时拒绝重新提交", () => {
    expect(
      writingHandoff({ activeJob: { id: "j" } } as WritingSnapshot).stage
    ).toBe("in_flight");
    expect(
      writingHandoff({ jobs: [{ status: "UNKNOWN" }] } as WritingSnapshot).stage
    ).toBe("blocked");
  });
});
