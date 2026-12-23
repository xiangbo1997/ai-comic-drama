import { describe, expect, it } from "vitest";
import {
  classifyTaskError,
  projectTaskStatus,
  type TaskStatusInput,
} from "@/lib/task-status";

const input = (
  rawStatus: string,
  overrides: Partial<TaskStatusInput> = {}
) => ({
  source: "generation" as const,
  id: "task-1",
  rawStatus,
  ...overrides,
});

describe("统一任务状态投影", () => {
  it("不会把待确认的 planned 任务伪装成排队", () => {
    expect(projectTaskStatus(input("PLANNED"))).toMatchObject({
      status: "CONFIRM",
      nextAction: "核对制作计划",
      mayHaveCharged: false,
    });
  });

  it("把不同业务域的处理中状态映射为 PROCESSING", () => {
    expect(projectTaskStatus(input("RUNNING"))).toMatchObject({
      status: "PROCESSING",
      nextAction: "等待完成",
    });
    expect(projectTaskStatus(input("COMMITTING"))).toMatchObject({
      status: "SUBMITTING",
    });
  });

  it("保留 UNKNOWN 的高风险语义并要求核对原任务", () => {
    expect(
      projectTaskStatus(
        input("UNKNOWN", { operationId: "op-1", mayHaveCharged: null })
      )
    ).toMatchObject({
      status: "UNKNOWN",
      operationId: "op-1",
      mayHaveCharged: null,
      retryable: false,
      nextAction: "核对原任务",
    });
  });

  it("对可重试失败给出定向动作，对不可重试失败保留原因", () => {
    expect(
      projectTaskStatus(input("FAILED", { errorCode: "provider_failed" }))
    ).toMatchObject({
      status: "FAILED",
      retryable: true,
      nextAction: "重试当前任务",
    });
    expect(
      projectTaskStatus(
        input("FAILED", { errorCode: "capability_unsupported" })
      )
    ).toMatchObject({
      status: "FAILED",
      retryable: false,
      nextAction: "处理失败原因",
    });
  });
});

describe("任务错误分类", () => {
  it("优先采用稳定错误码", () => {
    expect(classifyTaskError("provider_failed", "余额不足")).toBe(
      "provider_failed"
    );
  });

  it("从常见错误文本中识别余额和能力问题", () => {
    expect(classifyTaskError(undefined, "积分不足，请充值")).toBe(
      "insufficient_credits"
    );
    expect(classifyTaskError(undefined, "当前模型不支持首尾帧")).toBe(
      "capability_unsupported"
    );
  });
});
