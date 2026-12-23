import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import {
  taskStatusInputsFromGenerationTasks,
  taskStatusInputsFromWritingJobs,
} from "@/services/project-overview";

describe("项目总览任务适配", () => {
  it("从普通生成任务和助手执行任务读取稳定的来源与状态", () => {
    const tasks = taskStatusInputsFromGenerationTasks([
      {
        id: "generation-1",
        type: "VIDEO_GENERATE",
        status: "PROCESSING",
        input: { operationId: "video-op" },
        error: null,
        updatedAt: new Date("2026-12-23T00:00:00.000Z"),
      },
      {
        id: "assistant-1",
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: {
          kind: "assistant_execution_run",
          requestId: "assistant-request",
        },
        output: { status: "unknown", error: "原回执未确认" },
        error: null,
        updatedAt: new Date("2026-12-23T00:00:00.000Z"),
      },
      {
        id: "checkpoint-1",
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: { kind: "producer_checkpoint" },
        error: null,
        updatedAt: new Date("2026-12-23T00:00:00.000Z"),
      },
    ]);

    expect(tasks).toHaveLength(2);
    expect(tasks).toMatchObject([
      { id: "generation-1", source: "generation", rawStatus: "PROCESSING" },
      {
        id: "assistant-1",
        source: "assistant",
        rawStatus: "unknown",
        operationId: "assistant-request",
      },
    ]);
  });

  it("把写作任务映射为写作来源并保留定向错误", () => {
    expect(
      taskStatusInputsFromWritingJobs([
        {
          id: "writing-1",
          status: "UNKNOWN",
          error: "编剧回执未收到",
          updatedAt: "2026-12-23T00:00:00.000Z",
        },
      ])
    ).toEqual([
      expect.objectContaining({
        id: "writing-1",
        source: "writing",
        rawStatus: "UNKNOWN",
        error: "编剧回执未收到",
      }),
    ]);
  });
});
