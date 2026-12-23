import { prisma } from "@/lib/prisma";
import {
  buildProjectOverview,
  type ProjectOverview,
  type ProjectOverviewFacts,
} from "@/lib/project-overview";
import {
  projectTaskStatus,
  type TaskSource,
  type TaskStatusInput,
} from "@/lib/task-status";
import type { WritingJobSnapshot } from "@/lib/screenplay/types";
import { buildProviderHealthSummary } from "@/lib/provider-health";
import { directorContext } from "./director-context";
import { readVideoBoardPreflight } from "./video-composition-preflight";
import { listVideoBoardGenerations } from "./video-board-generation";

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function taskInput(task: { input: unknown }): JsonRecord {
  return record(task.input);
}

function taskOutput(task: { output?: unknown | null }): JsonRecord {
  return record(task.output);
}

type GenerationTaskOverviewRow = {
  id: string;
  type: string;
  status: string;
  input: unknown;
  output?: unknown | null;
  error: string | null;
  updatedAt: Date;
};

/** 将 GenerationTask 适配为用户状态，保留助手执行的内部状态。 */
export function taskStatusInputsFromGenerationTasks(
  tasks: GenerationTaskOverviewRow[]
): TaskStatusInput[] {
  return tasks.flatMap((task) => {
    const input = taskInput(task);
    const kind = typeof input.kind === "string" ? input.kind : "";
    if (kind === "producer_checkpoint" || kind === "producer_scene_apply") {
      return [];
    }
    const isAssistant = kind === "assistant_execution_run";
    const output = taskOutput(task);
    const source: TaskSource = isAssistant
      ? "assistant"
      : task.type === "EXPORT"
        ? "export"
        : "generation";
    return [
      {
        source,
        id: task.id,
        rawStatus:
          isAssistant && typeof output.status === "string"
            ? output.status
            : task.status,
        operationId:
          (typeof input.operationId === "string" && input.operationId) ||
          (typeof input.requestId === "string" && input.requestId) ||
          null,
        error: (typeof output.error === "string" && output.error) || task.error,
        errorCode:
          typeof output.errorCode === "string" ? output.errorCode : undefined,
        updatedAt: task.updatedAt,
        mayHaveCharged: isAssistant ? null : undefined,
      },
    ];
  });
}

export function taskStatusInputsFromWritingJobs(
  jobs: Pick<WritingJobSnapshot, "id" | "status" | "error" | "updatedAt">[]
): TaskStatusInput[] {
  return jobs.map((job) => ({
    source: "writing",
    id: job.id,
    rawStatus: job.status,
    error: job.error,
    updatedAt: job.updatedAt,
  }));
}

function taskStatusInputsFromVideoBoard(
  groups: Awaited<ReturnType<typeof listVideoBoardGenerations>>["groups"]
): TaskStatusInput[] {
  return groups.map((group) => ({
    source: "video_board" as const,
    id: group.id,
    rawStatus: group.status,
    operationId: group.operationId,
    error: group.error,
    mayHaveCharged: group.status === "UNKNOWN" ? null : undefined,
    updatedAt: group.createdAt,
  }));
}

export async function readProjectOverview(
  userId: string,
  projectId: string
): Promise<ProjectOverview | null> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: {
      id: true,
      title: true,
      status: true,
      episodeNumber: true,
      seriesId: true,
      updatedAt: true,
    },
  });
  if (!project) return null;

  const context = await directorContext(userId, { projectId });
  if (!context) return null;

  const generationTasks = await prisma.generationTask.findMany({
    where: { projectId },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 100,
    select: {
      id: true,
      type: true,
      status: true,
      input: true,
      output: true,
      error: true,
      updatedAt: true,
    },
  });

  const providerConfigs = await prisma.userAIConfig.findMany({
    where: { userId },
    select: {
      id: true,
      providerId: true,
      selectedModel: true,
      isEnabled: true,
      isDefault: true,
      testStatus: true,
      lastTestedAt: true,
      provider: {
        select: { name: true, slug: true, category: true },
      },
    },
  });

  const [videoBoard, preflight] = await Promise.all([
    listVideoBoardGenerations(userId, projectId).catch(() => ({ groups: [] })),
    readVideoBoardPreflight(userId, projectId).catch((error) => ({
      preflight: {
        status: "unknown",
        blockers: [
          {
            code: "PREFLIGHT_UNAVAILABLE",
            message:
              error instanceof Error
                ? error.message
                : "暂时无法读取生成前预检。",
            action: "稍后重新预检",
          },
        ],
      },
    })),
  ]);

  const inputs = [
    ...taskStatusInputsFromGenerationTasks(generationTasks),
    ...taskStatusInputsFromWritingJobs(context.writing?.jobs ?? []),
    ...taskStatusInputsFromVideoBoard(videoBoard.groups),
  ];
  const tasks = inputs.map(projectTaskStatus);
  const stages = context.report.stages.map((stage) => ({
    id: stage.id,
    state: stage.state,
    detail: stage.detail,
    locked: stage.locked,
  }));
  const preflightData = {
    status: preflight.preflight.status,
    blockers: preflight.preflight.blockers,
    summary:
      "summary" in preflight.preflight ? preflight.preflight.summary : null,
  };
  const hasUsableBoard = !(
    preflightData.summary?.shots === 0 &&
    preflightData.blockers.length > 0 &&
    preflightData.blockers.every((blocker) => blocker.code === "EMPTY_BOARD")
  );
  const facts: ProjectOverviewFacts = {
    project: {
      id: project.id,
      title: project.title,
      status: project.status,
      episodeNumber: project.episodeNumber,
      seriesId: project.seriesId,
      updatedAt: project.updatedAt.toISOString(),
    },
    stages,
    tasks,
    preflight: hasUsableBoard
      ? {
          status: preflightData.status,
          blockers: preflightData.blockers.map((blocker) => ({
            code: blocker.code,
            message: blocker.message,
            action: blocker.action ?? "查看预检详情",
          })),
        }
      : null,
    providerHealth: buildProviderHealthSummary(
      providerConfigs.map((config) => ({
        id: config.id,
        providerId: config.providerId,
        name: config.provider.name,
        slug: config.provider.slug,
        category: config.provider.category,
        selectedModel: config.selectedModel,
        isEnabled: config.isEnabled,
        isDefault: config.isDefault,
        testStatus: config.testStatus,
        lastTestedAt: config.lastTestedAt,
      }))
    ),
  };
  return buildProjectOverview(facts);
}
