import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import type { WritingStopCode } from "@/lib/screenplay/stop-reason";
import { readCreationRun } from "../creation-agent";
import { saveGoal } from "./goal-store";
import {
  available,
  beginRun,
  directorId,
  readRecord,
  type RecordState,
} from "./plan";

const log = createLogger("director-writing");
/** 第 3 次停在同一处才找作者。一次委托里总共也有上限，防止几步之间来回。 */
const SAME_SPOT = 2;
const IN_TOTAL = 10;

/** 能自己处理的停止原因（文档 F0.4 第 1 条）。结果不明、要作者选或要改额度的都不在内。 */
const AUTO: WritingStopCode[] = [
  "issues_left",
  "evidence_missing",
  "readthrough",
  "output_truncated",
  "invalid_output",
  // 只有复审已通过的骨架候选能直接采用，由进度卡的主操作判断。
  "candidate",
];

const spotOf = (draft: WritingSnapshot) => {
  const job = draft.jobs[0];
  const code = job?.stop?.code;
  return code && AUTO.includes(code)
    ? `${job.artifactKind}:${job.unitKey}:${code}`
    : undefined;
};

/** 登记写作委托，写完或停下时回到这个对话汇报。作者重新委托时重新计数。 */
export async function watchWriting(
  userId: string,
  run: Parameters<typeof beginRun>[2],
  workspaceId: string,
  conversation: NonNullable<RecordState["conversation"]>,
  auto = false
) {
  if (!(await available())) return async () => {};
  let before: Pick<RecordState, "watch" | "conversation" | "auto"> = {};
  await prisma.$transaction(async (db) => {
    const id = await beginRun(db, userId, run);
    const cp = await readRecord(db, userId, id, true);
    before = {
      watch: cp.watch,
      conversation: cp.conversation,
      auto: cp.auto,
    };
    cp.watch = workspaceId;
    cp.conversation = conversation;
    if (!auto) delete cp.auto;
    await saveGoal(db, id, cp);
  });
  /** 任务没有提交成功时撤回，不把别的任务当成这次委托。 */
  return async () => {
    await prisma.$transaction(async (db) => {
      const id = directorId(userId, run.id);
      const cp = await readRecord(db, userId, id, true);
      Object.assign(cp, before);
      await saveGoal(db, id, cp);
    });
  };
}

/** 这一处已经自动处理到上限，目标和后台都不再自己修。 */
export async function triedEnough(
  userId: string,
  runId: string,
  draft: WritingSnapshot
) {
  const spot = spotOf(draft);
  const { auto } = await readRecord(prisma, userId, directorId(userId, runId));
  return (
    !!auto &&
    (auto.total >= IN_TOTAL || (!!spot && (auto.at[spot] ?? 0) >= SAME_SPOT))
  );
}

/**
 * 写作停下时替作者点一次主按钮。已经接着做时返回 started，汇报就不用发了。
 * 次数先落库再动手，中断后不会多做一次。
 */
export async function continueStoppedWriting(
  userId: string,
  creationId: string,
  draft: WritingSnapshot,
  {
    jobId,
    version,
    ...conversation
  }: { jobId?: string; version: number; thread: string; sessionId?: string }
): Promise<{ started: boolean; note?: string }> {
  const id = directorId(userId, creationId);
  const { auto } = await readRecord(prisma, userId, id);
  // 上一轮已经接手这次停顿，之后稿件又有进展，旧的停顿不用再说。
  if (
    jobId &&
    auto?.job === jobId &&
    (draft.activeJob || draft.version !== version)
  )
    return { started: true };
  const spot = spotOf(draft);
  const times = (spot && auto?.at[spot]) || 0;
  const note = !auto?.total
    ? undefined
    : times >= SAME_SPOT
      ? `我已经自动接着处理了 ${times} 次，仍停在同一处。`
      : `这次委托里我已经自动接着处理了 ${auto.total} 次。`;
  if (
    !spot ||
    !jobId ||
    auto?.job === jobId ||
    draft.activeJob ||
    draft.version !== version ||
    times >= SAME_SPOT ||
    (auto?.total ?? 0) >= IN_TOTAL
  )
    return { started: false, note };
  const run = await readCreationRun(userId, creationId);
  if (!run) return { started: false, note };
  const { writingContinuation } = await import("../creation-conversation");
  const next = await writingContinuation(userId, run, draft, conversation);
  if (!next) return { started: false, note };
  const claimed = await prisma.$transaction(async (db) => {
    const cp = await readRecord(db, userId, id, true);
    if (cp.auto?.job === jobId) return false;
    cp.auto = {
      total: (cp.auto?.total ?? 0) + 1,
      at: { ...cp.auto?.at, [spot]: (cp.auto?.at[spot] ?? 0) + 1 },
      job: jobId,
    };
    await saveGoal(db, id, cp);
    return true;
  });
  if (!claimed) return { started: false, note };
  try {
    return { started: await next(true), note };
  } catch (cause) {
    log.warn("写作没有自动接上，交给作者处理", {
      runId: run.id,
      error: cause instanceof Error ? cause.name : "unknown",
    });
    return { started: false, note };
  }
}
