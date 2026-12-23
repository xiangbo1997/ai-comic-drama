"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

type Task = {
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

function chargedLabel(task: Task) {
  if (task.mayHaveCharged === null || task.status === "UNKNOWN")
    return "可能已扣费，先核对原任务";
  if (task.mayHaveCharged) return "可能已扣费";
  return null;
}

export function ProjectTaskDrawer({
  tasks,
  onClose,
}: {
  tasks: Task[];
  onClose: () => void;
}) {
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
            </p>
          </div>
          <Button type="button" variant="ghost" onClick={onClose}>
            <X size={16} />
            关闭任务中心
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {tasks.length === 0 ? (
            <p role="status" className="text-muted-foreground">
              当前没有项目后台任务。
            </p>
          ) : (
            <ul className="divide-y">
              {tasks.map((task) => {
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
                            {task.source}
                          </span>
                          <span className="break-all">{task.id}</span>
                        </p>
                        <p className="text-muted-foreground mt-1 text-xs">
                          {updatedAtLabel(task.updatedAt)}
                          {task.operationId
                            ? ` · operationId ${task.operationId}`
                            : ""}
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
                        错误分类：{task.errorCode}
                        {task.retryable ? " · 可以重试" : " · 需先处理原因"}
                      </p>
                    )}
                    {charged && (
                      <p className="text-xs text-amber-600">{charged}</p>
                    )}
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
