import { describe, expect, it } from "vitest";
import {
  buildProjectOverview,
  summarizeProjectStages,
} from "@/lib/project-overview";

const noDetail = {
  typeLabel: null,
  model: null,
  createdAt: null,
  completedAt: null,
  cost: null,
  durationMs: null,
  durationIncludesQueue: false,
};

describe("项目阶段总览", () => {
  it("按阶段报告聚合完成数、阻塞数、过期数和下一步", () => {
    const result = summarizeProjectStages([
      {
        id: "G0",
        state: "ready",
        detail: "需求已确认",
        locked: false,
      },
      {
        id: "G1",
        state: "blocked",
        detail: "缺少骨架审核",
        locked: false,
      },
      {
        id: "G2",
        state: "stale",
        detail: "上游版本已变化",
        locked: true,
      },
      {
        id: "G3",
        state: "running",
        detail: "正在生成分集大纲",
        locked: false,
      },
    ]);

    expect(result).toMatchObject({
      total: 4,
      ready: 1,
      blocked: 1,
      stale: 1,
      running: 1,
      nextAction: "处理故事骨架",
    });
    expect(result.blockers).toEqual([
      { gate: "G1", detail: "缺少骨架审核", locked: false, state: "blocked" },
      { gate: "G2", detail: "上游版本已变化", locked: true, state: "stale" },
    ]);
  });

  it("没有阻塞时选择第一个待处理阶段", () => {
    const result = summarizeProjectStages([
      { id: "G0", state: "ready", detail: "", locked: false },
      { id: "G1", state: "review", detail: "等待人工复核", locked: false },
      { id: "G2", state: "ready", detail: "", locked: false },
    ]);

    expect(result.nextGate).toBe("G1");
    expect(result.nextAction).toBe("复核故事骨架");
  });

  it("把阶段、任务和预检聚合为同一份用户可读总览", () => {
    const result = buildProjectOverview({
      project: {
        id: "project-1",
        title: "测试项目",
        status: "DRAFT",
        episodeNumber: 1,
        updatedAt: "2026-12-23T00:00:00.000Z",
      },
      stages: [
        { id: "G0", state: "ready", detail: "", locked: false },
        { id: "G1", state: "blocked", detail: "缺少审核", locked: false },
      ],
      tasks: [
        {
          source: "generation",
          id: "task-1",
          operationId: null,
          rawStatus: "UNKNOWN",
          status: "UNKNOWN",
          errorCode: "unknown_result",
          error: null,
          retryable: false,
          mayHaveCharged: null,
          nextAction: "核对原任务",
          updatedAt: null,
          ...noDetail,
        },
        {
          source: "writing",
          id: "job-1",
          operationId: null,
          rawStatus: "FAILED",
          status: "FAILED",
          errorCode: "provider_failed",
          error: "上游失败",
          retryable: true,
          mayHaveCharged: false,
          nextAction: "重试当前任务",
          updatedAt: null,
          ...noDetail,
        },
      ],
      preflight: {
        status: "blocked",
        blockers: [
          {
            code: "MODEL_MISSING",
            message: "请先配置视频模型",
            action: "打开模型设置",
          },
        ],
      },
    });

    expect(result).toMatchObject({
      project: { id: "project-1", title: "测试项目" },
      stageSummary: { blocked: 1, nextGate: "G1" },
      taskSummary: { total: 2, unknown: 1, failed: 1 },
      preflight: { status: "blocked", blockerCount: 1 },
    });
    expect(result.blockers).toEqual([
      {
        source: "stage",
        code: "G1",
        message: "缺少审核",
        action: "处理故事骨架",
      },
      {
        source: "preflight",
        code: "MODEL_MISSING",
        message: "请先配置视频模型",
        action: "打开模型设置",
      },
      {
        source: "task",
        code: "unknown_result",
        message: "任务回执未知",
        action: "核对原任务",
      },
      {
        source: "task",
        code: "provider_failed",
        message: "上游失败",
        action: "重试当前任务",
      },
    ]);
  });
});
