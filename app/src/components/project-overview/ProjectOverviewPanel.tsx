"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ListChecks,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  metricSummary,
  useModelMetrics,
} from "@/components/ai-models/model-metrics";
import { taskSourceLabels } from "@/lib/task-filter";
import type { TaskSource } from "@/lib/task-status";
import { ProjectPreflightPanel } from "./ProjectPreflightPanel";
import { ProjectTaskDrawer, type ProjectTask } from "./ProjectTaskDrawer";
import { PerformanceReviewPanel } from "./PerformanceReviewPanel";

type Stage = {
  id: string;
  state: string;
  detail: string;
  locked: boolean;
};

type Overview = {
  project: {
    id: string;
    title: string;
    status: string;
    episodeNumber?: number | null;
  };
  stages: Stage[];
  stageSummary: {
    ready: number;
    blocked: number;
    stale: number;
    running: number;
    unknown: number;
    nextGate: string | null;
    nextAction: string;
  };
  tasks: ProjectTask[];
  tasksTruncated?: boolean;
  taskSummary: {
    total: number;
    active: number;
    failed: number;
    unknown: number;
  };
  preflight: { status: string; blockerCount: number } | null;
  providerHealth: {
    total: number;
    healthy: number;
    failed: number;
    unverified: number;
    disabled: number;
    providers: Array<{
      id: string;
      name: string;
      category: string;
      selectedModel: string | null;
      state: string;
      lastTestedAt: string | null;
      nextAction: string;
    }>;
  } | null;
  blockers: Array<{
    source: string;
    code: string;
    message: string;
    action: string;
  }>;
};

const stateLabels: Record<string, string> = {
  missing: "待准备",
  ready: "已有依据",
  review: "待复核",
  blocked: "受阻",
  stale: "依据已过期",
  running: "处理中",
  unknown: "结果待核对",
  confirm: "待确认",
  skipped: "沿用已有稿件",
};

const stateClasses: Record<string, string> = {
  ready: "border-emerald-500/30 bg-emerald-500/5",
  blocked: "border-destructive/40 bg-destructive/5",
  stale: "border-amber-500/40 bg-amber-500/5",
  running: "border-primary/40 bg-primary/5",
  unknown: "border-amber-500/40 bg-amber-500/5",
  review: "border-sky-500/30 bg-sky-500/5",
  confirm: "border-violet-500/30 bg-violet-500/5",
};

const stageNames: Record<string, string> = {
  G0: "规格与需求",
  G1: "故事骨架",
  G2: "全剧规划",
  G3: "分集大纲",
  G4: "分集节拍",
  G5: "分集正文",
  G6: "生产清单",
  G7: "时间分镜",
  G8: "导演调度",
  G9: "资产绑定",
  G10: "生成计划",
  G11: "媒体生成",
  G12: "质检交付",
};

function stageHref(projectId: string, gate: string) {
  return ["G0", "G1", "G2", "G3", "G4", "G5", "G6"].includes(gate)
    ? `/screenplays?project=${encodeURIComponent(projectId)}`
    : `/editor/${encodeURIComponent(projectId)}?workspace=shots`;
}

async function fetchOverview(projectId: string): Promise<Overview> {
  const response = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/overview`,
    { cache: "no-store" }
  );
  const body = (await response.json()) as Overview & { error?: string };
  if (!response.ok) throw new Error(body.error || "暂时无法读取项目总览");
  return body;
}

export function ProjectOverviewPanel({ projectId }: { projectId: string }) {
  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false);
  const [preflightOpen, setPreflightOpen] = useState(false);
  const query = useQuery({
    queryKey: ["project-overview", projectId],
    queryFn: () => fetchOverview(projectId),
    staleTime: 0,
    refetchInterval: (current) =>
      current.state.data?.taskSummary.active ? 5000 : false,
  });

  const metrics = useModelMetrics(30, !!query.data?.providerHealth?.total);

  if (query.isLoading) {
    return (
      <main className="mx-auto flex min-h-[50vh] max-w-6xl items-center justify-center p-6">
        <p
          role="status"
          className="text-muted-foreground flex items-center gap-2"
        >
          <Loader2 size={18} className="animate-spin" />
          正在读取项目阶段和后台任务
        </p>
      </main>
    );
  }

  if (query.isError || !query.data) {
    return (
      <main className="mx-auto max-w-3xl space-y-4 p-6">
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 rounded-xl border p-4"
        >
          <p className="font-medium">项目总览暂时无法读取</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {query.error instanceof Error ? query.error.message : "请稍后重试"}
          </p>
        </div>
        <Button
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          {query.isFetching ? "正在重试" : "重试读取项目总览"}
        </Button>
      </main>
    );
  }

  const overview = query.data;
  const summary = overview.stageSummary;
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-muted-foreground text-sm">
            {overview.project.episodeNumber
              ? `第${overview.project.episodeNumber}集 · `
              : ""}
            项目总览
          </p>
          <h1 className="mt-1 text-2xl font-semibold">
            {overview.project.title}
          </h1>
          <p className="text-muted-foreground mt-2 text-sm">
            {summary.ready} 个阶段已有依据 · {summary.blocked + summary.stale}{" "}
            个阶段需要处理 ·{overview.taskSummary.active} 个后台任务运行中
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {summary.nextGate && (
            <Link
              href={stageHref(projectId, summary.nextGate)}
              className="bg-primary text-primary-foreground rounded-md px-3 py-2 text-sm font-medium"
            >
              {summary.nextAction}
            </Link>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => setTaskDrawerOpen(true)}
          >
            <ListChecks size={16} />
            任务中心
            {overview.taskSummary.total > 0
              ? `（${overview.taskSummary.total}）`
              : ""}
          </Button>
          {overview.preflight && (
            <Button
              type="button"
              variant={preflightOpen ? "secondary" : "outline"}
              onClick={() => setPreflightOpen((open) => !open)}
              aria-expanded={preflightOpen}
            >
              <ListChecks size={16} />
              {preflightOpen ? "收起制作预检" : "打开制作预检"}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            aria-busy={query.isFetching}
          >
            <RefreshCw
              size={16}
              className={query.isFetching ? "animate-spin" : ""}
            />
            {query.isFetching ? "正在刷新状态…" : "刷新状态"}
          </Button>
        </div>
      </header>

      {preflightOpen && (
        <ProjectPreflightPanel
          projectId={projectId}
          onClose={() => setPreflightOpen(false)}
        />
      )}

      <PerformanceReviewPanel projectId={projectId} />

      {overview.blockers.length > 0 && (
        <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle size={18} />
            当前需要处理的事项
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {overview.blockers.slice(0, 8).map((blocker, index) => (
              <li
                key={`${blocker.source}-${blocker.code}-${index}`}
                className="bg-background/60 rounded-lg p-3 text-sm"
              >
                <p>{blocker.message}</p>
                <p className="text-muted-foreground mt-1">
                  下一步：{blocker.action}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {overview.providerHealth && overview.providerHealth.total > 0 && (
        <section className="border-border bg-card rounded-xl border p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-medium">模型与 Provider 健康</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                已验证 {overview.providerHealth.healthy} · 失败{" "}
                {overview.providerHealth.failed} · 未测试{" "}
                {overview.providerHealth.unverified} · 已停用{" "}
                {overview.providerHealth.disabled}
              </p>
            </div>
            <Link
              href="/settings/ai-models"
              className="text-primary text-sm underline-offset-4 hover:underline"
            >
              管理模型配置
            </Link>
          </div>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {overview.providerHealth.providers.slice(0, 6).map((provider) => (
              <li
                key={provider.id}
                className="border-border flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {provider.name}
                    {provider.selectedModel
                      ? ` · ${provider.selectedModel}`
                      : ""}
                  </p>
                  <p className="text-muted-foreground mt-1">
                    {provider.nextAction}
                  </p>
                  {metrics.data?.models
                    .filter(
                      (metric) =>
                        metric.model === provider.selectedModel &&
                        metric.category === provider.category
                    )
                    .map((metric) => (
                      <p
                        key={metric.model}
                        className="text-muted-foreground mt-1 text-xs"
                      >
                        近 30 天{metricSummary(metric)}
                      </p>
                    ))}
                </div>
                <span
                  className={
                    provider.state === "HEALTHY"
                      ? "text-emerald-600"
                      : provider.state === "FAILED"
                        ? "text-destructive"
                        : "text-amber-600"
                  }
                >
                  {provider.state === "HEALTHY"
                    ? "已验证"
                    : provider.state === "FAILED"
                      ? "失败"
                      : provider.state === "DISABLED"
                        ? "已停用"
                        : "未验证"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section
        aria-label="创作阶段"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        {overview.stages.map((stage) => (
          <Link
            key={stage.id}
            href={stageHref(projectId, stage.id)}
            className={`hover:ring-primary/50 rounded-xl border p-4 transition hover:ring-2 ${stateClasses[stage.state] ?? "bg-card border-border"}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-muted-foreground text-xs">{stage.id}</p>
                <h2 className="mt-1 font-medium">
                  {stageNames[stage.id] ?? stage.id}
                </h2>
              </div>
              {stage.state === "ready" || stage.state === "skipped" ? (
                <CheckCircle2 size={18} className="text-emerald-600" />
              ) : stage.state === "running" ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <AlertTriangle size={18} />
              )}
            </div>
            <p className="text-muted-foreground mt-3 text-sm">
              {stateLabels[stage.state] ?? stage.state} ·{" "}
              {stage.detail || "暂无说明"}
            </p>
          </Link>
        ))}
      </section>

      <section className="border-border bg-card rounded-xl border p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-medium">后台任务</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              处理中 {overview.taskSummary.active} · 失败{" "}
              {overview.taskSummary.failed} · 待核对{" "}
              {overview.taskSummary.unknown}
            </p>
          </div>
          <span className="text-muted-foreground text-xs">刷新后自动恢复</span>
        </div>
        {overview.tasks.length > 0 && (
          <ul className="mt-4 divide-y">
            {overview.tasks.slice(0, 8).map((task) => (
              <li
                key={`${task.source}-${task.id}`}
                className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
              >
                <span>
                  <span className="text-muted-foreground mr-2">
                    {taskSourceLabels[task.source as TaskSource] ?? task.source}
                  </span>
                  {task.typeLabel ?? task.id}
                </span>
                <span
                  className={
                    task.status === "UNKNOWN" || task.status === "FAILED"
                      ? "text-destructive"
                      : "text-muted-foreground"
                  }
                >
                  {task.status === "UNKNOWN"
                    ? "结果待核对"
                    : task.status === "FAILED"
                      ? task.error || "失败"
                      : task.nextAction}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {taskDrawerOpen && (
        <ProjectTaskDrawer
          tasks={overview.tasks}
          truncated={overview.tasksTruncated}
          onClose={() => setTaskDrawerOpen(false)}
        />
      )}
    </main>
  );
}
