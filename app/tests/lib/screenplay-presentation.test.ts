import { describe, expect, it } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import {
  estimateWritingCalls,
  isSavedWritingArtifact,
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
