import { expect, it, vi } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import { writingFullyReviewed } from "@/services/screenplay/store";

// 仅测试纯完成判定；数据库客户端替身不得执行查询或连接。
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

function reviewed(): WritingSnapshot {
  const a: WritingArtifactSnapshot = {
    id: "script",
    kind: "script",
    unitKey: "e1",
    revisionId: "script-v2",
    version: 2,
    content: {},
    text: "第一集\n1-1 内 日 客厅\n△她开门。\n林秀兰：请进。",
    contentHash: "current-content",
    dependenciesHash: "current-dependencies",
    locked: false,
    stale: false,
    confirmed: false,
    projectionStatus: "current",
    review: {
      status: "pass",
      summary: "本集已审",
      dimensions: [],
      issues: [],
      contentHash: "current-content",
      dependenciesHash: "current-dependencies",
      readManifest: [],
      model: "test",
      createdAt: "now",
    },
  };
  return {
    id: "w",
    title: "一集作品",
    version: 4,
    settings: {
      ...defaultWritingSettings(),
      specification: {
        medium: "short_drama",
        episodeCount: 1,
        targetEpisodeSeconds: 15,
      },
    },
    status: "running",
    runMode: "auto",
    budgetLimit: 2,
    budgetUsed: 2,
    activeJob: null,
    error: null,
    units: [
      {
        id: "u1",
        key: "e1",
        order: 1,
        title: "开门",
        unitType: "episode",
        parentKey: null,
        summary: "开门",
      },
    ],
    artifacts: [
      a,
      {
        ...a,
        id: "plan",
        kind: "plan",
        unitKey: "global",
        revisionId: "plan-v1",
        review: { ...a.review! },
      },
    ],
    finalReview: {
      ...a.review!,
      readManifest: [
        { id: a.revisionId, hash: a.contentHash, scope: "summary" },
      ],
    },
    references: [],
    jobs: [],
    updatedAt: "now",
  };
}

it("预算耗尽不能代替全剧完成；只有当前逐集与全局审核完整才完成", () => {
  const s = reviewed();
  expect(writingFullyReviewed(s)).toBe(true);
  s.finalReview!.readManifest = [];
  expect(writingFullyReviewed(s)).toBe(false);
});

it.each(["unknown", "needs_review", "stale"] as const)(
  "全局审核%s不能因分集均pass和预算耗尽变completed",
  (status) => {
    const s = reviewed();
    s.finalReview!.status = status;
    expect(writingFullyReviewed(s)).toBe(false);
  }
);

it.each(["revision", "content"] as const)(
  "全局审核旧%s覆盖不能批准新当前稿",
  (changed) => {
    const s = reviewed();
    if (changed === "revision") s.artifacts[0].revisionId = "script-v3";
    else s.artifacts[0].contentHash = "new-content";
    expect(writingFullyReviewed(s)).toBe(false);
  }
);

it.each(["content", "dependencies", "projection"] as const)(
  "全局规划的%s资格过期时不能完成",
  (changed) => {
    const s = reviewed();
    const plan = s.artifacts[1];
    if (changed === "content") plan.review!.contentHash = "old-plan-content";
    else if (changed === "dependencies")
      plan.review!.dependenciesHash = "old-plan-dependencies";
    else plan.projectionStatus = "stale";
    expect(writingFullyReviewed(s)).toBe(false);
  }
);

it("历史单元不增加当前全局审核分母，也不复活已经缺失的当前单元", () => {
  const s = reviewed();
  s.artifacts.push({
    ...s.artifacts[0],
    id: "old",
    revisionId: "old-r",
    unitKey: "e99",
    review: null,
  });
  expect(writingFullyReviewed(s)).toBe(true);
  s.artifacts = s.artifacts.filter((a) => a.id !== "script");
  expect(writingFullyReviewed(s)).toBe(false);
});
