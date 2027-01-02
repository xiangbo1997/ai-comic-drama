import { clipWithin, type VideoClipLimit } from "@/lib/segment-planning";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { jimengImportRequest } from "@/lib/jimeng-import-request";
import type { Prisma } from "@prisma/client";
import type {
  StoryboardPart,
  StoryboardRequest,
} from "../creation-storyboard-director";

/** 拆到一半的分镜，按作品、集数和正文版本保存。对话、目标和重新点按钮都从这里接着做。 */
type Saved = {
  message: string;
  clipSec?: number;
  configId?: string;
  modelId?: string;
  parts: StoryboardPart[];
  /** 最后一次调用结果不明，可能已经计费。接着拆之前要作者核对用量。 */
  uncertain?: boolean;
};
type Scope = {
  userId: string;
  runId: string;
  episode: number;
  sourceId: string;
};
const KIND = "storyboard_parts";
const idOf = (scope: Scope) => "storyboard-parts:" + stableHash(scope);

// 只说“拆分镜”或回答段长，没有新的创作要求时，沿用上次的要求接着做。“重新”拆不算。
const plainLine =
  /^(?:请|帮我|给我|现在|继续|接着|就?用|按|照|当前|现有|这一?[版集]|本集|第.{1,3}集|正文|审核通过的|剧本|把|将|完整|一路|去|拆|分|成|做|到|生成|制作|分镜|镜头|已有|保留|了|吧|[，,。！!、\s])+$/u;
const clipLine = /^这集每个生成段最多 \d+ 秒，按这个上限生成分镜。$/u;
const plainAsk = (message: string) =>
  message
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .every(
      (line) =>
        clipLine.test(line) ||
        plainLine.test(line) ||
        !!jimengImportRequest(line)
    );

/** 部署前失败的回合把分段留在会话记录里，同样可以接着用。 */
async function fromConversation(scope: Scope): Promise<Saved | undefined> {
  const row = await prisma.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      status: "FAILED",
      AND: [
        { input: { path: ["userId"], equals: scope.userId } },
        { output: { path: ["runId"], equals: scope.runId } },
        {
          output: {
            path: ["storyboardRetry", "question", "sourceId"],
            equals: scope.sourceId,
          },
        },
        {
          output: {
            path: ["storyboardRetry", "question", "episode"],
            equals: scope.episode,
          },
        },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { input: true, output: true },
  });
  const retry = (
    row?.output as {
      storyboardRetry?: {
        question: { suggested: number };
        preferences: string;
        parts: StoryboardPart[];
        uncertain?: boolean;
      };
    } | null
  )?.storyboardRetry;
  if (!retry?.parts.length) return;
  const input = row!.input as { message: string } & Pick<
    Saved,
    "configId" | "modelId"
  >;
  return {
    message: retry.preferences + "\n" + input.message,
    clipSec: retry.question.suggested,
    configId: input.configId,
    modelId: input.modelId,
    parts: retry.parts,
    uncertain: retry.uncertain,
  };
}

export async function savedStoryboard(
  scope: Scope
): Promise<(Saved & { shots: number }) | undefined> {
  const row = await prisma.generationTask.findUnique({
    where: { id: idOf(scope) },
    select: { output: true },
  });
  const saved =
    (row?.output as Saved | null | undefined) ??
    (await fromConversation(scope));
  if (!saved?.parts?.length) return;
  const shots = saved.parts.reduce((count, part) => {
    try {
      return (
        count + (JSON.parse(part.response)?.scenes?.[0]?.shots?.length ?? 0)
      );
    } catch {
      return count;
    }
  }, 0);
  return { ...saved, shots };
}

/**
 * 给一次拆分镜接上已核对的分段，并在进行中随时保存。
 * 段长或创作要求不同时从头设计。原文、资产有变化时，由分镜服务从变化处重做。
 */
export async function resumableStoryboard(
  scope: Scope,
  request: StoryboardRequest
): Promise<StoryboardRequest> {
  const prior = request.resumeParts?.length
    ? undefined
    : await savedStoryboard(scope);
  const reuse =
    prior &&
    prior.clipSec === request.clipSec &&
    (prior.message === request.message || plainAsk(request.message))
      ? prior
      : undefined;
  const current: StoryboardRequest = {
    ...request,
    ...(reuse && {
      message: reuse.message,
      // 没有另选模型时沿用上次的模型，已核对的分段才能继续用。
      configId: request.configId ?? reuse.configId,
      modelId: request.modelId ?? reuse.modelId,
      resumeParts: reuse.parts,
    }),
    resumeIfCurrent: true,
  };
  const id = idOf(scope);
  const keep = async (parts: StoryboardPart[], label: string) => {
    const output = JSON.parse(
      JSON.stringify({
        message: current.message,
        clipSec: current.clipSec,
        configId: current.configId,
        modelId: current.modelId,
        parts,
      } satisfies Saved)
    ) as Prisma.InputJsonValue;
    const save = (db: Prisma.TransactionClient) =>
      db.generationTask.upsert({
        where: { id },
        create: {
          id,
          type: "SCRIPT_PARSE",
          status: "COMPLETED",
          input: { kind: KIND, ...scope },
          output,
          completedAt: new Date(),
        },
        update: { output },
      });
    const inbox = request.inbox;
    if (!inbox) return save(prisma);
    // 领取权、分段和首个带入位置在同一事务确认，避免旧执行者晚到覆盖。
    return prisma.$transaction(async (tx) => {
      await inbox.verify(tx, { notes: parts.at(-1)?.notes ?? [], label });
      return save(tx);
    });
  };
  return {
    ...current,
    checkpoint: async (parts, count, label) => {
      await keep(parts, label);
      await request.checkpoint?.(parts, count, label);
    },
  };
}

/** 中断时记下最后一次调用是否结果不明。 */
export async function interruptStoryboard(
  scope: Scope,
  trace: StoryboardRequest["trace"],
  inbox?: StoryboardRequest["inbox"]
) {
  if (trace?.events.at(-1)?.outcome !== "unknown") return;
  const mark = (db: Prisma.TransactionClient) =>
    db.$executeRaw`UPDATE "GenerationTask" SET output=output || '{"uncertain":true}'::jsonb WHERE id=${idOf(scope)}`;
  if (!inbox) {
    await mark(prisma);
    return;
  }
  await prisma.$transaction(async (tx) => {
    await inbox.verify(tx);
    await mark(tx);
  });
}

/** 分镜段长卡片的内容。有拆到一半的分镜时带上保留的镜数。 */
export const clipQuestionOf = (
  saved: Awaited<ReturnType<typeof savedStoryboard>>,
  scope: Pick<Scope, "episode" | "sourceId">,
  fallback: number | undefined,
  limit?: VideoClipLimit
) => ({
  episode: scope.episode,
  sourceId: scope.sourceId,
  suggested: clipWithin(limit, saved?.clipSec ?? fallback),
  ...(limit && { max: limit.maxSec }),
  ...(saved?.shots && { retained: saved.shots }),
  ...(saved?.shots && saved.uncertain && { confirmUsage: true }),
});

export const forgetStoryboard = (scope: Scope) =>
  prisma.generationTask.deleteMany({ where: { id: idOf(scope) } });
