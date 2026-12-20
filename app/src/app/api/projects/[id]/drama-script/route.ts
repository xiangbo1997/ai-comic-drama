import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { checkDramaScriptWorldviewSafety } from "@/lib/content-safety";
import { getUserLLMConfig } from "@/lib/ai-config";
import {
  generateDramaScript,
  DramaScriptReviewError,
  reviewDramaScript,
} from "@/services/drama-script";
import {
  dramaResearchDate,
  loadDramaResearch,
} from "@/services/drama-market-research";
import { DramaResearchInputZ } from "@/lib/drama-market-research";
import {
  derivePreviousEpisodeRecap,
  readStoredGenre,
} from "@/services/drama-script-context";
import { prisma } from "@/lib/prisma";
import { chronicleEpisode } from "@/services/series/chronicler";
import {
  ensureDramaAgentWorkspace,
  saveDramaAgentEpisodeInTransaction,
} from "@/services/screenplay/drama-agent-platform";
import {
  readWritingWorkspace,
  startWritingJob,
} from "@/services/screenplay/store";
import type { DramaScriptArtifact, DramaScriptInput } from "@/types/drama";

import { createLogger } from "@/lib/logger";
const log = createLogger("api:projects:drama-script");

// 脚本生成为长文本 LLM 调用（8K maxTokens，实测上游需 130-180 秒）。
// 虽为 fire-and-forget + 任务轮询，仍声明 maxDuration 兜底，与 export 路由一致。
export const maxDuration = 300;
const TASK_RECOVERY_MS = 16 * 60_000;

interface RouteParams {
  params: Promise<{ id: string }>;
}

// 生成短剧脚本请求体校验
const GenerateSchema = z.object({
  worldview: z.string().trim().min(1).max(8000),
  protagonist: z.string().trim().max(2000).optional(),
  characterNames: z.array(z.string().max(100)).max(20).optional(),
  filmTitle: z.string().trim().max(200).optional(),
  genre: z.string().trim().max(100).optional(),
  durationSec: z.number().int().min(10).max(600).optional(),
  aspectRatio: z.string().max(20).optional(),
  style: z.string().max(50).optional(),
  reuseProducerTask: z.literal(true).optional(),
  researchTaskId: z.string().min(1).max(100).optional(),
});
const ReviewSchema = z.object({
  reviewDraftTaskId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
});

function dramaTaskScope(projectId: string, userId: string) {
  return {
    projectId,
    type: "SCRIPT_PARSE" as const,
    AND: [
      { input: { path: ["kind"], equals: "drama_script" } },
      { input: { path: ["userId"], equals: userId } },
    ],
  };
}

/**
 * POST /api/projects/[id]/drama-script
 *
 * 世界观 → 结构化短剧脚本（阶段1）。脚本生成为纯 LLM，不扣积分（鼓励创作打磨，
 * 与 /api/script/parse 一致）。异步化：建 GenerationTask → fire-and-forget →
 * 落 ShortDramaScript → 返回 taskId，前端轮询 GET /api/script/parse/[id]。
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "请先登录" }, { status: 401 });
    }

    const { id } = await params;

    // 项目归属校验（带系列字段：续集自动衔接前情用；带 generationParams：读题材）
    const project = await prisma.project.findFirst({
      where: { id, userId: session.user.id },
      select: {
        id: true,
        title: true,
        seriesId: true,
        episodeNumber: true,
        generationParams: true,
      },
    });
    if (!project) {
      return NextResponse.json({ error: "项目不存在" }, { status: 404 });
    }

    const body = await request.json();
    if (body && typeof body === "object" && "reviewDraftTaskId" in body) {
      const reviewRequest = ReviewSchema.safeParse(body);
      if (!reviewRequest.success)
        return NextResponse.json({ error: "待修稿编号无效" }, { status: 400 });
      return await startDraftReview(reviewRequest.data.reviewDraftTaskId, {
        ...project,
        userId: session.user.id,
      });
    }
    const parsed = GenerateSchema.safeParse(body);
    if (!parsed.success) {
      log.warn("Drama script request rejected: invalid params", {
        projectId: id,
        fields: Object.keys(parsed.error.flatten().fieldErrors),
      });
      return NextResponse.json(
        { error: "请求参数无效", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    // 系列第 N>1 集：服务端自动生成上一集前情提要，让本集剧情承接结尾钩子
    const previousEpisodeRecap = await derivePreviousEpisodeRecap(project);
    // 题材（批 3）：客户端显式传入优先；未传则回落项目已存的 generationParams.genre。
    // 回落在服务端做而非各前端调用点做——否则新增一个调用方就漏一次题材注入
    // （编辑器脚本面板、制片人向导、系列续集三条路径都靠这一处收口）。
    const genre = parsed.data.genre?.trim() || readStoredGenre(project);
    const { reuseProducerTask, ...scriptParams } = parsed.data;
    const input: DramaScriptInput = {
      ...scriptParams,
      ...(genre ? { genre } : {}),
      ...(previousEpisodeRecap ? { previousEpisodeRecap } : {}),
      researchAsOf: dramaResearchDate(),
    };
    if (input.researchTaskId) {
      try {
        input.marketResearch = await loadDramaResearch(
          session.user.id,
          id,
          input.researchTaskId,
          DramaResearchInputZ.parse(input)
        );
      } catch (error) {
        return NextResponse.json(
          {
            error:
              error instanceof Error ? error.message : "研究不可用，请重新检索",
          },
          { status: 409 }
        );
      }
    }

    // 内容安全（对世界观文本审核）
    const safetyCheck = checkDramaScriptWorldviewSafety(input.worldview);
    if (!safetyCheck.safe) {
      log.warn("Drama script request rejected: content safety", {
        projectId: id,
        blockedKeywords: safetyCheck.blockedKeywords,
      });
      return NextResponse.json(
        {
          error: "内容不符合安全规范",
          reason: safetyCheck.reason,
          blockedKeywords: safetyCheck.blockedKeywords,
        },
        { status: 400 }
      );
    }

    const llmConfig = await getUserLLMConfig(session.user.id);
    if (!llmConfig) {
      log.warn("Drama script request rejected: LLM not configured", {
        projectId: id,
      });
      return NextResponse.json(
        { error: "请先在「设置 > AI 模型配置」中配置大语言模型" },
        { status: 400 }
      );
    }

    // 生成前先创建或读取平台剧本工作区。后续每集正文和审核历史都写入同一工作区。
    // 这一步只建立创作简报，不调用模型，也不会覆盖已有工作区版本。
    const platformWorkspace = await ensureDramaAgentWorkspace({
      userId: session.user.id,
      projectId: id,
      title: project.title,
      artifactInput: {
        worldview: input.worldview,
        style: input.style || "anime",
        aspectRatio:
          input.aspectRatio === "16:9" || input.aspectRatio === "1:1"
            ? input.aspectRatio
            : "9:16",
        filmTitle: input.filmTitle,
        genre: input.genre,
        durationSec: input.durationSec ?? 60,
      },
      episodeCount: Math.max(1, project.episodeNumber ?? 1),
      model: { configId: llmConfig.configId, modelId: llmConfig.model },
    });
    const priorPlatformScripts = platformWorkspace.artifacts
      .filter(
        (item) =>
          item.kind === "script" &&
          Number(item.unitKey.replace("episode-", "")) <
            (project.episodeNumber ?? 1)
      )
      .sort(
        (left, right) =>
          Number(left.unitKey.replace("episode-", "")) -
          Number(right.unitKey.replace("episode-", ""))
      )
      .slice(-2);
    if (priorPlatformScripts.length) {
      input.platformContext = priorPlatformScripts
        .map((item) => `${item.unitKey}：${item.text.slice(0, 2400)}`)
        .join("\n\n");
    }

    // 制片人重试可能是响应丢失，按完整输入指纹复用进行中/已完成任务。
    // 事务级项目锁覆盖查询与创建，避免双击或多个标签页同时启动重复 LLM 调用。
    const producerRequestHash = reuseProducerTask
      ? createHash("sha256").update(JSON.stringify(input)).digest("hex")
      : undefined;
    const taskData = {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: "drama_script",
        projectId: id,
        userId: session.user.id,
        researchAsOf: input.researchAsOf,
        ...(input.marketResearch
          ? { marketResearch: JSON.parse(JSON.stringify(input.marketResearch)) }
          : {}),
        ...(producerRequestHash ? { producerRequestHash } : {}),
      },
      projectId: id,
      startedAt: new Date(),
    } as const;
    const { task, reused } = producerRequestHash
      ? await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`producer-drama:${id}`}, 0))`;
          const existing = await tx.generationTask.findFirst({
            where: {
              projectId: id,
              type: "SCRIPT_PARSE",
              status: { in: ["PENDING", "PROCESSING", "COMPLETED"] },
              AND: [
                { input: { path: ["kind"], equals: "drama_script" } },
                { input: { path: ["userId"], equals: session.user.id } },
                {
                  input: {
                    path: ["producerRequestHash"],
                    equals: producerRequestHash,
                  },
                },
              ],
            },
            orderBy: { createdAt: "desc" },
          });
          if (existing) {
            if (existing.status !== "COMPLETED")
              return { task: existing, reused: true };
            const output = existing.output as { scriptId?: unknown } | null;
            // 已完成任务不等于脚本仍存在，不能复用已删除或跨项目资源的旧 output。
            if (typeof output?.scriptId === "string") {
              const script = await tx.shortDramaScript.findFirst({
                where: { id: output.scriptId, projectId: id },
                select: { id: true },
              });
              if (script) return { task: existing, reused: true };
            }
          }
          return {
            task: await tx.generationTask.create({ data: taskData }),
            reused: false,
          };
        })
      : {
          task: await prisma.generationTask.create({ data: taskData }),
          reused: false,
        };

    if (reused) {
      return NextResponse.json({
        taskId: task.id,
        status: task.status,
        reused: true,
      });
    }

    void runDramaScriptTask(
      task.id,
      id,
      () => generateDramaScript(input, llmConfig, { userId: session.user.id }),
      {
        userId: session.user.id,
        seriesId: project.seriesId,
        episodeNumber: project.episodeNumber,
      }
    ).catch((err) => {
      log.error(`Background drama-script task ${task.id} unhandled:`, err);
    });

    return NextResponse.json({ taskId: task.id, status: "PROCESSING" });
  } catch (error) {
    log.error("Drama script POST error:", error);
    const message =
      error instanceof Error
        ? error.message
        : "Failed to generate drama script";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function startDraftReview(
  sourceTaskId: string,
  project: {
    id: string;
    userId: string;
    seriesId: string | null;
    episodeNumber: number | null;
  }
) {
  const scope = dramaTaskScope(project.id, project.userId);
  const source = await prisma.generationTask.findFirst({
    where: { ...scope, id: sourceTaskId, status: "FAILED" },
    select: { output: true },
  });
  const rejectedDraft = (
    source?.output as {
      rejectedDraft?: DramaScriptArtifact;
    } | null
  )?.rejectedDraft;
  if (!rejectedDraft)
    return NextResponse.json(
      { error: "待修稿不存在，请刷新后重试" },
      { status: 404 }
    );

  const config = await getUserLLMConfig(project.userId);
  if (!config)
    return NextResponse.json(
      { error: "请先在「设置 > AI 模型配置」中配置大语言模型" },
      { status: 400 }
    );

  const { task, reused } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`drama-draft-review:${project.id}:${sourceTaskId}`}, 0))`;
    const existing = await tx.generationTask.findFirst({
      where: {
        ...scope,
        status: { in: ["PROCESSING", "COMPLETED", "FAILED"] },
        createdAt: { gte: new Date(Date.now() - TASK_RECOVERY_MS) },
        AND: [
          ...scope.AND,
          { input: { path: ["reviewDraftTaskId"], equals: sourceTaskId } },
        ],
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, output: true },
    });
    if (existing && existing.status !== "COMPLETED")
      return { task: existing, reused: true };
    const savedScriptId = (existing?.output as { scriptId?: string } | null)
      ?.scriptId;
    if (
      existing &&
      savedScriptId &&
      (await tx.shortDramaScript.findFirst({
        where: { id: savedScriptId, projectId: project.id },
        select: { id: true },
      }))
    )
      return { task: existing, reused: true };
    const task = await tx.generationTask.create({
      data: {
        projectId: project.id,
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        input: {
          kind: "drama_script",
          userId: project.userId,
          reviewDraftTaskId: sourceTaskId,
        },
        output: { rejectedDraft: JSON.parse(JSON.stringify(rejectedDraft)) },
        startedAt: new Date(),
      },
    });
    return { task, reused: false };
  });
  if (!reused)
    void runDramaScriptTask(
      task.id,
      project.id,
      () => reviewDramaScript(rejectedDraft, config),
      project
    );
  return NextResponse.json({ taskId: task.id, status: task.status });
}

/** 后台创作或重审，审核通过后保存脚本并写回任务。 */
async function runDramaScriptTask(
  taskId: string,
  projectId: string,
  prepareArtifact: () => Promise<DramaScriptArtifact>,
  series: {
    userId: string;
    seriesId: string | null;
    episodeNumber: number | null;
  }
): Promise<void> {
  try {
    const artifact = await prepareArtifact();

    // 兼容部署前已经创建、但尚未关联剧本工作区的旧任务。
    await ensureDramaAgentWorkspace({
      userId: series.userId,
      projectId,
      title: artifact.filmTitle,
      artifactInput: artifact,
      episodeCount: Math.max(1, series.episodeNumber ?? 1),
    });

    const scriptDoc = JSON.parse(JSON.stringify(artifact));
    const created = await prisma.$transaction(async (tx) => {
      const script = await tx.shortDramaScript.create({
        data: {
          projectId,
          filmTitle: artifact.filmTitle,
          genre: artifact.genre,
          durationSec: artifact.durationSec,
          aspectRatio: artifact.aspectRatio,
          style: artifact.style,
          protagonist: artifact.protagonist,
          worldview: artifact.worldview,
          scriptDoc,
        },
      });
      await saveDramaAgentEpisodeInTransaction(tx, {
        userId: series.userId,
        projectId,
        title: artifact.filmTitle,
        episodeNumber: series.episodeNumber ?? 1,
        artifact,
      });
      const platform = await tx.writingWorkspace.findFirst({
        where: {
          userId: series.userId,
          operationId: `project-writing-${projectId}`,
          deletedAt: null,
        },
        select: { id: true },
      });

      await tx.generationTask.update({
        where: { id: taskId },
        data: {
          status: "COMPLETED",
          output: {
            scriptId: script.id,
            writingWorkspaceId: platform?.id,
            ...scriptDoc,
          },
          completedAt: new Date(),
        },
      });
      return {
        script,
        platform,
      };
    });
    log.info(
      `Drama script task ${taskId} completed → script ${created.script.id}`
    );

    // 钩子审核属于 Agent 专用审核。正文仍交给平台十维审核队列，
    // 队列暂不可用时保留正文，用户可在剧本工作区重试。
    if (created.platform) {
      try {
        const workspace = await readWritingWorkspace(
          series.userId,
          created.platform.id
        );
        if (
          process.env.SCREENPLAY_WRITING_ENABLED === "true" &&
          workspace.settings.configId &&
          workspace.settings.modelId
        ) {
          await startWritingJob(series.userId, created.platform.id, {
            action: "review",
            artifactKind: "script",
            unitKey: `episode-${series.episodeNumber ?? 1}`,
            idempotencyKey: `drama-agent-review:${created.platform.id}:${artifact.hookReview?.inputFingerprint ?? taskId}`,
            expectedVersion: workspace.version,
            auto: false,
          });
        }
      } catch (reviewError) {
        log.warn(`Drama script task ${taskId} platform review enqueue failed`, {
          error:
            reviewError instanceof Error
              ? reviewError.message
              : String(reviewError),
        });
      }
    }

    // 系列集：脚本定稿后 fire-and-forget 归档进故事圣经（跨集记忆增量更新）。
    // 静默失败，不回写 task 状态、不影响已交付的脚本。
    if (series.seriesId && series.episodeNumber != null) {
      void chronicleEpisode({
        seriesId: series.seriesId,
        projectId,
        episodeNumber: series.episodeNumber,
        userId: series.userId,
      }).catch((chronicleErr) => {
        log.warn(`Drama script task ${taskId} 归档失败（脚本已交付）`, {
          error:
            chronicleErr instanceof Error
              ? chronicleErr.message
              : String(chronicleErr),
        });
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`Drama script task ${taskId} failed:`, message);
    await prisma.generationTask
      .update({
        where: { id: taskId },
        data: {
          status: "FAILED",
          ...(err instanceof DramaScriptReviewError
            ? {
                output: {
                  rejectedDraft: JSON.parse(JSON.stringify(err.artifact)),
                  hookReview: JSON.parse(
                    JSON.stringify(err.artifact.hookReview)
                  ),
                },
              }
            : {}),
          error: message.slice(0, 2000),
          completedAt: new Date(),
        },
      })
      .catch((updateErr) => {
        log.error(`Failed to mark task ${taskId} FAILED:`, updateErr);
      });
  }
}

/**
 * GET /api/projects/[id]/drama-script
 * 列出项目下的短剧脚本（最新在前）。
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "请先登录" }, { status: 401 });
    }

    const { id } = await params;
    const project = await prisma.project.findFirst({
      where: { id, userId: session.user.id },
      select: { id: true },
    });
    if (!project) {
      return NextResponse.json({ error: "项目不存在" }, { status: 404 });
    }

    const includeTask = request.nextUrl.searchParams.get("task") === "latest";
    const task = includeTask
      ? await prisma.generationTask.findFirst({
          where: dramaTaskScope(id, session.user.id),
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            status: true,
            error: true,
            input: true,
            output: true,
            createdAt: true,
          },
        })
      : null;
    const scripts = await prisma.shortDramaScript.findMany({
      where: { projectId: id },
      orderBy: { updatedAt: "desc" },
    });
    if (!includeTask) return NextResponse.json({ scripts });
    const rejectedDraft = (
      task?.output as {
        rejectedDraft?: DramaScriptArtifact;
      } | null
    )?.rejectedDraft;
    const recent =
      task && task.createdAt.getTime() >= Date.now() - TASK_RECOVERY_MS;
    const expiredReviewSource =
      task?.status === "PROCESSING" && !recent && rejectedDraft
        ? (task.input as { reviewDraftTaskId?: string }).reviewDraftTaskId
        : undefined;
    if (expiredReviewSource)
      return NextResponse.json({
        scripts,
        task: {
          id: expiredReviewSource,
          status: "UNKNOWN",
          error: "原稿重审状态未知，已保留原稿。可以重新审核。",
          rejectedDraft,
        },
      });
    const recover =
      task && (recent || (task.status === "FAILED" && rejectedDraft));
    return NextResponse.json({
      scripts,
      task: recover
        ? {
            id: task.id,
            status: task.status,
            error: task.error,
            rejectedDraft,
          }
        : null,
    });
  } catch (error) {
    log.error("Drama script GET error:", error);
    return NextResponse.json({ error: "获取短剧脚本失败" }, { status: 500 });
  }
}
