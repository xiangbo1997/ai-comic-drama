import {
  gateStates,
  roles,
  type Gate,
  type GateState,
} from "@/lib/director-stages";
import type { TaskStatusProjection } from "@/lib/task-status";
import type { ProviderHealthSummary } from "@/lib/provider-health";

export interface ProjectStageInput {
  id: string;
  state: GateState;
  detail: string;
  locked: boolean;
}

export interface ProjectStageSummary {
  total: number;
  ready: number;
  blocked: number;
  stale: number;
  running: number;
  review: number;
  unknown: number;
  confirm: number;
  missing: number;
  skipped: number;
  nextGate: Gate | null;
  nextAction: string;
  blockers: Array<{
    gate: Gate;
    detail: string;
    locked: boolean;
    state: GateState;
  }>;
}

export interface ProjectOverviewFacts {
  project: {
    id: string;
    title: string;
    status: string;
    episodeNumber: number | null;
    seriesId?: string | null;
    updatedAt: string;
  };
  stages: ProjectStageInput[];
  tasks: TaskStatusProjection[];
  tasksTruncated?: boolean;
  preflight?: {
    status: string;
    blockers?: Array<{
      code: string;
      message: string;
      action: string;
    }>;
  } | null;
  providerHealth?: ProviderHealthSummary | null;
}

export interface ProjectOverview {
  project: ProjectOverviewFacts["project"];
  stages: ProjectStageInput[];
  stageSummary: ProjectStageSummary;
  tasks: TaskStatusProjection[];
  /** 通用任务达到读取上限，更早的没有列出。 */
  tasksTruncated: boolean;
  taskSummary: {
    total: number;
    confirm: number;
    queued: number;
    submitting: number;
    processing: number;
    callbackPending: number;
    succeeded: number;
    failed: number;
    unknown: number;
    canceled: number;
    active: number;
  };
  preflight: {
    status: string;
    blockerCount: number;
    blockers: Array<{
      code: string;
      message: string;
      action: string;
    }>;
  } | null;
  providerHealth: ProviderHealthSummary | null;
  blockers: Array<{
    source: "stage" | "preflight" | "task";
    code: string;
    message: string;
    action: string;
  }>;
}

const pendingStates = new Set<GateState>([
  "missing",
  "review",
  "blocked",
  "stale",
  "running",
  "unknown",
  "confirm",
]);

function actionFor(gate: Gate | null, state: GateState | null): string {
  if (!gate) return "查看项目结果";
  const label = roles[gate].label;
  if (state === "blocked") return `处理${label}`;
  if (state === "stale") return `按当前版本复核${label}`;
  if (state === "unknown") return `核对${label}任务`;
  if (state === "confirm") return `确认${label}计划`;
  if (state === "running") return `查看${label}进度`;
  if (state === "review") return `复核${label}`;
  return `继续${label}`;
}

export function summarizeProjectStages(
  stages: ProjectStageInput[]
): ProjectStageSummary {
  const counts = {
    total: stages.length,
    ready: 0,
    blocked: 0,
    stale: 0,
    running: 0,
    review: 0,
    unknown: 0,
    confirm: 0,
    missing: 0,
    skipped: 0,
  } satisfies Omit<ProjectStageSummary, "nextGate" | "nextAction" | "blockers">;

  const blockers: ProjectStageSummary["blockers"] = [];
  for (const stage of stages) {
    counts[stage.state] += 1;
    if (stage.state === "blocked" || stage.state === "stale") {
      blockers.push({
        gate: stage.id as Gate,
        detail: stage.detail,
        locked: stage.locked,
        state: stage.state,
      });
    }
  }

  const next = stages.find((stage) => pendingStates.has(stage.state));
  const nextGate = (next?.id as Gate | undefined) ?? null;
  return {
    ...counts,
    nextGate,
    nextAction: actionFor(nextGate, next?.state ?? null),
    blockers,
  };
}

export function stageLabel(gate: Gate): string {
  return roles[gate].label;
}

export function stageStateLabel(state: GateState): string {
  return gateStates[state];
}

export function buildProjectOverview(
  facts: ProjectOverviewFacts
): ProjectOverview {
  const stageSummary = summarizeProjectStages(facts.stages);
  const taskSummary = {
    total: facts.tasks.length,
    confirm: facts.tasks.filter((task) => task.status === "CONFIRM").length,
    queued: facts.tasks.filter((task) => task.status === "QUEUED").length,
    submitting: facts.tasks.filter((task) => task.status === "SUBMITTING")
      .length,
    processing: facts.tasks.filter((task) => task.status === "PROCESSING")
      .length,
    callbackPending: facts.tasks.filter(
      (task) => task.status === "CALLBACK_PENDING"
    ).length,
    succeeded: facts.tasks.filter((task) => task.status === "SUCCEEDED").length,
    failed: facts.tasks.filter((task) => task.status === "FAILED").length,
    unknown: facts.tasks.filter((task) => task.status === "UNKNOWN").length,
    canceled: facts.tasks.filter((task) => task.status === "CANCELED").length,
    active: facts.tasks.filter((task) =>
      [
        "QUEUED",
        "SUBMITTING",
        "PROCESSING",
        "CALLBACK_PENDING",
        "UNKNOWN",
      ].includes(task.status)
    ).length,
  };
  const preflight = facts.preflight
    ? {
        status: facts.preflight.status,
        blockerCount: facts.preflight.blockers?.length ?? 0,
        blockers: facts.preflight.blockers ?? [],
      }
    : null;

  const blockers: ProjectOverview["blockers"] = stageSummary.blockers.map(
    (item) => ({
      source: "stage",
      code: item.gate,
      message: item.detail,
      action: actionFor(item.gate, item.state),
    })
  );
  if (preflight) {
    blockers.push(
      ...preflight.blockers.map((item) => ({
        source: "preflight" as const,
        ...item,
      }))
    );
  }
  blockers.push(
    ...facts.tasks
      .filter((task) => task.status === "UNKNOWN" || task.status === "FAILED")
      .map((task) => ({
        source: "task" as const,
        code: task.errorCode ?? task.status.toLowerCase(),
        message:
          task.error ??
          (task.status === "UNKNOWN" ? "任务回执未知" : "任务失败"),
        action: task.nextAction,
      }))
  );

  return {
    project: facts.project,
    stages: facts.stages,
    stageSummary,
    tasks: facts.tasks,
    tasksTruncated: facts.tasksTruncated ?? false,
    taskSummary,
    preflight,
    providerHealth: facts.providerHealth ?? null,
    blockers,
  };
}
