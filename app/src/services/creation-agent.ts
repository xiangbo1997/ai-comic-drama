import { projectSkills, type SkillUse } from "./screenplay/skill-selection";
import {
  applyEpisodeTiming,
  episodeTiming,
  type EpisodeTiming,
} from "@/lib/creation-duration";
import { initialSerialState, runSerialTask } from "./creation-serial";
import { serialLeaseUntil, type SerialState } from "./agents/serial-screenplay";
import { stableHash } from "@/lib/stable-hash";
import type { WritingSpecification } from "@/lib/screenplay/types";
import { creationRequirementsStep } from "@/lib/screenplay/creation-requirements";
import { STORY_DOCTOR_DIMENSIONS } from "@/lib/screenplay/contracts";
import {
  readSerialAudit,
  readSerialRatings,
  serialMeetsTarget,
} from "@/lib/serial-screenplay";
import {
  hasCurrentPassingDramaHookReview,
  validateDramaHookPlan,
} from "@/lib/drama-hook-review";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import { checkTextSafety } from "@/lib/content-safety";
import { chatCompletion, type LLMMessage } from "@/services/ai";
import { completeCreationText } from "./creation-model-budget";
import { parseModelBrief, ScreenplayRunBriefZ } from "./creation-brief";
import {
  authorChoicePolicy,
  invalidQuestion,
  readAuthorQuestions,
} from "./creation-choices";
import {
  DramaScriptReviewError,
  generateDramaScript,
  reviewDramaScript,
} from "@/services/drama-script";
import type { DramaScriptArtifact } from "@/types/drama";
import { parseLooseJSON } from "@/lib/json-repair";
import {
  CreationBriefZ,
  MAX_CREATION_EPISODES,
  SerialBriefZ,
  type CreationBrief,
  type CreationMessage,
  type CreationOutput,
  type CreationRun,
} from "@/lib/creation-agent";
import {
  creationEpisodeText,
  creationEpisodeDurationIssue,
  creationEpisodeTimingNote,
  creationSpeech,
  creationWritingSettings,
  persistCreationArtifacts,
} from "./creation-agent-artifacts";
import { GENERAL_WRITING_AGENT_ID } from "@/lib/screenplay/writing-agents";
import {
  readWritingWorkspace,
  writingFullyReviewed,
  saveCreationWritingEpisode,
  createWritingWorkspace,
  type WritingTransaction,
} from "./screenplay/store";

// 每集最多允许六次自动恢复。旧任务的历史审核轮数不能充当本次重试次数。
const MAX_EPISODE_RECOVERIES = 6;

type TaskRow = Awaited<ReturnType<typeof prisma.generationTask.findFirst>>;

const workerState = globalThis as unknown as {
  creationAgentWorker?: ReturnType<typeof setInterval>;
  creationAgentSweep?: boolean;
  creationAgentInFlight?: Set<string>;
};
const inFlight = (workerState.creationAgentInFlight ??= new Set<string>());

function inputOf(task: NonNullable<TaskRow>) {
  return (task.input ?? {}) as {
    kind?: string;
    userId?: string;
    brief?: unknown;
    configId?: string;
    modelId?: string;
    operationId?: string;
    serialSource?: string;
    linkedWorkspace?: string;
    canvasSource?: string;
    clipSec?: number;
    workflow?: "production" | "screenplay";
  };
}

function outputOf(task: NonNullable<TaskRow>) {
  return (task.output ?? {}) as {
    status?: CreationRun["status"];
    brief?: CreationBrief;
    configId?: string;
    modelId?: string;
    error?: string | null;
    result?: CreationRun["result"];
    claimToken?: string;
    serial?: SerialState;
    serialProgress?: string;
    leaseUntil?: number;
    checkpoint?: CreationOutput;
    timingNotes?: string[];
    hookDrafts?: Array<{
      episode: number;
      artifact: Prisma.JsonObject;
      skills?: SkillUse[];
    }>;
    hookFeedback?: string;
    hookRetry?: CreationRun["hookRetry"];
    episodeRecoveries?: number;
    retry?: CreationRun["retry"];
    writingWorkspaceId?: string;
    workflow?: "production" | "screenplay";
  };
}

function hookDraftFor(
  drafts: ReturnType<typeof outputOf>["hookDrafts"],
  episode: number
) {
  const stored: unknown = drafts?.findLast(
    (item) => item.episode === episode
  )?.artifact;
  return stored as DramaScriptArtifact | undefined;
}

function hookRevisionHistoryFor(
  drafts: ReturnType<typeof outputOf>["hookDrafts"],
  episode: number
) {
  const history = (drafts ?? [])
    .filter((item) => item.episode === episode)
    .map((item, index) => {
      const review = (item.artifact as unknown as DramaScriptArtifact)
        .hookReview;
      return {
        attempt: index + 1,
        status: review?.status ?? "UNKNOWN",
        issues: review?.issues?.slice(0, 8) ?? ["审核结果缺少可用意见"],
        recurrenceCount: 0,
        dimensions: review?.dimensions?.map((dimension) => ({
          dimension: dimension.dimension,
          verdict: dimension.verdict,
          sceneIndices: dimension.evidence.map((proof) => proof.sceneIndex),
          evidence: dimension.evidence.map((proof) => proof.quote).slice(0, 4),
          suggestions: dimension.suggestions.slice(0, 4),
        })),
      };
    });
  const seen = new Map<string, number>();
  return history.map((entry) => {
    const recurrenceCount = Math.max(
      ...entry.issues.map((issue) => (seen.get(issue) ?? 0) + 1),
      1
    );
    for (const issue of entry.issues)
      seen.set(issue, (seen.get(issue) ?? 0) + 1);
    return { ...entry, recurrenceCount };
  });
}

const legacyCausalIssue = "因果升级须按实际镜序推进，并服务于本集兑现。";

function isCreationModelTimeout(error: unknown) {
  return (
    error instanceof Error &&
    /LLM chatCompletion timeout \(\d+ms\)/u.test(error.message)
  );
}

function hookFeedbackFor(draft: DramaScriptArtifact) {
  const review = draft.hookReview;
  return (
    review?.issues
      .map((issue) =>
        issue === legacyCausalIssue
          ? (validateDramaHookPlan(draft)[0] ?? issue)
          : issue
      )
      .join("\n") || review?.summary
  );
}

function timingNotes(brief: CreationBrief, output: CreationOutput) {
  return output.episodes.flatMap(
    (episode, index) => creationEpisodeTimingNote(brief, episode, index) ?? []
  );
}

function view(task: NonNullable<TaskRow>): CreationRun {
  const input = inputOf(task);
  const output = outputOf(task);
  let brief: CreationBrief;
  try {
    const schema =
      output.serial || output.result?.storyboardId?.startsWith("screenplay:")
        ? ScreenplayRunBriefZ
        : CreationBriefZ;
    brief = schema.parse(output.brief ?? input.brief);
  } catch {
    brief = {
      title: "未命名作品",
      requirements: "任务数据损坏，请重新开始自动制作。",
      audience: "大众现实向",
      style: "现实向都市短剧",
      aspectRatio: "9:16",
      episodeCount: 1,
      seconds: 60,
    };
  }
  const status =
    output.status ??
    (task.status === "COMPLETED"
      ? "ready"
      : task.status === "FAILED"
        ? "failed"
        : "queued");
  const episode = (output.checkpoint?.episodes.length ?? 0) + 1;
  const draft = hookDraftFor(output.hookDrafts, episode);
  const feedback = output.hookFeedback ?? legacyHookFeedback(output.error);
  const error = output.error ?? task.error ?? null;
  const reviewedEpisode = output.hookDrafts?.findLast(
    ({ episode: reviewed, artifact }) =>
      (status === "ready" || reviewed < episode) &&
      (artifact as unknown as DramaScriptArtifact).hookReview?.status === "PASS"
  )?.episode;
  const hookRecovery =
    status === "ready" || status === "stopped" || status === "saving"
      ? undefined
      : draft
        ? draft.hookReview?.status === "UNKNOWN"
          ? "review"
          : "revise"
        : feedback
          ? "rewrite"
          : undefined;
  return {
    id: task.id,
    ...(input.clipSec && { clipSec: input.clipSec }),
    status,
    brief,
    modelId: output.modelId ?? input.modelId ?? "",
    configId: output.configId ?? input.configId ?? "",
    error:
      status === "failed" && draft && error?.endsWith(legacyCausalIssue)
        ? error.replace(
            legacyCausalIssue,
            hookFeedbackFor(draft) ?? legacyCausalIssue
          )
        : error,
    ...(output.workflow && { workflow: output.workflow }),
    ...(brief.secondsRange && {
      timingNotes: output.checkpoint
        ? timingNotes(brief, output.checkpoint)
        : output.timingNotes,
    }),
    ...(output.serial && {
      completedEpisodes: output.serial.drafts.length,
      serialProgress: output.serialProgress ?? "连续写作待恢复",
    }),
    ...(reviewedEpisode && { hookReviewedEpisode: reviewedEpisode }),
    ...(output.checkpoint && {
      completedEpisodes: output.checkpoint.episodes.length,
    }),
    ...(output.retry &&
      (status === "failed" || status === "stopped") && { retry: output.retry }),
    ...(output.writingWorkspaceId && {
      writingWorkspaceId: output.writingWorkspaceId,
    }),
    ...(hookRecovery && { hookRecovery }),
    ...((status === "queued" || status === "writing") &&
      output.hookRetry && {
        hookRetry: output.hookRetry,
      }),
    ...(output.result ? { result: output.result } : {}),
  };
}

function legacyHookFeedback(error?: string | null) {
  return error?.match(
    /^钩子审核(?:未完成|未通过)，稿件保留待修：([\s\S]+)$/u
  )?.[1];
}

export async function readCreationRun(userId: string, id?: string) {
  const task = await prisma.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      ...(id ? { id } : {}),
      AND: [
        { input: { path: ["kind"], equals: "creation_agent" } },
        ...(id ? [] : [{ input: { path: ["userId"], equals: userId } }]),
      ],
    },
    orderBy: { createdAt: "desc" },
  });
  if (!task) return null;
  const input = inputOf(task);
  if (input.userId !== userId) return null;
  const run = view(task);
  if (input.linkedWorkspace) run.linked = true;
  // 选题建立的需求稿与对话入库的正文共用正式工作区。版本、完成数只能从当前工作区恢复。
  if (
    run.writingWorkspaceId &&
    (input.linkedWorkspace === run.writingWorkspaceId ||
      input.canvasSource ||
      (run.workflow === "screenplay" &&
        run.status === "ready" &&
        !outputOf(task).serial &&
        run.brief.episodeCount <= MAX_CREATION_EPISODES &&
        run.result?.storyboardId === "screenplay:" + run.writingWorkspaceId))
  ) {
    const workspace = await prisma.writingWorkspace.findFirst({
      where: {
        id: run.writingWorkspaceId,
        userId,
        ...(input.linkedWorkspace === run.writingWorkspaceId
          ? {}
          : { operationId: "creation:" + task.id }),
        deletedAt: null,
      },
      select: {
        version: true,
        settings: true,
        artifacts: {
          where: {
            kind: "script",
          },
          select: { currentRevisionId: true },
        },
      },
    });
    if (!workspace)
      return {
        ...run,
        writingWorkspaceId: undefined,
        result: undefined,
        error: "该剧本工作区已移除。",
      };
    run.completedEpisodes = workspace.artifacts.filter(
      (a) => a.currentRevisionId
    ).length;
    run.writingVersion = workspace.version;
    // 集数和时长以工作区为准，在剧本页或对话里改过都能同步。
    const spec = (
      workspace.settings as {
        specification?: Partial<WritingSpecification>;
      } | null
    )?.specification;
    if (spec?.medium === "short_drama" && spec.episodeCount)
      run.brief = {
        ...run.brief,
        episodeCount: spec.episodeCount,
        ...(spec.targetEpisodeSeconds && {
          seconds: spec.targetEpisodeSeconds,
          secondsRange: spec.secondsRange,
        }),
      };
  }
  const serial = outputOf(task).serial;
  if (serial && run.status === "ready" && run.writingWorkspaceId) {
    // 报告只对应这次候选稿。工作区编辑后保留历史，不能沿用旧评分。
    const current = await prisma.writingWorkspace.findFirst({
      where: {
        id: run.writingWorkspaceId,
        userId,
        operationId: "creation:" + task.id,
        deletedAt: null,
      },
      select: { version: true },
    });
    if (!current)
      return {
        ...run,
        writingWorkspaceId: undefined,
        result: undefined,
        serialProgress: "该剧本工作区已移除。",
      };
    if (current.version !== serial.workspaceVersion) {
      // 审核排队和保存基准也会更新工作区版本。仅在原分集仍一致时衔接正式进度，不沿用旧评分。
      const snapshot = await readWritingWorkspace(
        userId,
        run.writingWorkspaceId
      );
      if (snapshot.status === "completed" && writingFullyReviewed(snapshot)) {
        return {
          ...run,
          requirementsState: "review" as const,
          writingVersion: snapshot.version,
          serialProgress: "全剧终审已通过，可以审阅与下载。",
          completedEpisodes: snapshot.units.length,
        };
      }
      const scripts = snapshot.artifacts.filter((a) => a.kind === "script");
      const idea = snapshot.artifacts.find((a) => a.kind === "idea");
      if (
        (snapshot.requirementsBaseline ||
          idea?.review ||
          snapshot.jobs.some(
            (job) =>
              job.artifactKind === "idea" &&
              job.action === "review" &&
              job.targetRevisionId === idea?.revisionId
          )) &&
        scripts.length === serial.drafts.length &&
        serial.drafts.every((draft) =>
          scripts.some(
            (a) =>
              a.unitKey ===
                snapshot.units.find(
                  (u) => u.order === draft.episode && u.unitType === "episode"
                )?.key &&
              a.content.creationAgent === true &&
              a.text === draft.text
          )
        )
      ) {
        const step = creationRequirementsStep(snapshot);
        return {
          ...run,
          requirementsState: step.state,
          writingVersion: snapshot.version,
          serialProgress: step.text,
        };
      }
      return {
        ...run,
        serialProgress: "剧本版本已变化，请在剧本撰写中重新审核当前稿。",
      };
    }
    const last = serial.reports.at(-1);
    if (
      last?.digest === stableHash(serial.drafts) &&
      last.ratings &&
      serial.drafts.length === run.brief.episodeCount
    ) {
      try {
        const raw = JSON.stringify(last);
        const ratings = readSerialRatings(raw, serial.drafts);
        const items = readSerialAudit(raw, serial.drafts);
        if (serialMeetsTarget(ratings) && !items.some((i) => i.fix)) {
          run.requirementsState = "confirm";
          run.writingVersion = current.version;
          run.serialReview = {
            total: ratings.reduce((sum, r) => sum + r.score, 0),
            ratings: ratings.map((r) => ({
              ...r,
              label: STORY_DOCTOR_DIMENSIONS.find(([key]) => key === r.key)![1],
            })),
            items,
            sources:
              serial.research?.sources.filter((s) =>
                /^https:\/\//iu.test(s.url)
              ) ?? [],
          };
        }
      } catch {
        // 历史审读缺少证据时仍允许作者阅读原稿。
      }
    }
    if (!run.serialReview)
      run.serialProgress = "候选稿已保存，当前版本缺少完整的审读证据。";
  }
  if (run.status !== "ready" || run.writingWorkspaceId || serial) return run;
  // 早期完工回执保留了导入副本链接，逐集工作区仍可按原任务找回。
  const workspace = await prisma.writingWorkspace.findFirst({
    where: { userId, operationId: `creation:${run.id}`, deletedAt: null },
    select: { id: true },
  });
  return workspace ? { ...run, writingWorkspaceId: workspace.id } : run;
}

export async function chatCreation(
  userId: string,
  messages: CreationMessage[],
  currentBrief: CreationBrief,
  configId?: string,
  modelId?: string,
  askWhenNeeded = false,
  renewClaim?: () => Promise<void>
) {
  const config = await getUserLLMConfig(userId, configId, modelId);
  if (!config) throw new Error("请先在「模型配置」中配置文字模型");
  const latest = messages.findLast((m) => m.role === "user");
  const preference = latest && episodeTiming(latest.content);
  const brief = applyEpisodeTiming(
    CreationBriefZ.parse(currentBrief),
    preference
  );
  // 后台创作会话已经按整轮限制上下文，同步旧接口仍沿用原长度限制。
  const trimmed = askWhenNeeded
    ? messages
    : messages.slice(-12).map((message) => ({
        role: message.role,
        content: message.content.slice(0, 6000),
      }));
  const prompt: LLMMessage[] = [
    {
      role: "system",
      content:
        `你是项目主 Agent，负责理解用户需求、分析取舍、发现设定矛盾并做创作决策。正式剧本由项目的专业剧本 Agent 负责生成、审核和修订，主 Agent 不直接冒充剧本作者。先把题材、受众、核心冲突、人物关系、集数和时长整理成结构化创作需求，再把决策交给剧本 Agent。只返回 JSON，格式为 {reply:string,brief:{title,requirements,audience,style,aspectRatio,dialogueMode,episodeCount,seconds},question?:string}。dialogueMode 只能是 normal、sparse、silent。‘演出来’默认 normal，只有作者明确要求默剧或无对白时才用 silent。保留用户明确的设定，缺少的字段使用当前 brief。episodeCount 范围 1-${MAX_CREATION_EPISODES}，seconds 范围 10-600，保留原话的约数意图并将分钟转换为秒，分清单集、总片长、开头和单镜。secondsRange 是作者给的单集建议区间，剧情需要可以超出。保留原区间，seconds 仅作估算。reply 用中文简短说明已填写的内容。` +
        "style 只写简短风格名，最多 50 个字符。把光影、表演、镜头等具体风格说明放入 requirements。audience 最多 100 个字符。" +
        (askWhenNeeded
          ? authorChoicePolicy +
            "有待选项时将 questions 放在最外层，与 reply 和 brief 并列。reply 只简短解释为什么要选。不要把待定值写成已确认的 brief。只打招呼或需要开放式补充时使用 question。没有明确的创作请求时也必须先提问。作者明确要求开始且方向清楚才省略这两个字段。"
          : ""),
    },
    {
      role: "user",
      content: JSON.stringify({ currentBrief: brief, messages: trimmed }),
    },
  ];
  const response = askWhenNeeded
    ? await completeCreationText(
        prompt,
        config,
        trimmed.some(
          (message) => message.role === "user" && message.content.length >= 1000
        )
          ? "analysis"
          : "normal",
        renewClaim,
        undefined,
        "creation_chat"
      )
    : await chatCompletion(prompt, {
        config,
        model: modelId || config.model,
        purpose: "creation_chat",
        maxTokens: 1800,
      });
  const parsed = parseLooseJSON(response);
  const result = parsed as {
    reply?: unknown;
    brief?: unknown;
    question?: unknown;
    questions?: unknown;
  };
  const questions = askWhenNeeded
    ? readAuthorQuestions(result.questions)
    : undefined;
  const malformed =
    askWhenNeeded &&
    result.questions != null &&
    !questions &&
    !(Array.isArray(result.questions) && !result.questions.length);
  const question =
    askWhenNeeded && typeof result.question === "string"
      ? result.question.trim().slice(0, 1500)
      : "";
  // 追问期间模型可能把未确定的字段填成空值，仍应保留原需求并让作者回答。
  const draft = parseModelBrief({
    ...brief,
    ...(result.brief ?? {}),
    secondsRange: brief.secondsRange,
    ...((preference || brief.secondsRange) && { seconds: brief.seconds }),
  });
  if (!draft.success && !questions && !question && !malformed)
    throw new Error(draft.message);
  return {
    reply:
      typeof result.reply === "string"
        ? result.reply.slice(0, 2000)
        : "我已根据你的描述更新创作需求。",
    brief: draft.success ? draft.data : brief,
    ...(questions
      ? { questions }
      : question && question.length <= 240 && !malformed
        ? { questions: [{ question, options: [] }] }
        : {}),
    ...(question || malformed ? { question: question || invalidQuestion } : {}),
  };
}

export async function createCreationRun(
  userId: string,
  briefInput: CreationBrief,
  configId: string,
  modelId: string,
  operationId: string,
  conversationThread?: string,
  workflow: "production" | "screenplay" = "production",
  serialSource?: string,
  originalWorkspaceId?: string,
  research?: SerialState["research"]
) {
  const serial = workflow === "screenplay" && !!serialSource;
  const brief = (serial ? SerialBriefZ : CreationBriefZ).parse(briefInput);
  if (!configId || !modelId) throw new Error("请选择已测试成功的文字模型");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(operationId))
    throw new Error("操作标识无效");
  const task = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-agent:${userId}:${operationId}`}, 0))`;
    const existing = await tx.generationTask.findFirst({
      where: {
        type: "SCRIPT_PARSE",
        input: { path: ["kind"], equals: "creation_agent" },
        AND: [
          { input: { path: ["userId"], equals: userId } },
          { input: { path: ["operationId"], equals: operationId } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    if (existing) return existing;
    return tx.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        input: {
          kind: "creation_agent",
          userId,
          operationId,
          ...(conversationThread && { conversationThread }),
          ...(serial && { serialSource }),
          ...(serial && originalWorkspaceId && { originalWorkspaceId }),
          brief: JSON.parse(JSON.stringify(brief)),
          configId,
          modelId,
          workflow,
        },
        output: {
          status: "queued",
          ...(serial && {
            serial: JSON.parse(
              JSON.stringify({ ...initialSerialState(), research })
            ),
            serialProgress: "正在核对原稿与全剧规划",
          }),
          brief: JSON.parse(JSON.stringify(brief)),
          configId,
          modelId,
          workflow,
        },
        startedAt: new Date(),
      },
    });
  });
  const storedWorkflow =
    (task.input as { workflow?: "production" | "screenplay" } | null)
      ?.workflow ?? "production";
  // 同一操作号必须保持原工作流，避免把已在制作中的任务悄悄改成剧本入口。
  if (
    storedWorkflow !== workflow ||
    !!inputOf(task).serialSource !== serial ||
    task.status !== "PROCESSING"
  )
    return view(task);
  if (workflow === "screenplay" && !serial) {
    const settings = creationWritingSettings(brief, configId, modelId);
    const workspace = await createWritingWorkspace(userId, {
      operationId: `creation:${task.id}`,
      title: brief.title,
      settings,
    });
    const updated = await prisma.generationTask.update({
      where: { id: task.id },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        output: {
          status: "ready",
          brief: JSON.parse(JSON.stringify(brief)),
          configId,
          modelId,
          workflow,
          writingWorkspaceId: workspace.id,
          result: {
            screenplayId: workspace.id,
            storyboardId: `screenplay:${workspace.id}`,
            episodes: [],
          },
        },
      },
    });
    return view(updated);
  }
  if (!inFlight.has(task.id)) {
    inFlight.add(task.id);
    void runOneCreationTask(task.id).finally(() => inFlight.delete(task.id));
  }
  return view(task);
}

export async function stopCreationRun(userId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
    const task = await tx.generationTask.findFirst({
      where: {
        id,
        type: "SCRIPT_PARSE",
        input: { path: ["kind"], equals: "creation_agent" },
      },
    });
    if (!task || inputOf(task).userId !== userId) return null;
    const output = outputOf(task);
    if (["ready", "failed", "stopped"].includes(output.status ?? ""))
      return view(task);
    const updated = await tx.generationTask.update({
      where: { id },
      data: {
        status: "FAILED",
        error: output.serial ? "用户已停止剧本创作" : "用户已停止自动制作",
        completedAt: new Date(),
        output: {
          ...output,
          status: "stopped",
          error: output.serial
            ? "已停止剧本创作，已保存的分集可以继续使用。"
            : "已停止自动制作，已保存的分集可以继续使用。",
          retry: {
            phase: output.status === "saving" ? "saving" : "writing",
            token: randomUUID(),
          },
        },
      },
    });
    return view(updated);
  });
}

export async function retryCreationRun(
  userId: string,
  id: string,
  token: string,
  timing?: EpisodeTiming
) {
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
    const task = await tx.generationTask.findUnique({ where: { id } });
    if (
      !task ||
      inputOf(task).kind !== "creation_agent" ||
      inputOf(task).userId !== userId
    )
      return null;
    const output = outputOf(task);
    if (
      task.status !== "FAILED" ||
      (output.status !== "failed" && output.status !== "stopped") ||
      output.retry?.token !== token
    )
      return task;
    const {
      claimToken: _claim,
      leaseUntil: _lease,
      retry: _retry,
      hookFeedback: priorHookFeedback,
      episodeRecoveries: _recoveries,
      ...saved
    } = output;
    if (timing) {
      saved.brief = applyEpisodeTiming(
        CreationBriefZ.parse(saved.brief ?? inputOf(task).brief),
        timing
      );
      if (
        timing.secondsRange &&
        saved.hookRetry?.feedback.startsWith("第 ") &&
        saved.hookRetry.feedback.includes("集时长为")
      )
        delete saved.hookRetry;
    }
    const episode = (saved.checkpoint?.episodes.length ?? 0) + 1;
    const hookFeedback = saved.hookDrafts?.some(
      (item) => item.episode === episode
    )
      ? undefined
      : (priorHookFeedback ?? legacyHookFeedback(saved.error));
    return tx.generationTask.update({
      where: { id },
      data: {
        status: "PROCESSING",
        error: null,
        completedAt: null,
        output: {
          ...saved,
          status: "queued",
          error: null,
          ...(hookFeedback && { hookFeedback }),
        },
      },
    });
  });
  if (updated?.status === "PROCESSING" && !inFlight.has(id)) {
    inFlight.add(id);
    void runOneCreationTask(id).finally(() => inFlight.delete(id));
  }
  return updated ? view(updated) : null;
}

function toOutput(
  brief: CreationBrief,
  artifacts: Awaited<ReturnType<typeof generateDramaScript>>[],
  offset = 0
): CreationOutput {
  const assets = new Map<string, CreationOutput["assets"][number]>();
  const episodes = artifacts.map((artifact, index) => ({
    title: `第${offset + index + 1}集`,
    shots: artifact.scenes.map((scene) => {
      const characters = scene.characters ?? [];
      const props = scene.props ?? [];
      for (const name of props)
        assets.set(`prop:${name}`, {
          kind: "prop",
          name,
          description: `剧情道具：${name}`,
        });
      for (const name of characters)
        assets.set(`character:${name}`, {
          kind: "character",
          name,
          description: `${name}，由剧本生成的角色`,
        });
      if (scene.locationKey)
        assets.set(`location:${scene.locationKey}`, {
          kind: "location",
          name: scene.locationKey,
          description: `故事场景：${scene.locationKey}`,
        });
      return {
        heading: scene.title,
        location: scene.locationKey ?? "未定场景",
        description: [scene.description, scene.actionBeat]
          .filter(Boolean)
          .join("。"),
        ...creationSpeech(
          scene.dialogue?.trim() || scene.narration || "",
          scene.dialogue?.trim() ? characters : ["旁白"]
        ),
        cameraMovement: scene.cameraMovement ?? "固定",
        duration: Math.max(1, Math.round(scene.durationSec)),
        characters,
        props,
      };
    }),
  }));
  return { episodes, assets: [...assets.values()] };
}

export async function runOneCreationTask(id: string) {
  const claimToken = randomUUID();
  const task = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
    const row = await tx.generationTask.findUnique({ where: { id } });
    if (!row || row.status !== "PROCESSING") return null;
    const spec = inputOf(row);
    if (spec.workflow === "screenplay" && !spec.serialSource) return null;
    const existing = outputOf(row);
    if (["stopped", "ready", "failed"].includes(existing.status ?? ""))
      return null;
    if (existing.leaseUntil && existing.leaseUntil > Date.now()) return null;
    const nextStatus =
      existing.checkpoint &&
      existing.checkpoint.episodes.length ===
        CreationBriefZ.safeParse(inputOf(row).brief).data?.episodeCount
        ? "saving"
        : "writing";
    return tx.generationTask.update({
      where: { id },
      data: {
        output: {
          ...existing,
          status: nextStatus,
          claimToken,
          leaseUntil: spec.serialSource
            ? serialLeaseUntil(existing.serial ?? initialSerialState())
            : Date.now() + (nextStatus === "saving" ? 10 * 60_000 : 6 * 60_000),
        },
      },
    });
  });
  if (!task) return;
  const input = inputOf(task);
  if (input.workflow === "screenplay") {
    // 只写剧本和普通建工作区都不能跌入成片工作流。
    if (input.serialSource && input.userId) {
      const output = outputOf(task);
      await runSerialTask(
        id,
        claimToken,
        {
          userId: input.userId,
          configId: input.configId ?? "",
          modelId: input.modelId ?? "",
        },
        output.brief ?? input.brief,
        input.serialSource,
        output.serial ?? initialSerialState(),
        output.writingWorkspaceId
      );
    }
    return;
  }
  const brief = CreationBriefZ.parse(outputOf(task).brief ?? input.brief);
  const configId = input.configId ?? "";
  const modelId = input.modelId ?? "";
  const saved = outputOf(task);
  let checkpoint: CreationOutput = saved.checkpoint ?? {
    episodes: [],
    assets: [],
  };
  const hookDrafts = saved.hookDrafts ?? [];
  let writingWorkspaceId = saved.writingWorkspaceId;
  let hookFeedback = saved.hookFeedback;
  let hookRetry = saved.hookRetry;
  let recoveries = saved.episodeRecoveries ?? 0;
  function scheduleRecovery(reason: string) {
    if (recoveries >= MAX_EPISODE_RECOVERIES)
      throw Error(`第 ${episode} 集已自动重试 ${MAX_EPISODE_RECOVERIES} 次，仍未通过。已保留稿件，请核对后重试。
${reason.slice(0, 500)}`);
    recoveries++;
  }
  let episode = checkpoint.episodes.length + 1;
  let phase: "writing" | "saving" =
    checkpoint.episodes.length === brief.episodeCount ? "saving" : "writing";
  let durationRepairEpisode: number | undefined;
  const invalidDurationIndex = checkpoint.episodes.findIndex((item, index) =>
    creationEpisodeDurationIssue(brief, item, index)
  );
  if (invalidDurationIndex >= 0) {
    durationRepairEpisode = invalidDurationIndex + 1;
    const invalidEpisode = checkpoint.episodes[invalidDurationIndex];
    checkpoint = {
      ...checkpoint,
      episodes: checkpoint.episodes.slice(0, invalidDurationIndex),
    };
    episode = durationRepairEpisode;
    phase = "writing";
    hookFeedback =
      creationEpisodeDurationIssue(
        brief,
        invalidEpisode,
        invalidDurationIndex
      ) ?? "请修正本集对白与镜头总时长，再继续审核。";
    hookRetry = {
      round: saved.hookRetry?.round ?? 0,
      feedback: hookFeedback,
    };
  }
  function rememberHookDraft(
    artifact: DramaScriptArtifact,
    skills?: SkillUse[]
  ) {
    hookDrafts.push({
      episode,
      ...(skills && { skills }),
      artifact: JSON.parse(JSON.stringify(artifact)) as Prisma.JsonObject,
    });
    const episodeDrafts = hookDrafts.filter((item) => item.episode === episode);
    if (episodeDrafts.length > 6) {
      const remove = episodeDrafts.length - 6;
      let removed = 0;
      for (
        let index = 0;
        index < hookDrafts.length && removed < remove;
        index++
      ) {
        if (hookDrafts[index].episode === episode) {
          hookDrafts.splice(index, 1);
          index--;
          removed++;
        }
      }
    }
  }
  const userId = input.userId ?? "";
  const settings = creationWritingSettings(brief, configId, modelId);
  const operationId = `creation:${id}`;
  async function persistEpisode(
    tx: WritingTransaction,
    item: CreationOutput["episodes"][number],
    index: number,
    artifact?: DramaScriptArtifact,
    skills?: SkillUse[]
  ) {
    const replaced = artifact ? saved.checkpoint?.episodes[index] : undefined;
    const writing = await saveCreationWritingEpisode(tx, userId, operationId, {
      title: brief.title,
      settings,
      episodeNumber: index + 1,
      episodeTitle: item.title,
      text: creationEpisodeText(item),
      skills,
      ...(replaced && { replacesText: creationEpisodeText(replaced) }),
      ...(artifact && { newDraft: true, hookReview: artifact.hookReview }),
    });
    writingWorkspaceId = writing.id;
  }
  async function withCurrentClaim(
    work: (tx: WritingTransaction) => Promise<void>
  ) {
    return prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
        const current = await tx.generationTask.findUnique({ where: { id } });
        if (
          current?.status !== "PROCESSING" ||
          outputOf(current).claimToken !== claimToken
        )
          return false;
        await work(tx);
        return saveCheckpoint(undefined, tx);
      },
      { timeout: 30_000 }
    );
  }
  async function saveCheckpoint(
    retryAt?: number,
    db: Pick<WritingTransaction, "generationTask"> = prisma
  ) {
    const saved = await db.generationTask.updateMany({
      where: {
        id,
        status: "PROCESSING",
        output: { path: ["claimToken"], equals: claimToken },
      },
      data: {
        output: {
          status: retryAt ? "queued" : phase,
          brief,
          configId,
          modelId,
          claimToken,
          checkpoint,
          hookDrafts,
          ...(writingWorkspaceId && { writingWorkspaceId }),
          ...(hookFeedback && { hookFeedback }),
          ...(hookRetry && { hookRetry }),
          episodeRecoveries: recoveries,
          leaseUntil: retryAt ?? Date.now() + 30 * 60_000,
        },
      },
    });
    return saved.count === 1;
  }
  try {
    if (checkpoint.episodes.length || durationRepairEpisode !== undefined) {
      if (
        !(await withCurrentClaim(async (tx) => {
          for (const [index, item] of checkpoint.episodes.entries())
            await persistEpisode(tx, item, index);
        }))
      )
        return;
    }
    const config =
      phase === "writing"
        ? await getUserLLMConfig(input.userId ?? "", configId, modelId)
        : null;
    if (phase === "writing" && !config)
      throw new Error("文字模型配置不可用，请重新测试模型");
    while (episode <= brief.episodeCount) {
      const current = await prisma.generationTask.findUnique({
        where: { id },
        select: { status: true, output: true },
      });
      if (
        current?.status !== "PROCESSING" ||
        (current.output as { claimToken?: string } | null)?.claimToken !==
          claimToken
      )
        return;
      const draft =
        durationRepairEpisode === episode
          ? undefined
          : hookDraftFor(hookDrafts, episode);
      const review = draft?.hookReview;
      const feedback =
        hookFeedback ?? (draft ? hookFeedbackFor(draft) : undefined);
      const workspace = writingWorkspaceId
        ? await readWritingWorkspace(userId, writingWorkspaceId)
        : undefined;
      const previous = workspace?.units.flatMap(
        ({ key, title, order, unitType }) => {
          if (
            unitType !== "episode" ||
            order < 1 ||
            order > checkpoint.episodes.length
          )
            return [];
          const script = workspace.artifacts.find(
            (item) =>
              item.kind === "script" && item.unitKey === key && item.revisionId
          );
          if (!script?.text.trim()) return [];
          return [
            `${title}：${
              script.text.length > 1400
                ? script.text.slice(0, 600) + "\n…\n" + script.text.slice(-800)
                : script.text
            }`,
          ];
        }
      );
      // 旧版可能只因估时拒收了已审通过的稿件。切到建议区间后复用原文。
      const selected = await projectSkills({
        settings: workspace?.settings ?? settings,
      });
      const agentId: string = selected.agent?.id ?? GENERAL_WRITING_AGENT_ID;
      // 技能版本独立记录，复审保持原候选与指纹不变。
      const reuse =
        brief.secondsRange &&
        draft &&
        !hookFeedback &&
        hasCurrentPassingDramaHookReview(draft);
      const usedSkills =
        reuse || (draft && review?.status === "UNKNOWN")
          ? hookDrafts.findLast((item) => item.episode === episode)?.skills
          : selected.versions;
      const candidate =
        reuse && draft
          ? draft
          : draft && review?.status === "UNKNOWN"
            ? reviewDramaScript(draft, config ?? undefined, true, agentId)
            : generateDramaScript(
                {
                  worldview:
                    brief.requirements +
                    `\n请生成第${episode}集（共${brief.episodeCount}集）。` +
                    (episode === brief.episodeCount
                      ? "收束全剧核心冲突，按用户的结尾要求保留余味。"
                      : selected.agent?.ending
                        ? "本集讲完就收。"
                        : "本集结尾留下可继续的戏剧钩子。"),
                  // 前情只供编剧衔接，避免占用市场调研的世界观字数或进入检索。
                  ...(previous?.length && {
                    platformContext: previous.join("\n\n"),
                  }),
                  writingGuidance: selected.instructions,
                  writingAgentId: agentId,
                  filmTitle: brief.title,
                  genre: brief.audience,
                  durationSec: brief.seconds,
                  ...(brief.secondsRange && {
                    secondsRange: brief.secondsRange,
                  }),
                  aspectRatio: brief.aspectRatio,
                  style: brief.style,
                },
                config ?? undefined,
                {
                  userId: input.userId ?? "",
                  repairInvalidReport: true,
                  ...(feedback && {
                    hookRevision: {
                      feedback,
                      ...(draft && { draft }),
                      history: hookRevisionHistoryFor(hookDrafts, episode),
                    },
                  }),
                }
              );
      let artifact: DramaScriptArtifact;
      try {
        artifact = await candidate;
      } catch (error) {
        if (!(error instanceof DramaScriptReviewError)) throw error;
        const failedDraft = error.artifact;
        rememberHookDraft(failedDraft, usedSkills);
        const round = (hookRetry?.round ?? 0) + 1;
        const needsRevision =
          failedDraft.hookReview?.status === "NEEDS_REVISION";
        // 首次拿到有效修订意见后立即修稿，反复退回或审核不可用时让出执行槽。
        const delay =
          needsRevision && (round === 1 || review?.status === "UNKNOWN")
            ? 0
            : Math.min(15_000 * 2 ** Math.min(round - 1, 6), 15 * 60_000);
        const retryAt = delay ? Date.now() + delay : undefined;
        hookRetry = {
          round,
          feedback: hookFeedbackFor(failedDraft) ?? error.message,
          ...(retryAt && { retryAt }),
        };
        scheduleRecovery(hookRetry.feedback);
        if (!(await saveCheckpoint(retryAt)) || retryAt) return;
        continue;
      }
      const next = toOutput(brief, [artifact], episode - 1);
      if (!checkTextSafety(JSON.stringify(next)).safe)
        throw new Error("本集生成内容未通过内容安全检查");
      const durationIssue = creationEpisodeDurationIssue(
        brief,
        next.episodes[0],
        episode - 1
      );
      if (durationIssue) {
        rememberHookDraft(artifact, usedSkills);
        hookFeedback = durationIssue;
        hookRetry = {
          round: (hookRetry?.round ?? 0) + 1,
          feedback: durationIssue,
          retryAt: Date.now() + 15_000,
        };
        scheduleRecovery(durationIssue);
        await saveCheckpoint(hookRetry.retryAt);
        return;
      }
      if (artifact !== draft && (draft || hookFeedback))
        rememberHookDraft(artifact, usedSkills);
      const previousCheckpoint = checkpoint;
      const previousWorkspaceId = writingWorkspaceId;
      checkpoint = {
        episodes: [...checkpoint.episodes, ...next.episodes],
        assets: [
          ...new Map(
            [...checkpoint.assets, ...next.assets].map((asset) => [
              `${asset.kind}:${asset.name}`,
              asset,
            ])
          ).values(),
        ],
      };
      hookFeedback = undefined;
      hookRetry = undefined;
      recoveries = 0;
      try {
        if (
          !(await withCurrentClaim((tx) =>
            persistEpisode(
              tx,
              next.episodes[0],
              episode - 1,
              artifact,
              usedSkills
            )
          ))
        )
          return;
      } catch (error) {
        checkpoint = previousCheckpoint;
        writingWorkspaceId = previousWorkspaceId;
        throw error;
      }
      episode++;
    }
    const output = checkpoint;
    const safety = checkTextSafety(JSON.stringify({ brief, output }));
    if (!safety.safe) throw new Error("生成内容未通过内容安全检查");
    phase = "saving";
    if (!(await saveCheckpoint())) return;
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
        const current = await tx.generationTask.findUnique({ where: { id } });
        const currentOutput = current ? outputOf(current) : null;
        if (
          !current ||
          current.status !== "PROCESSING" ||
          currentOutput?.claimToken !== claimToken ||
          currentOutput.status === "stopped"
        )
          return;
        const result = await persistCreationArtifacts(
          tx,
          input.userId ?? "",
          id,
          brief,
          output,
          inputOf(current).clipSec
        );
        await tx.generationTask.update({
          where: { id },
          data: {
            status: "COMPLETED",
            output: {
              status: "ready",
              brief,
              configId,
              modelId,
              result,
              ...(brief.secondsRange && {
                timingNotes: timingNotes(brief, checkpoint),
              }),
              hookDrafts,
            },
            completedAt: new Date(),
            error: null,
          },
        });
      },
      // 十集创作会一次写入剧本、资产、系列、项目和分镜。保存事务必须覆盖完整导入，
      // 但发布脚本会在有 PROCESSING 任务时阻止切换，避免中途留下半套产物。
      { timeout: 300_000 }
    );
  } catch (error) {
    if (error instanceof DramaScriptReviewError)
      rememberHookDraft(error.artifact);
    const timeout = isCreationModelTimeout(error);
    const message =
      timeout && recoveries >= MAX_EPISODE_RECOVERIES
        ? `第 ${episode} 集模型连续超时，多次重试未恢复。已保留稿件，请核对文字模型后重试。`
        : error instanceof Error
          ? error.message
          : String(error);
    if (timeout && recoveries < MAX_EPISODE_RECOVERIES) {
      recoveries++;
      const retryAt = Date.now() + 15_000;
      hookRetry = {
        round: (hookRetry?.round ?? 0) + 1,
        feedback: "模型调用超时，已保留当前检查点并安排自动重试。",
        retryAt,
      };
      if (await saveCheckpoint(retryAt)) return;
    }
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
        const current = await tx.generationTask.findUnique({ where: { id } });
        const currentOutput = current ? outputOf(current) : null;
        if (
          !current ||
          current.status !== "PROCESSING" ||
          currentOutput?.claimToken !== claimToken
        )
          return;
        await tx.generationTask.update({
          where: { id },
          data: {
            status: "FAILED",
            output: {
              status: "failed",
              brief,
              configId,
              modelId,
              error: message.slice(0, 2000),
              claimToken,
              checkpoint,
              hookDrafts,
              ...(writingWorkspaceId && { writingWorkspaceId }),
              ...(hookFeedback && { hookFeedback }),
              retry: { phase, token: claimToken },
            },
            error: message.slice(0, 2000),
            completedAt: new Date(),
          },
        });
      })
      .catch(() => {});
  }
}

export async function sweepCreationAgentTasks() {
  if (workerState.creationAgentSweep) return;
  workerState.creationAgentSweep = true;
  try {
    const tasks = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "GenerationTask"
      WHERE type = 'SCRIPT_PARSE' AND status = 'PROCESSING'
        AND input->>'kind' = 'creation_agent'
        AND (input->>'workflow' IS DISTINCT FROM 'screenplay' OR COALESCE(input->>'serialSource','') <> '')
        AND CASE WHEN jsonb_typeof(output->'leaseUntil') = 'number'
             THEN (output->>'leaseUntil')::numeric <= ${Date.now()} ELSE true END
      ORDER BY "updatedAt" ASC LIMIT 10
    `;
    for (const task of tasks) {
      if (inFlight.has(task.id)) continue;
      inFlight.add(task.id);
      void runOneCreationTask(task.id).finally(() => inFlight.delete(task.id));
    }
  } finally {
    workerState.creationAgentSweep = false;
  }
}

export function startCreationAgentWorker() {
  if (workerState.creationAgentWorker) return;
  workerState.creationAgentWorker = setInterval(
    () => void sweepCreationAgentTasks().catch(() => {}),
    15_000
  );
  workerState.creationAgentWorker.unref();
  void sweepCreationAgentTasks().catch(() => {});
}
