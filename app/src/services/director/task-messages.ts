import type { GenerationTask, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { checkTextSafety } from "@/lib/content-safety";
import {
  creationAgentEnabled,
  CREATION_AGENT_DISABLED_MESSAGE,
} from "@/lib/creation-agent-toggle";
import type { TaskMessage } from "@/lib/creation-conversation";
import { DirectorTextError, textFailureReceipt } from "./text-call";
import type { StoryboardRequest } from "../creation-storyboard-director";

// 与普通制作回合严格分离，任务中消息没有写作、报价或制作参数。
export const TaskMessageZ = z
  .object({
    thread: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/u),
    sessionId: z.string().uuid().optional(),
    requestId: z.string().uuid(),
    message: z.string().trim().min(1).max(2000),
    during: z
      .object({
        turnId: z.string().uuid(),
        mode: z.enum(["ask", "supplement"]),
      })
      .strict(),
  })
  .strict()
  .refine((v) => v.during.mode === "ask" || v.message.length <= 600);

export const conversationKind = "creation_conversation_turn";
const kind = "creation_task_message";
type Input = z.infer<typeof TaskMessageZ> & {
  kind: typeof kind;
  parentId: string;
  userId: string;
  sequence: number;
  episode?: number;
  sourceId?: string;
};
type Result = Pick<TaskMessage, "state" | "text">;
type Db = Prisma.TransactionClient;
type Parent = Pick<GenerationTask, "id" | "input" | "output" | "status">;
const get = (r: Pick<GenerationTask, "input">) => r.input as unknown as Input;
const result = (r: Pick<GenerationTask, "output">) => r.output as Result | null;
const conflict = "同一请求编号已提交另一条消息。";
const expired = "原任务已结束或已变化。请核对当前对话，消息未转交其他任务。";
const uncertain: Result = {
  state: "unknown",
  text: "问答结果待核对。请先确认文字用量，未自动重发。",
};
export const taskMessageId = (
  userId: string,
  thread: string,
  requestId: string
) => "creation-message:" + stableHash({ userId, thread, requestId });

function target(row: Parent) {
  const out = row.output as {
    claim?: string;
    storyboardEpisode?: number;
    storyboardRetry?: { question: { episode: number; sourceId: string } };
  } | null;
  const q = out?.storyboardRetry?.question;
  return row.status === "PROCESSING" &&
    out?.claim &&
    q?.sourceId &&
    q.episode === out.storyboardEpisode
    ? q
    : undefined;
}

async function children(
  tx: Db,
  userId: string,
  thread: string,
  parents: string[]
) {
  if (!parents.length) return [];
  // 只对当前会话可见的父回合做一次批量读取，不能让附加消息挤掉原来的报价或分段选择。
  return tx.$queryRaw<
    GenerationTask[]
  >`SELECT id, input, output, status FROM "GenerationTask"
    WHERE type='SCRIPT_PARSE' AND input->>'kind'=${kind}
      AND input->>'userId'=${userId} AND input->>'thread'=${thread}
      AND input->>'parentId'=ANY(${parents}::text[])
    ORDER BY (input->>'sequence')::int`;
}

export async function receiveTaskMessage(userId: string, raw: unknown) {
  if (!creationAgentEnabled()) throw Error(CREATION_AGENT_DISABLED_MESSAGE);
  const parsed = TaskMessageZ.safeParse(raw);
  if (!parsed.success || !checkTextSafety(parsed.data.message).safe)
    throw Error("请核对任务中消息的内容和长度。");
  const data = parsed.data;
  const { thread, sessionId, requestId, during } = data;
  const id = taskMessageId(userId, thread, requestId);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"creation-chat:" + userId + ":" + thread},0))`;
    const old = await tx.generationTask.findUnique({
      where: { id },
      select: { input: true },
    });
    if (old) {
      const v = get(old);
      if (
        v.kind !== kind ||
        v.userId !== userId ||
        v.thread !== thread ||
        v.sessionId !== sessionId ||
        v.during.turnId !== during.turnId ||
        v.during.mode !== during.mode ||
        v.message !== data.message
      )
        throw Error(conflict);
      return { id };
    }
    // 父任务写终态和接收新消息共用行锁。重发在检查活动状态前返回原记录。
    const rows = await tx.$queryRaw<
      Parent[]
    >`SELECT id,input,output,status FROM "GenerationTask"
      WHERE type='SCRIPT_PARSE' AND input->>'kind'=${conversationKind}
      AND input->>'userId'=${userId} AND input->>'thread'=${thread}
      AND input->>'requestId' IN (${during.turnId},${requestId}) FOR UPDATE`;
    if (rows.some((r) => get(r).requestId === requestId)) throw Error(conflict);
    const parent = rows[0];
    if (
      !parent ||
      rows.length !== 1 ||
      get(parent).sessionId !== sessionId ||
      !["PROCESSING", "PENDING"].includes(parent.status)
    )
      throw Error(expired);
    const board = target(parent);
    const supplement = during.mode === "supplement";
    if (supplement && !board)
      throw Error("当前任务不再接收分镜补充。请查看进度，原稿未改动。");
    const prior = await children(tx, userId, thread, [parent.id]);
    if (prior.length >= 20)
      throw Error("本次任务已收到 20 条消息，请等任务结束再继续。");
    if (
      !supplement &&
      prior.some((r) => r.status === "PROCESSING" || r.status === "PENDING")
    )
      throw Error("导演正在答复，请稍后再问。仍可补充后续分镜。");
    if (
      supplement &&
      prior.reduce(
        (n, r) =>
          n + (get(r).during.mode === "supplement" ? get(r).message.length : 0),
        data.message.length
      ) > 2400
    )
      throw Error("本次分镜补充合计最多 2400 字，请缩短后再发。");
    const input: Input = {
      ...data,
      userId,
      kind,
      parentId: parent.id,
      sequence: prior.length + 1,
      ...(supplement &&
        board && { episode: board.episode, sourceId: board.sourceId }),
    };
    await tx.generationTask.create({
      data: {
        id,
        type: "SCRIPT_PARSE",
        input,
        status: supplement ? "COMPLETED" : "PENDING",
        ...(supplement && {
          completedAt: new Date(),
          output: {
            state: "received",
            text: "已收到，等下一段。已发出的分段保持原样。",
          },
        }),
      },
    });
    return { id };
  });
}

function project(row: GenerationTask, parent: Parent): TaskMessage {
  const input = get(row);
  const base = {
    id: input.requestId,
    mode: input.during.mode,
    message: input.message,
  };
  const saved = result(row);
  if (row.status === "PENDING")
    return { ...base, state: "queued", text: "已收到，等待导演答复…" };
  if (row.status === "PROCESSING")
    return { ...base, state: "answering", text: "导演正在核对当前进度和稿件…" };
  if (
    saved?.state === "received" &&
    ["COMPLETED", "FAILED"].includes(parent.status)
  ) {
    const retry = (
      parent.output as { storyboardRetry?: { uncertain?: boolean } } | null
    )?.storyboardRetry;
    return retry?.uncertain
      ? {
          ...base,
          state: "unknown",
          text: "分镜结果待核对，尚未确认带入。请先核对上次调用。",
        }
      : {
          ...base,
          state: "unused",
          text: "本次未带入已核对的分段。任务已结束，未转交其他任务。",
        };
  }
  return {
    ...base,
    state: saved?.state ?? "unknown",
    text: saved?.text ?? uncertain.text,
  };
}

export async function taskMessagesFor(
  userId: string,
  thread: string,
  sessionId: string | undefined,
  parents: Parent[]
) {
  const byId = new Map(
    parents
      .filter((r) => r.id && get(r).sessionId === sessionId)
      .map((r) => [r.id, r])
  );
  const grouped = new Map<string, TaskMessage[]>();
  for (const row of await children(prisma, userId, thread, [...byId.keys()])) {
    const v = get(row),
      parent = byId.get(v.parentId);
    if (
      !parent ||
      v.sessionId !== sessionId ||
      v.during.turnId !== get(parent).requestId
    )
      continue;
    const list = grouped.get(v.parentId) ?? [];
    list.push(project(row, parent));
    grouped.set(v.parentId, list);
  }
  return (row: Parent) => ({
    ...((row.status === "PENDING" || row.status === "PROCESSING") && {
      during: { storyboardEpisode: target(row)?.episode },
    }),
    ...(grouped.has(row.id) && { messages: grouped.get(row.id) }),
  });
}

export function storyboardInbox(
  owner: {
    userId: string;
    thread: string;
    sessionId?: string;
    requestId: string;
  },
  turn: { id: string; claim: string },
  source: { episode: number; sourceId: string }
): NonNullable<StoryboardRequest["inbox"]> {
  const { userId, thread } = owner;
  const verify: NonNullable<StoryboardRequest["inbox"]>["verify"] = async (
    tx,
    included
  ) => {
    const [held] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM "GenerationTask"
      WHERE id=${turn.id} AND status='PROCESSING' AND output->>'claim'=${turn.claim}
      AND input->>'kind'=${conversationKind} AND input->>'userId'=${userId}
      AND input->>'thread'=${thread} AND input->>'requestId'=${owner.requestId}
      FOR UPDATE`;
    if (!held) throw Error(expired);
    const [current] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT a.id FROM "WritingArtifact" a
      JOIN "WritingWorkspace" w ON w.id=a."workspaceId"
      WHERE a."currentRevisionId"=${source.sourceId} AND a.kind='script'
        AND NOT a.stale AND w."userId"=${userId} AND w."deletedAt" IS NULL FOR SHARE OF a`;
    if (!current) throw Error("分镜正文已变化，请刷新核对本集。");
    if (included?.notes.length)
      await tx.generationTask.updateMany({
        where: {
          id: { in: included.notes.map((n) => n.id) },
          type: "SCRIPT_PARSE",
          status: "COMPLETED",
          input: { path: ["parentId"], equals: turn.id },
          output: { path: ["state"], equals: "received" },
        },
        data: {
          output: {
            state: "included",
            text:
              "已带入" + included.label + "的分镜要求。请在分镜里核对效果。",
          },
        },
      });
  };
  return {
    verify,
    snapshot: () =>
      prisma.$transaction(async (tx) => {
        await verify(tx);
        return (await children(tx, userId, thread, [turn.id])).flatMap(
          (row) => {
            const v = get(row);
            return v.during.mode === "supplement" &&
              v.sessionId === owner.sessionId &&
              v.during.turnId === owner.requestId &&
              v.episode === source.episode &&
              v.sourceId === source.sourceId
              ? [{ id: row.id, message: v.message }]
              : [];
          }
        );
      }),
  };
}

type Question = {
  parent: GenerationTask;
  input: Input;
  history: TaskMessage[];
  id: string;
};
type Answer = (question: Question) => Promise<string>;

async function answerTaskMessage(id: string, answer: Answer) {
  const startedAt = new Date();
  const claimed = await prisma.generationTask.updateMany({
    where: {
      id,
      type: "SCRIPT_PARSE",
      status: "PENDING",
      input: { path: ["kind"], equals: kind },
    },
    data: { status: "PROCESSING", startedAt },
  });
  if (!claimed.count) return;
  const row = await prisma.generationTask.findUniqueOrThrow({ where: { id } });
  const input = get(row);
  const parent = await prisma.generationTask.findUnique({
    where: { id: input.parentId },
  });
  let output: Result;
  if (
    !parent ||
    (parent.input as { kind?: string }).kind !== conversationKind ||
    get(parent).userId !== input.userId ||
    get(parent).requestId !== input.during.turnId ||
    get(parent).thread !== input.thread ||
    get(parent).sessionId !== input.sessionId ||
    input.during.mode !== "ask" ||
    !creationAgentEnabled()
  ) {
    output = {
      state: "failed",
      text: "原会话已变化或导演已关闭，问题未发送给模型。",
    };
  } else {
    const history = (
      await children(prisma, input.userId, input.thread, [parent.id])
    )
      .filter(
        (r) =>
          get(r).sequence < input.sequence &&
          get(r).sessionId === input.sessionId
      )
      .slice(-6)
      .map((r) => project(r, parent));
    try {
      output = {
        state: "answered",
        text: await answer({ parent, input, history, id }),
      };
    } catch (error) {
      if (error instanceof DirectorTextError) {
        output = ["timeout", "provider"].includes(error.reason)
          ? uncertain
          : {
              state: "failed",
              text:
                textFailureReceipt(error).text.split("。原消息")[0] +
                "。原问题已保留，未自动重发。",
            };
      } else {
        output = {
          state: "failed",
          text: "暂时无法核对原任务资料。请刷新进度后再问。",
        };
      }
    }
  }
  await prisma.generationTask.updateMany({
    where: { id, status: "PROCESSING", startedAt },
    data: {
      status: output.state === "answered" ? "COMPLETED" : "FAILED",
      completedAt: new Date(),
      output,
    },
  });
}

// 只在未调用模型前允许重新领取。进程中断后保留问题并提示核对，避免多次计费。
const running = new Set<string>();
export async function sweepTaskMessages(answer: Answer, onError: () => void) {
  const where = {
    type: "SCRIPT_PARSE" as const,
    input: { path: ["kind"], equals: kind },
  };
  await prisma.generationTask.updateMany({
    where: {
      ...where,
      status: "PROCESSING",
      startedAt: { lt: new Date(Date.now() - 4 * 60_000) },
    },
    data: { status: "FAILED", completedAt: new Date(), output: uncertain },
  });
  if (!creationAgentEnabled()) {
    await prisma.generationTask.updateMany({
      where: { ...where, status: "PENDING" },
      data: {
        status: "FAILED",
        completedAt: new Date(),
        output: { state: "failed", text: CREATION_AGENT_DISABLED_MESSAGE },
      },
    });
    return;
  }
  const rows = await prisma.generationTask.findMany({
    where: { ...where, status: "PENDING" },
    orderBy: { createdAt: "asc" },
    take: 4,
    select: { id: true },
  });
  for (const { id } of rows) {
    if (running.has(id) || running.size >= 2) continue;
    running.add(id);
    void answerTaskMessage(id, answer)
      .catch(onError)
      .finally(() => running.delete(id));
  }
}
