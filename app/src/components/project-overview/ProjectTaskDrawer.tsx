"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { durationText } from "@/components/ai-models/model-metrics";
import {
  filterTasks,
  taskProgressLabels,
  taskSourceLabels,
  type TaskProgress,
} from "@/lib/task-filter";
import type { TaskSource } from "@/lib/task-status";
import { Button } from "@/components/ui/button";

export type ProjectTask = {
  id: string;
  source: string;
  status: string;
  nextAction: string;
  error?: string | null;
  errorCode?: string | null;
  retryable?: boolean;
  mayHaveCharged?: boolean | null;
  operationId?: string | null;
  updatedAt?: string | null;
  typeLabel?: string | null;
  model?: string | null;
  createdAt?: string | null;
  completedAt?: string | null;
  cost?: number | null;
  durationMs?: number | null;
  durationIncludesQueue?: boolean;
};

const statusLabels: Record<string, string> = {
  CONFIRM: "待确认",
  QUEUED: "排队中",
  SUBMITTING: "提交中",
  PROCESSING: "处理中",
  CALLBACK_PENDING: "等待回执",
  SUCCEEDED: "已完成",
  FAILED: "失败",
  UNKNOWN: "结果待核对",
  CANCELED: "已取消",
};

const errorLabels: Record<string, string> = {
  validation_error: "输入有误",
  version_conflict: "版本已变化",
  capability_unsupported: "模型不支持",
  insufficient_credits: "余额不足",
  provider_failed: "服务商失败",
  storage_failed: "保存失败",
  export_failed: "导出失败",
  unknown_result: "结果不明",
  canceled: "已取消",
  internal_error: "系统错误",
};

const statusClasses: Record<string, string> = {
  SUCCEEDED: "text-emerald-600",
  FAILED: "text-destructive",
  UNKNOWN: "text-amber-600",
  PROCESSING: "text-primary",
  SUBMITTING: "text-primary",
  CALLBACK_PENDING: "text-primary",
};

function updatedAtLabel(value: string | null | undefined) {
  if (!value) return "更新时间未知";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "更新时间未知"
    : `更新于 ${date.toLocaleString("zh-CN", { hour12: false })}`;
}

const timeText = (value?: string | null) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString("zh-CN", { hour12: false })
    : "未记录";
};

function TaskDetail({ task }: { task: ProjectTask }) {
  const rows = [
    ["任务类型", task.typeLabel ?? "未记录"],
    ["模型", task.model ?? "未记录"],
    ["提交时间", timeText(task.createdAt)],
    ["完成时间", timeText(task.completedAt)],
    [
      "耗时",
      durationText(task.durationMs ?? null) +
        (task.durationIncludesQueue ? "（含排队）" : ""),
    ],
    [
      task.status === "SUCCEEDED" ? "积分" : "预计积分",
      task.cost ? String(task.cost) : "未记录",
    ],
    ["任务编号", task.id],
    ...(task.operationId ? [["操作编号", task.operationId]] : []),
  ];
  return (
    <details className="text-sm">
      <summary className="text-muted-foreground min-h-8 cursor-pointer">
        任务详情
      </summary>
      <dl className="mt-1 grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-all">{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function FilterGroup<T extends string>({
  label,
  options,
  counts,
  value,
  onChange,
}: {
  label: string;
  options: Record<T, string>;
  counts: Record<T, number>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {(Object.keys(options) as T[]).map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          className={`min-h-9 rounded-full border px-3 text-sm ${value === key ? "border-primary bg-primary/10 text-primary" : "border-border"}`}
          onClick={() => onChange(key)}
        >
          {options[key]} {counts[key]}
        </button>
      ))}
    </div>
  );
}

const sourceOptions = { all: "全部来源", ...taskSourceLabels };

function chargedLabel(task: ProjectTask) {
  if (task.mayHaveCharged === null || task.status === "UNKNOWN")
    return "可能已扣费，先核对原任务";
  if (task.mayHaveCharged) return "可能已扣费";
  return null;
}

export function ProjectTaskDrawer({
  tasks,
  truncated = false,
  onClose,
}: {
  tasks: ProjectTask[];
  truncated?: boolean;
  onClose: () => void;
}) {
  const [progress, setProgress] = useState<TaskProgress>("all");
  const [source, setSource] = useState<TaskSource | "all">("all");
  const filtered = filterTasks(tasks, progress, source);
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      data-testid="task-drawer"
    >
      <button
        type="button"
        aria-label="关闭任务中心"
        className="absolute inset-0 cursor-default bg-black/40"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="项目任务中心"
        className="bg-background relative flex h-full w-full max-w-xl flex-col shadow-xl"
      >
        <header className="border-border flex items-start justify-between gap-3 border-b p-4">
          <div>
            <h2 className="text-lg font-semibold">项目任务中心</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              状态来自现有任务记录，未知回执不会自动重提。
              {truncated && "只显示最近 100 条生成任务。"}
            </p>
          </div>
          <Button type="button" variant="ghost" onClick={onClose}>
            <X size={16} />
            关闭任务中心
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {tasks.length > 0 && (
            <div className="mb-4 space-y-2">
              <FilterGroup
                label="按进度筛选"
                options={taskProgressLabels}
                counts={filtered.progressCounts}
                value={progress}
                onChange={setProgress}
              />
              <FilterGroup
                label="按来源筛选"
                options={sourceOptions}
                counts={filtered.sourceCounts}
                value={source}
                onChange={setSource}
              />
            </div>
          )}
          {tasks.length > 0 && filtered.tasks.length === 0 ? (
            <div role="status" className="space-y-2">
              <p className="text-muted-foreground">
                没有符合“{taskProgressLabels[progress]}”和“
                {sourceOptions[source]}”的任务。
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setProgress("all");
                  setSource("all");
                }}
              >
                清除筛选
              </Button>
            </div>
          ) : tasks.length === 0 ? (
            <p role="status" className="text-muted-foreground">
              当前没有项目后台任务。
            </p>
          ) : (
            <ul className="divide-y">
              {filtered.tasks.map((task) => {
                const charged = chargedLabel(task);
                return (
                  <li
                    key={`${task.source}-${task.id}`}
                    className="space-y-2 py-4 first:pt-0"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">
                          <span className="text-muted-foreground mr-2 text-xs">
                            {taskSourceLabels[task.source as TaskSource] ??
                              task.source}
                          </span>
                          <span className="break-words">
                            {task.typeLabel ?? task.id}
                          </span>
                        </p>
                        <p className="text-muted-foreground mt-1 text-xs">
                          {updatedAtLabel(task.updatedAt)}
                        </p>
                      </div>
                      <span
                        className={
                          statusClasses[task.status] ?? "text-muted-foreground"
                        }
                      >
                        {statusLabels[task.status] ?? task.status}
                      </span>
                    </div>
                    <p className="text-sm">下一步：{task.nextAction}</p>
                    {task.error && (
                      <p className="text-destructive text-sm">{task.error}</p>
                    )}
                    {task.errorCode && (
                      <p className="text-muted-foreground text-xs">
                        {errorLabels[task.errorCode] ?? "未分类的错误"}
                        {task.retryable ? " · 可以重试" : " · 需先处理原因"}
                      </p>
                    )}
                    {charged && (
                      <p className="text-xs text-amber-600">{charged}</p>
                    )}
                    <TaskDetail task={task} />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
