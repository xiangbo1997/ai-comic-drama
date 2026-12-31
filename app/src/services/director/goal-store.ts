import type { CreationReceipt } from "@/lib/creation-conversation";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { checkTextSafety } from "@/lib/content-safety";
import { prisma } from "@/lib/prisma";
import { STAGE_STOPS, type StageStopCode } from "@/lib/stage-stop";
import { timedDocumentSchema } from "@/lib/timed-storyboard";
import { episodeList } from "../assets/episode-list";
import { readEpisodeSource } from "../assets/episode-source";
import { event, readRecord, type RecordState } from "./plan";
import { REPORT_KIND } from "./script-handoff";

export type DirectorGoal = NonNullable<RecordState["goal"]>;
export type Db = Parameters<typeof readRecord>[0];
/** 等待和续租不增加事件序号，否则会让作者手上的按钮提前失效。 */
export async function saveGoal(db: Db, id: string, cp: RecordState) {
  await db.$executeRaw`UPDATE "DirectorRun" SET checkpoint=${JSON.stringify(cp)}::jsonb,"updatedAt"=now() WHERE id=${id}`;
}

export type Claimed = {
  id: string;
  userId: string;
  creationId: string;
  goal: DirectorGoal;
};
/** 目标仍是同一个时才写。作者叫停或重新交代后，旧结果不能再推进。 */
export async function changeGoal(
  { id, userId, goal }: Claimed,
  change: (cp: RecordState, goal: DirectorGoal, db: Db) => Promise<void> | void
) {
  return prisma.$transaction(async (db) => {
    const cp = await readRecord(db, userId, id, true);
    if (cp.goal?.id !== goal.id) return false;
    await change(cp, cp.goal, db);
    return true;
  });
}

export async function boardOf(userId: string, revisionId: string) {
  const row = await prisma.timedStoryboardRevision.findFirst({
    where: { userId, scope: "standalone:script-" + revisionId },
    orderBy: { version: "desc" },
    select: { document: true },
  });
  return row && timedDocumentSchema.safeParse(row.document).data?.boards[0];
}

export const scriptsOf = (draft: WritingSnapshot) =>
  draft.units
    .flatMap((unit) => {
      const script = draft.artifacts.find(
        (a) => a.kind === "script" && a.unitKey === unit.key
      );
      return script?.revisionId
        ? [{ episode: unit.order, revisionId: script.revisionId }]
        : [];
    })
    .sort((a, b) => a.episode - b.episode);

export const listOf = async (
  userId: string,
  workspaceId: string,
  episode: number
) => episodeList(userId, await readEpisodeSource(userId, workspaceId, episode));

export async function report(
  db: Db,
  item: Claimed,
  receipt: Pick<
    CreationReceipt,
    | "text"
    | "suggestions"
    | "href"
    | "deliveryId"
    | "episodeBoard"
    | "episodeImages"
    | "openingProjectId"
  >
) {
  const { userId, creationId, goal } = item;
  await db.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      startedAt: new Date(),
      completedAt: new Date(),
      input: {
        kind: REPORT_KIND,
        userId,
        thread: goal.thread,
        requestId: "director-goal:" + goal.id,
        ...(goal.sessionId && { sessionId: goal.sessionId }),
      },
      output: { runId: creationId, receipt: { ...receipt } },
    },
  });
}

/** 停下只说一次原因。已经拆好的集留着，作者可以从这里接着做。 */
export async function haltGoal(
  item: Claimed,
  code: StageStopCode,
  text: string,
  first: NonNullable<CreationReceipt["suggestions"]> = []
) {
  await changeGoal(item, async (cp, goal, db) => {
    delete cp.goal;
    cp.notice = text;
    await event(
      db,
      item.id,
      cp,
      "goal_blocked",
      text,
      { goalId: goal.id, made: goal.made, stop: code },
      "PAUSED_BY_SYSTEM"
    );
    await report(db, item, {
      text,
      suggestions: [...first, STAGE_STOPS[code].next],
    });
  });
}

/** 先记下再动手，重启后不会再修第二次。已经修过或目标已取消时返回 false。 */
export async function claimFix(
  item: Claimed,
  key: string,
  change?: (cp: RecordState) => void
) {
  let claimed = false;
  await changeGoal(item, async (cp, goal, db) => {
    if (goal.fixed?.includes(key)) return;
    claimed = true;
    goal.fixed = [...(goal.fixed ?? []), key];
    change?.(cp);
    await saveGoal(db, item.id, cp);
  });
  return claimed;
}

/** 内部报错不展示给作者，只保留本来就写给作者看的中文说明。 */
export function failureText(
  cause: unknown,
  fallback = "文字模型没有返回可用的分镜。"
) {
  const text = cause instanceof Error ? cause.message.trim() : "";
  return /^\p{Script=Han}/u.test(text) &&
    text.length <= 400 &&
    !/Prisma|https?:\/\/|token|\{/iu.test(text) &&
    checkTextSafety(text).safe
    ? text.replace(/[。！？]?$/u, "。")
    : fallback;
}

export const boardHref = (e: { episode: number; revisionId: string }) =>
  `/storyboards?board=${encodeURIComponent("script-" + e.revisionId)}&episodeId=${e.episode}`;
