import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sweepSeries: vi.fn(),
  runOneDirectorStep: vi.fn(),
  wakeDirector: vi.fn(),
  exportCreationEpisode: vi.fn(),
  readAssistantExecution: vi.fn(),
  prisma: {
    generationTask: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}));

vi.mock("@/services/creation-series", () => ({
  sweepSeries: mocks.sweepSeries,
}));
vi.mock("@/services/director-run", () => ({
  runOneDirectorStep: mocks.runOneDirectorStep,
}));
vi.mock("@/services/director/runtime", () => ({
  wakeDirector: mocks.wakeDirector,
}));
vi.mock("@/services/creation-conversation-production", () => ({
  exportCreationEpisode: mocks.exportCreationEpisode,
}));
vi.mock("@/services/assistant-execution/store", () => ({
  readAssistantExecution: mocks.readAssistantExecution,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import {
  finishCreationExportReconciliation,
  productionSchedulerTick,
  reconcileCreationExports,
  startProductionScheduler,
  stopProductionScheduler,
} from "@/services/production-scheduler";

type MockTask = {
  id: string;
  type: string;
  status: string;
  updatedAt: Date;
  input: { kind: string; userId: string; requestId: string };
  output: {
    conversationNote?: string;
    conversationWrite?: string;
    reconcileLease?: { token: string; expires: number };
    receipt: {
      text?: string;
      executionId: string;
      intent: { episode: number };
      exportAfterVideo: boolean;
    };
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubEnv("DIRECTOR_RUNTIME", "1");
  vi.stubEnv("DIRECTOR_RUNS", "1");
  vi.stubEnv("CREATION_AGENT_ENABLED", "1");
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (db: typeof mocks.prisma) => unknown) =>
      callback(mocks.prisma)
  );
});

afterEach(() => {
  stopProductionScheduler();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("production scheduler", () => {
  it("重复启动只保留一套定时器", async () => {
    startProductionScheduler();
    startProductionScheduler();
    expect(mocks.sweepSeries).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.sweepSeries).toHaveBeenCalledTimes(2);
  });

  it("每项工作独立领取，未结束时跳过下一轮", async () => {
    let release!: () => void;
    mocks.sweepSeries.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve))
    );
    startProductionScheduler();
    await Promise.resolve();
    productionSchedulerTick();
    expect(mocks.sweepSeries).toHaveBeenCalledOnce();
    expect(mocks.runOneDirectorStep).toHaveBeenCalledTimes(2);
    release();
    await Promise.resolve();
    productionSchedulerTick();
    expect(mocks.sweepSeries).toHaveBeenCalledTimes(2);
  });

  it("总开关关闭时不领取导演 v2，交付开关仍独立", async () => {
    vi.stubEnv("CREATION_AGENT_ENABLED", "0");
    startProductionScheduler();
    await Promise.resolve();
    productionSchedulerTick();
    expect(mocks.wakeDirector).not.toHaveBeenCalled();
    expect(mocks.runOneDirectorStep).toHaveBeenCalledTimes(2);
    expect(mocks.sweepSeries).toHaveBeenCalledTimes(2);
  });

  it("导出对账领取租约后不会重复读取同一执行任务", async () => {
    const original = new Date("2026-12-29T03:00:00.000Z");
    let row: MockTask = {
      id: "export-task",
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      updatedAt: original,
      input: {
        kind: "creation_conversation_turn",
        userId: "owner",
        requestId: "request-1",
      },
      output: {
        conversationNote: "保留这段对话写入",
        receipt: {
          executionId: "execution-1",
          intent: { episode: 1 },
          exportAfterVideo: true,
        },
      },
    };
    mocks.prisma.generationTask.findMany.mockResolvedValue([row]);
    mocks.prisma.generationTask.findUnique.mockImplementation(async () => row);
    mocks.prisma.generationTask.updateMany.mockImplementation(
      async ({ data }: { data?: { output?: unknown } }) => {
        if (!data?.output) return { count: 0 };
        row = {
          ...row,
          output: data.output as MockTask["output"],
          updatedAt: new Date(row.updatedAt.getTime() + 1),
        };
        return { count: 1 };
      }
    );
    mocks.readAssistantExecution.mockResolvedValue({
      status: "completed",
      projectId: "project-1",
    });
    mocks.exportCreationEpisode.mockResolvedValue({ text: "已合成" });

    await reconcileCreationExports();
    await reconcileCreationExports();

    expect(mocks.readAssistantExecution).toHaveBeenCalledTimes(2);
    expect(mocks.prisma.generationTask.updateMany).toHaveBeenCalledTimes(2);
    expect(row.output.conversationNote).toBe("保留这段对话写入");
    expect(row.output.reconcileLease).toBeUndefined();
    expect(row.output.receipt.exportAfterVideo).toBe(false);
  });

  it("视频未结束时不领取导出租约", async () => {
    const row: MockTask = {
      id: "export-processing",
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      updatedAt: new Date("2026-12-29T03:00:00.000Z"),
      input: {
        kind: "creation_conversation_turn",
        userId: "owner",
        requestId: "request-processing",
      },
      output: {
        receipt: {
          executionId: "execution-processing",
          intent: { episode: 1 },
          exportAfterVideo: true,
        },
      },
    };
    mocks.prisma.generationTask.findMany.mockResolvedValue([row]);
    mocks.prisma.generationTask.findUnique.mockResolvedValue(row);
    mocks.readAssistantExecution.mockResolvedValue({
      status: "processing",
      projectId: "project-1",
    });

    await reconcileCreationExports();

    expect(mocks.readAssistantExecution).toHaveBeenCalledOnce();
    expect(mocks.prisma.$executeRaw).not.toHaveBeenCalled();
    expect(mocks.prisma.generationTask.updateMany).not.toHaveBeenCalled();
    expect(mocks.exportCreationEpisode).not.toHaveBeenCalled();
  });

  it("视频结束后下一次检查才领取并开始合成", async () => {
    const original = new Date("2026-12-29T03:00:00.000Z");
    let row: MockTask = {
      id: "export-completed",
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      updatedAt: original,
      input: {
        kind: "creation_conversation_turn",
        userId: "owner",
        requestId: "request-completed",
      },
      output: {
        receipt: {
          executionId: "execution-completed",
          intent: { episode: 1 },
          exportAfterVideo: true,
        },
      },
    };
    mocks.prisma.generationTask.findMany.mockResolvedValue([row]);
    mocks.prisma.generationTask.findUnique.mockImplementation(async () => row);
    mocks.prisma.generationTask.updateMany.mockImplementation(
      async ({ data }: { data?: { output?: unknown } }) => {
        if (!data?.output) return { count: 0 };
        row = {
          ...row,
          output: data.output as MockTask["output"],
          updatedAt: new Date(row.updatedAt.getTime() + 1),
        };
        return { count: 1 };
      }
    );
    mocks.readAssistantExecution.mockResolvedValue({
      status: "completed",
      projectId: "project-1",
    });
    mocks.exportCreationEpisode.mockResolvedValue({ text: "已合成" });

    await reconcileCreationExports();

    expect(mocks.exportCreationEpisode).toHaveBeenCalledWith(
      "owner",
      "project-1",
      1,
      "request-completed"
    );
    expect(row.output.receipt.exportAfterVideo).toBe(false);
  });

  it("导出超过租约时长仍可由原执行者写回", async () => {
    vi.setSystemTime(new Date("2026-12-29T03:00:00.000Z"));
    const original = new Date("2026-12-29T03:00:00.000Z");
    const row: MockTask = {
      id: "export-long",
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      updatedAt: original,
      input: {
        kind: "creation_conversation_turn",
        userId: "owner",
        requestId: "request-long",
      },
      output: {
        receipt: {
          text: "待合成",
          executionId: "execution-long",
          intent: { episode: 1 },
          exportAfterVideo: true,
        },
      },
    };
    mocks.prisma.generationTask.findUnique.mockResolvedValue({
      ...row,
      output: {
        ...row.output,
        receipt: {
          ...row.output.receipt,
          text: "待合成",
          intent: { ...row.output.receipt.intent, command: "export" as const },
        },
        reconcileLease: { token: "long-token", expires: Date.now() - 1 },
      },
    });
    mocks.prisma.generationTask.updateMany.mockResolvedValue({ count: 1 });
    const claim = {
      id: row.id,
      userId: "owner",
      requestId: "request-long",
      updatedAt: original,
      output: {
        ...row.output,
        receipt: {
          ...row.output.receipt,
          text: "待合成",
          intent: { ...row.output.receipt.intent, command: "export" as const },
        },
        reconcileLease: { token: "long-token", expires: Date.now() - 1 },
      },
      token: "long-token",
    };
    vi.advanceTimersByTime(120_001);

    await finishCreationExportReconciliation(claim, { text: "已合成" });

    expect(mocks.prisma.generationTask.updateMany).toHaveBeenCalledOnce();
  });

  it("导出出错时主动释放租约", async () => {
    const row: MockTask = {
      id: "export-error",
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      updatedAt: new Date("2026-12-29T03:00:00.000Z"),
      input: {
        kind: "creation_conversation_turn",
        userId: "owner",
        requestId: "request-error",
      },
      output: {
        receipt: {
          executionId: "execution-error",
          intent: { episode: 1 },
          exportAfterVideo: true,
        },
      },
    };
    mocks.prisma.generationTask.findMany.mockResolvedValue([row]);
    mocks.prisma.generationTask.findUnique.mockImplementation(async () => row);
    mocks.prisma.generationTask.updateMany.mockImplementation(
      async ({ data }: { data?: { output?: unknown } }) => {
        if (data?.output) row.output = data.output as MockTask["output"];
        return { count: 1 };
      }
    );
    mocks.readAssistantExecution.mockResolvedValue({
      status: "completed",
      projectId: "project-1",
    });
    mocks.exportCreationEpisode.mockRejectedValue(new Error("合成失败"));

    await reconcileCreationExports();

    expect(row.output.reconcileLease).toBeUndefined();
    expect(mocks.prisma.generationTask.updateMany).toHaveBeenCalledTimes(2);
  });

  it("对账写回时发现对话更新会放弃覆盖并保留新内容", async () => {
    const original = new Date("2026-12-29T03:00:00.000Z");
    let row: MockTask = {
      id: "export-task-2",
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      updatedAt: original,
      input: {
        kind: "creation_conversation_turn",
        userId: "owner",
        requestId: "request-2",
      },
      output: {
        receipt: {
          executionId: "execution-2",
          intent: { episode: 2 },
          exportAfterVideo: true,
        },
      },
    };
    mocks.prisma.generationTask.findMany.mockResolvedValue([row]);
    let reads = 0;
    mocks.prisma.generationTask.findUnique.mockImplementation(async () => {
      reads++;
      return row;
    });
    mocks.prisma.generationTask.updateMany.mockImplementation(
      async ({ data }: { data?: { output?: unknown } }) => {
        if (!data?.output) return { count: 0 };
        row = {
          ...row,
          output: data.output as MockTask["output"],
          updatedAt: new Date(row.updatedAt.getTime() + 1),
        };
        return { count: 1 };
      }
    );
    mocks.readAssistantExecution.mockResolvedValue({
      status: "completed",
      projectId: "project-2",
    });
    mocks.exportCreationEpisode.mockImplementation(async () => {
      row = {
        ...row,
        updatedAt: new Date(row.updatedAt.getTime() + 1),
        output: {
          ...row.output,
          conversationWrite: "作者刚刚补充的内容",
        },
      };
      return { text: "已合成" };
    });

    await reconcileCreationExports();

    expect(reads).toBeGreaterThanOrEqual(2);
    expect(mocks.exportCreationEpisode).toHaveBeenCalledOnce();
    expect(row.output.conversationWrite).toBe("作者刚刚补充的内容");
    expect(row.output.receipt.exportAfterVideo).toBe(true);
  });

  it("导演两个调度任务不使用进程内运行标记", async () => {
    let releaseRun!: () => void;
    let releaseRuntime!: () => void;
    mocks.runOneDirectorStep.mockImplementation(
      () => new Promise<void>((resolve) => (releaseRun = resolve))
    );
    mocks.wakeDirector.mockImplementation(
      () => new Promise<void>((resolve) => (releaseRuntime = resolve))
    );

    startProductionScheduler();
    await Promise.resolve();
    productionSchedulerTick();

    expect(mocks.runOneDirectorStep).toHaveBeenCalledTimes(2);
    expect(mocks.wakeDirector).toHaveBeenCalledTimes(2);
    releaseRun();
    releaseRuntime();
  });
});
