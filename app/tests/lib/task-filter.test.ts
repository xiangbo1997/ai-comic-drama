import { expect, it } from "vitest";
import { filterTasks, taskProgress } from "@/lib/task-filter";
import { projectTaskStatus, TaskStatusZ } from "@/lib/task-status";

const tasks = TaskStatusZ.options.map((status, index) => ({
  status,
  source: index % 2 ? "generation" : "export",
}));

it("每个状态只归入一组，三组相加等于全部", () => {
  const { progressCounts, sourceCounts } = filterTasks(tasks, "all", "all");
  expect(
    progressCounts.active + progressCounts.attention + progressCounts.finished
  ).toBe(tasks.length);
  expect(progressCounts.all).toBe(tasks.length);
  expect(sourceCounts.generation + sourceCounts.export).toBe(tasks.length);
  expect(taskProgress({ source: "export", status: "新状态" })).toBe(
    "attention"
  );
});

it("按钮上的数量等于点下去看到的数量", () => {
  const current = filterTasks(tasks, "attention", "generation");
  for (const progress of ["all", "active", "finished"] as const)
    expect(filterTasks(tasks, progress, "generation").tasks).toHaveLength(
      current.progressCounts[progress]
    );
});

it("耗时优先从开始时间算，缺开始时间时标明含排队", () => {
  const base = {
    source: "generation" as const,
    id: "t",
    rawStatus: "COMPLETED",
    createdAt: "2026-12-31T00:00:00Z",
    completedAt: "2026-12-31T00:01:00Z",
  };
  expect(projectTaskStatus(base)).toMatchObject({
    durationMs: 60_000,
    durationIncludesQueue: true,
    cost: null,
  });
  expect(
    projectTaskStatus({ ...base, startedAt: "2026-12-31T00:00:40Z" })
  ).toMatchObject({ durationMs: 20_000, durationIncludesQueue: false });
  expect(projectTaskStatus({ ...base, completedAt: null }).durationMs).toBe(
    null
  );
});
