import type { Prisma } from "@prisma/client";
import { reviewRequest } from "@/lib/clip-quote";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { REPORT_KIND } from "./script-handoff";
import { WATCH_KIND, type TakesWatch } from "./take-review";
import type { PageActionReceipt } from "./tools/page-actions";
import { reviewClips } from "./tools/video-review";

const log = createLogger("director-take-watch");
const MINUTE = 60_000;
/** 结果不明的先等等，别太早说没拍成。 */
const UNKNOWN_MS = 45 * MINUTE;
/** 自动检查一直没有结果时，不再等它。 */
const CHECK_MS = 15 * MINUTE;
/** 领走以后进程没了，别的进程接手。 */
const LEASE_MS = 10 * MINUTE;
const GIVE_UP_MS = 24 * 60 * MINUTE;
const MAX_TRIES = 3;

type Watch = {
  id: string;
  updatedAt: Date;
  createdAt: Date;
  status: string;
  input: Prisma.JsonValue;
  output: Prisma.JsonValue;
};
const list = (numbers: number[]) => numbers.join("、");

/** 这次开拍的每一条都有结果、也自动检查完了，才去看。 */
async function finished({ userId, operationId }: TakesWatch, since: Date) {
  const takes = await prisma.$queryRaw<
    { status: string; updatedAt: Date; checked: boolean }[]
  >`
    SELECT c.status,c."updatedAt",
      COALESCE((SELECT q.status IN ('completed','failed') FROM "VideoQualityReview" q
        WHERE q.kind='candidate' AND q."targetId"=c.id AND q."projectId"=g."projectId"
        ORDER BY q."createdAt" DESC,q.id DESC LIMIT 1),false) AS checked
    FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId"
    WHERE g."userId"=${userId} AND g."operationId"=${operationId}`;
  const now = Date.now();
  return takes.every(({ status, updatedAt, checked }) =>
    status === "COMPLETED"
      ? checked || now - updatedAt.getTime() > CHECK_MS
      : status === "UNKNOWN"
        ? now - since.getTime() > UNKNOWN_MS
        : !["QUEUED", "PROCESSING", "WAITING"].includes(status)
  );
}

/** 说一声和划掉这条等待在同一个事务里，重启也不会说两遍。 */
async function tell(watch: Watch, startedAt: Date, receipt: PageActionReceipt) {
  const { userId, thread, sessionId, runId, operationId } =
    watch.input as unknown as TakesWatch;
  const { undone: _, ...said } = receipt;
  await prisma.$transaction(async (db) => {
    const { count } = await db.generationTask.updateMany({
      where: { id: watch.id, status: "PROCESSING", startedAt },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    if (!count) return;
    await db.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        startedAt,
        completedAt: new Date(),
        input: {
          kind: REPORT_KIND,
          userId,
          thread,
          requestId: `takes:${operationId}`,
          ...(sessionId && { sessionId }),
        },
        output: {
          runId,
          receipt: JSON.parse(JSON.stringify(said)) as Prisma.InputJsonObject,
        },
      },
    });
  });
}

async function deliver(watch: Watch) {
  const input = watch.input as unknown as TakesWatch;
  const old = Date.now() - watch.createdAt.getTime() > GIVE_UP_MS;
  if (!old && !(await finished(input, watch.createdAt))) return false;
  const startedAt = new Date();
  const tries =
    Number((watch.output as { tries?: number } | null)?.tries ?? 0) + 1;
  const { count } = await prisma.generationTask.updateMany({
    where: {
      id: watch.id,
      status: watch.status as "PENDING",
      updatedAt: watch.updatedAt,
    },
    data: { status: "PROCESSING", startedAt, output: { tries } },
  });
  if (!count) return false;
  // 隔了一天还没完的，作者多半已经自己看过，不再打扰。
  if (old) {
    await prisma.generationTask.updateMany({
      where: { id: watch.id, startedAt },
      data: {
        status: "FAILED",
        completedAt: new Date(),
        error: "等待超过一天",
      },
    });
    return false;
  }
  const { userId, workspaceId, episode, clips, operationId } = input;
  try {
    await tell(
      watch,
      startedAt,
      await reviewClips(
        { userId, workspaceId, message: "" },
        { episode, clips },
        operationId
      )
    );
  } catch (error) {
    log.warn("拍完以后没能看片", error instanceof Error ? error.name : "");
    if (tries < MAX_TRIES)
      await prisma.generationTask.updateMany({
        where: { id: watch.id, status: "PROCESSING", startedAt },
        data: { status: "PENDING" },
      });
    else
      await tell(watch, startedAt, {
        text: `第 ${episode} 集第 ${list(clips)} 段拍完了。这次我没看成片子，请到视频页看看。`,
        suggestions: [
          {
            label: "让导演再看一次",
            message: reviewRequest(episode, clips),
          },
        ],
      });
  }
  return true;
}

let running = false;
/** 在对话里开拍的片段拍完以后，导演看一遍，回到那段对话里说。每次只看一份。 */
export async function deliverTakes() {
  if (running) return;
  running = true;
  try {
    const watches = await prisma.$queryRaw<Watch[]>`
      SELECT id,status::text,input,output,"createdAt","updatedAt" FROM "GenerationTask"
      WHERE type='SCRIPT_PARSE' AND input->>'kind'=${WATCH_KIND}
        AND (status='PENDING' OR (status='PROCESSING' AND "updatedAt"<${new Date(Date.now() - LEASE_MS)}))
      ORDER BY "createdAt" LIMIT 50`;
    for (const watch of watches) if (await deliver(watch)) return;
  } finally {
    running = false;
  }
}
