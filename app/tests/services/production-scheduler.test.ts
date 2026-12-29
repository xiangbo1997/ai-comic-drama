import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sweepSeries: vi.fn(),
  runOneDirectorStep: vi.fn(),
  wakeDirector: vi.fn(),
  reconcileCreationExports: vi.fn(),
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
  exportCreationEpisode: vi.fn(),
}));
vi.mock("@/services/assistant-execution/store", () => ({
  readAssistantExecution: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import {
  productionSchedulerTick,
  startProductionScheduler,
  stopProductionScheduler,
} from "@/services/production-scheduler";

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubEnv("DIRECTOR_RUNTIME", "1");
  vi.stubEnv("DIRECTOR_RUNS", "1");
  vi.stubEnv("CREATION_AGENT_ENABLED", "1");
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
});
