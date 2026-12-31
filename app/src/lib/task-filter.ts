import type { TaskSource, TaskStatus } from "./task-status";

export const taskProgressLabels = {
  all: "全部",
  active: "进行中",
  attention: "需要处理",
  finished: "已完成",
} as const;
export type TaskProgress = keyof typeof taskProgressLabels;

export const taskSourceLabels: Record<TaskSource, string> = {
  writing: "剧本",
  generation: "分镜与素材",
  video_board: "视频画板",
  assistant: "项目助手",
  export: "导出",
};

type FilterableTask = { source: string; status: string };

/** 每个状态只归入一组，三组相加等于总数。 */
const PROGRESS: Record<TaskStatus, Exclude<TaskProgress, "all">> = {
  QUEUED: "active",
  SUBMITTING: "active",
  PROCESSING: "active",
  CALLBACK_PENDING: "active",
  CONFIRM: "attention",
  FAILED: "attention",
  UNKNOWN: "attention",
  SUCCEEDED: "finished",
  CANCELED: "finished",
};

export const taskProgress = (task: FilterableTask) =>
  PROGRESS[task.status as TaskStatus] ?? "attention";

export function filterTasks<T extends FilterableTask>(
  tasks: readonly T[],
  progress: TaskProgress,
  source: TaskSource | "all"
) {
  const inProgress = (task: T, value: TaskProgress) =>
    value === "all" || taskProgress(task) === value;
  const inSource = (task: T, value: TaskSource | "all") =>
    value === "all" || task.source === value;
  const count = (test: (task: T) => boolean) => tasks.filter(test).length;
  return {
    tasks: tasks.filter(
      (task) => inProgress(task, progress) && inSource(task, source)
    ),
    /** 每个选项的数量按另一个条件计算，点下去看到的就是这个数。 */
    progressCounts: Object.fromEntries(
      Object.keys(taskProgressLabels).map((key) => [
        key,
        count(
          (task) =>
            inProgress(task, key as TaskProgress) && inSource(task, source)
        ),
      ])
    ) as Record<TaskProgress, number>,
    sourceCounts: Object.fromEntries(
      ["all", ...Object.keys(taskSourceLabels)].map((key) => [
        key,
        count(
          (task) =>
            inSource(task, key as TaskSource | "all") &&
            inProgress(task, progress)
        ),
      ])
    ) as Record<TaskSource | "all", number>,
  };
}
