import { describe, expect, it } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingReview,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import {
  creationAgentProgress,
  estimateWritingCalls,
  isSavedWritingArtifact,
  writingReviewFollowUp,
  writingQualityOverview,
  writingUpstreamBlockReason,
  writingPartProgress,
} from "@/lib/screenplay/presentation";

function state(): WritingSnapshot {
  return {
    id: "w",
    title: "开门",
    version: 1,
    settings: defaultWritingSettings(),
    status: "idle",
    runMode: "step",
    budgetLimit: 300,
    budgetUsed: 0,
    activeJob: null,
    error: null,
    units: [],
    artifacts: [],
    references: [],
    jobs: [],
    updatedAt: new Date().toISOString(),
  };
}
function artifact(
  kind: WritingArtifactSnapshot["kind"],
  unitKey = "global"
): WritingArtifactSnapshot {
  return {
    id: kind + unitKey,
    kind,
    unitKey,
    revisionId: kind + "-rev",
    version: 1,
    content: {},
    text: "已保存稿件",
    contentHash: kind + "-hash",
    dependenciesHash: "deps",
    locked: false,
    stale: false,
    confirmed: false,
    projectionStatus: "current",
    review: null,
  };
}
describe("写作剩余基础调用估算", () => {
  it("从空40集作品推算245次，正文、审稿及终审均计入", () => {
    expect(estimateWritingCalls(state())).toBe(245);
  });
  it("当前已有骨架和审核减少对应步骤，失败候选不减少待写步骤", () => {
    const snapshot = state(),
      a = artifact("skeleton");
    snapshot.artifacts = [a];
    expect(estimateWritingCalls(snapshot)).toBe(244);
    a.review = {
      status: "pass",
      summary: "已审",
      dimensions: [],
      issues: [],
      contentHash: a.contentHash,
      dependenciesHash: a.dependenciesHash,
      readManifest: [],
      model: "test",
      createdAt: "now",
    };
    expect(estimateWritingCalls(snapshot)).toBe(243);
    snapshot.artifacts.push({
      ...artifact("script", "e1"),
      revisionId: "",
      text: "",
      candidate: { revisionId: "candidate", text: "失败候选", content: {} },
    });
    expect(estimateWritingCalls(snapshot)).toBe(243);
    expect(isSavedWritingArtifact(snapshot.artifacts[1])).toBe(false);
  });
  it("过时审核不能抵扣，历史规划单元不抵扣当前目标", () => {
    const snapshot = state();
    snapshot.settings.specification = {
      medium: "short_drama",
      episodeCount: 1,
      targetEpisodeSeconds: 90,
    };
    const a = artifact("script", "old-99");
    a.stale = true;
    snapshot.artifacts = [a];
    expect(estimateWritingCalls(snapshot)).toBe(11);
  });
});

describe("上游审核门禁说明", () => {
  it("区分缺稿、待审、过时和已通过", () => {
    expect(writingUpstreamBlockReason(undefined, "故事骨架")).toBe(
      "当前还没有保存故事骨架，请先生成或保存故事骨架。"
    );
    const a = artifact("skeleton");
    expect(writingUpstreamBlockReason(a, "故事骨架")).toBe(
      "当前故事骨架尚未审核，请先审核当前版本。"
    );
    a.stale = true;
    expect(writingUpstreamBlockReason(a, "故事骨架")).toBe(
      "当前故事骨架依赖的上游版本已更新，请按当前版本重新审核故事骨架。"
    );
    a.stale = false;
    a.review = {
      status: "pass",
      summary: "已审",
      dimensions: [],
      issues: [],
      contentHash: a.contentHash,
      dependenciesHash: a.dependenciesHash,
      readManifest: [],
      model: "test",
      createdAt: "now",
    };
    expect(writingUpstreamBlockReason(a, "故事骨架")).toBeNull();
  });
});

describe("正文审核后续核验说明", () => {
  function review(issues: WritingReview["issues"]): WritingReview {
    return {
      status: "needs_review",
      summary: "待核对",
      dimensions: [],
      issues,
      contentHash: "content",
      dependenciesHash: "dependencies",
      readManifest: [],
      model: "test",
      createdAt: "now",
    };
  }

  it("只有读演与制作待核时标为无需修改正文", () => {
    const result = writingReviewFollowUp(
      review([
        {
          status: "VERIFY_REQUIRED",
          severity: "suggestion",
          followUp: "readthrough",
          location: "第1集全文",
          message: "需要完整读演",
          evidence: "",
          proposedChange: "",
        },
        {
          status: "VERIFY_REQUIRED",
          severity: "suggestion",
          followUp: "production",
          location: "门口场面",
          message: "需要竖屏试拍",
          evidence: "",
          proposedChange: "",
        },
      ])
    );

    expect(result).toMatchObject({
      onlyOperationalFollowUps: true,
      hasReadthrough: true,
      hasProduction: true,
      label: "正文已保存，待读演与制作核验",
    });
  });

  it("混有正文修复问题时不误报为只需核验", () => {
    const result = writingReviewFollowUp(
      review([
        {
          status: "VERIFY_REQUIRED",
          severity: "suggestion",
          followUp: "readthrough",
          location: "全文",
          message: "需要读演",
          evidence: "",
          proposedChange: "",
        },
        {
          status: "FIX_REQUIRED",
          severity: "warning",
          location: "第1场",
          message: "因果缺失",
          evidence: "原句",
          proposedChange: "补充因果",
        },
      ])
    );

    expect(result.onlyOperationalFollowUps).toBe(false);
    expect(result.label).toBeNull();
  });

  it("复审标记仍有问题时提示重新审核，不把它隐藏成制作核验", () => {
    const result = writingReviewFollowUp({
      ...review([
        {
          status: "VERIFY_REQUIRED",
          severity: "suggestion",
          followUp: "production",
          location: "门口场面",
          message: "需要试拍",
          evidence: "",
          proposedChange: "",
        },
      ]),
      quality: {
        protocol: 2,
        revisionId: "revision",
        version: 4,
        coveredEpisodes: [1],
        chains: [],
        counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
        keyIssueIds: [],
        repairOrder: [],
        nextStage: "repair_required",
        recheck: {
          timeline: "clear",
          relationships: "clear",
          finance: "clear",
          causality: "clear",
          previousIssues: "issues",
          protectedSettings: "clear",
        },
      },
    });

    expect(result).toMatchObject({
      onlyOperationalFollowUps: false,
      needsRecheck: true,
      label: "审核回执待复核",
    });
  });

  it("复审字段矛盾时阶段显示待复核，而不是需修复", () => {
    const snapshot = state();
    snapshot.settings.specification = {
      medium: "short_drama",
      episodeCount: 1,
      targetEpisodeSeconds: 120,
    };
    snapshot.units = [
      {
        id: "e1",
        key: "e1",
        order: 1,
        title: "第一集",
        unitType: "episode",
        parentKey: null,
        summary: "",
      },
    ];
    const script = artifact("script", "e1");
    script.review = {
      ...review([
        {
          status: "VERIFY_REQUIRED",
          severity: "suggestion",
          followUp: "production",
          location: "门口场面",
          message: "需要试拍",
          evidence: "",
          proposedChange: "",
        },
      ]),
      contentHash: script.contentHash,
      dependenciesHash: script.dependenciesHash,
      quality: {
        protocol: 2,
        revisionId: script.revisionId,
        version: 1,
        coveredEpisodes: [1],
        chains: [],
        counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
        keyIssueIds: [],
        repairOrder: [],
        nextStage: "repair_required",
        recheck: {
          timeline: "clear",
          relationships: "clear",
          finance: "clear",
          causality: "clear",
          previousIssues: "issues",
          protectedSettings: "clear",
        },
      },
    };
    snapshot.artifacts = [script];

    expect(writingQualityOverview(snapshot).stages[3].status).toBe(
      "审核待复核"
    );
  });
});

describe("创作 Agent 工作区进度说明", () => {
  it("只统计已保存的分集正文，并区分正式工件是否存在", () => {
    const snapshot = state();
    snapshot.origin = "creation_agent";
    snapshot.settings.specification = {
      medium: "short_drama",
      episodeCount: 2,
      targetEpisodeSeconds: 75,
    };
    snapshot.artifacts = [
      artifact("script", "episode-1"),
      {
        ...artifact("script", "episode-2"),
        revisionId: "",
        text: "",
      },
    ];
    expect(creationAgentProgress(snapshot)).toMatchObject({
      savedScripts: 1,
      total: 2,
      hasRequirementsBaseline: false,
      hasSkeleton: false,
      hasPlan: false,
    });
  });

  it("普通写作工作区不显示创作 Agent 状态", () => {
    expect(creationAgentProgress(state())).toBeNull();
  });
});

describe("当前规划分段统计", () => {
  function planned() {
    const snapshot = state();
    snapshot.settings.specification = {
      medium: "short_drama",
      episodeCount: 2,
      targetEpisodeSeconds: 90,
    };
    snapshot.units = ["episode-a", "episode-b"].map((key, index) => ({
      id: key,
      key,
      order: index + 1,
      title: key,
      unitType: "episode" as const,
      parentKey: null,
      summary: "她开门做生意",
    }));
    const plan = artifact("plan");
    plan.content = {
      title: "开门",
      parts: [
        { id: "part-1", title: "开端", start: 1, end: 1, goal: "拿回钥匙" },
        { id: "part-2", title: "结局", start: 2, end: 2, goal: "重新开门" },
      ],
      units: snapshot.units.map((unit) => ({
        key: unit.key,
        order: unit.order,
        title: unit.title,
        unitType: unit.unitType,
        parentKey: null,
        summary: unit.summary,
      })),
      storylines: [],
      relationships: [],
      threads: [],
      events: [],
      ending: "老店重新开门，人物完成选择。",
    };
    plan.review = {
      status: "pass",
      summary: "当前规划已审",
      dimensions: [],
      issues: [],
      contentHash: plan.contentHash,
      dependenciesHash: plan.dependenciesHash,
      readManifest: [],
      model: "test",
      createdAt: "now",
    };
    snapshot.artifacts.push(plan);
    return snapshot;
  }
  it("范围使用当前规划真实单元key及revision，失败候选不计正文", () => {
    const snapshot = planned();
    snapshot.artifacts.push({
      ...artifact("script", "episode-b"),
      revisionId: "",
      text: "",
      candidate: { revisionId: "bad", text: "未通过候选", content: {} },
    });
    const part = writingPartProgress(snapshot)[1];
    expect(part.scope).toEqual({
      planRevisionId: "plan-rev",
      unitKeys: ["episode-b"],
    });
    expect(part).toMatchObject({
      total: 1,
      written: 0,
      reviewed: 0,
      nextOrder: 2,
    });
  });
  it("过时规划或缺失当前规划单元时不提供范围入口", () => {
    const snapshot = planned();
    snapshot.artifacts[0].stale = true;
    expect(writingPartProgress(snapshot)).toEqual([]);
    snapshot.artifacts[0].stale = false;
    snapshot.units.pop();
    expect(writingPartProgress(snapshot)).toEqual([]);
  });
});
