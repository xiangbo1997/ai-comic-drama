import { randomUUID } from "node:crypto";
import type { CreationRun } from "@/lib/creation-agent";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { creationAgentEnabled } from "@/lib/creation-agent-toggle";
import { matchesQuote, readApproval, stopSpending } from "@/lib/goal-approval";
import { imageMethod } from "@/lib/assets/episode-list";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { listAutoFix, STAGE_STOPS, storyboardStop } from "@/lib/stage-stop";
import { queueEpisodeEvent } from "../assets/episode-events";
import { episodeList } from "../assets/episode-list";
import { readEpisodeSource } from "../assets/episode-source";
import { readCreationRun } from "../creation-agent";
import type {
  StoryboardPart,
  StoryboardTrace,
} from "../creation-storyboard-director";
import {
  readWritingWorkspace,
  writingFullyReviewed,
} from "../screenplay/store";
import {
  available,
  beginRun,
  directorId,
  event,
  readRecord,
  runtimeEnabled,
  type RecordState,
} from "./plan";
import {
  boardHref,
  boardOf,
  changeGoal,
  claimFix,
  failureText,
  haltGoal,
  listOf,
  report,
  saveGoal,
  scriptsOf,
  type Claimed,
  type DirectorGoal,
} from "./goal-store";
import {
  filmGoalsEnabled,
  produceEpisodes,
  type EpisodeSource,
} from "./goal-production";
import { productionSnapshot } from "./state";

const log = createLogger("director-goal");
const LEASE_MS = 3 * 60_000;
const RENEW_MS = 45_000;
const WAIT_MS = 15_000;
// 等剧本可能要很久。写完时会立即叫醒，这里只兜底。
const SCRIPT_WAIT_MS = 2 * 60_000;
const LIST_WAIT_MS = 10 * 60_000;

export const goalsEnabled = () =>
  runtimeEnabled() && process.env.DIRECTOR_GOALS !== "0";

/** 目标只由作者原话产生。模型说要继续，但作者没提分镜时不算。 */
export const asksForStoryboard = (message: string) =>
  /分镜|拆镜/u.test(message);
export const asksForFilm = (message: string) =>
  /成片|出片|拍摄|拍出|拍成|拍完|视频|短片/u.test(message);

/** 点名“第 3 集”“这一集”时只做那一集。说到“每集”“1 到 5 集”时做全部。 */
export const onlyEpisode = (message: string, episode?: number) =>
  episode &&
  /第\s*[\d零一二三四五六七八九十百]+\s*集|[这本]一?集/u.test(message) &&
  !/到|至|[-~～—]|全部|所有|每一?集|各集/u.test(message)
    ? episode
    : undefined;

export type GoalFacts = {
  scriptReady: boolean;
  busy: boolean;
  episodes: {
    episode: number;
    revisionId: string;
    board: boolean;
    list?: "pending" | "processing" | "ready" | "failed";
  }[];
};
export type GoalStep =
  | { kind: "wait" }
  | { kind: "storyboard"; episode: number; revisionId: string }
  | { kind: "lists" }
  | { kind: "finish" }
  | { kind: "unknown"; episode: number };

/** 只按已保存的产物决定下一步，不依赖模型说自己做到了哪里。 */
export function nextGoalStep(
  goal: Pick<DirectorGoal, "step" | "listsSince"> &
    Partial<Pick<DirectorGoal, "through">>,
  facts: GoalFacts,
  now = Date.now()
): GoalStep {
  const { step } = goal;
  if (step) {
    if (step.until > now) return { kind: "wait" };
    // 租约过期又没有产物，无法知道那次调用是否计费，不自动再调一次。正文已换版时按新稿重新判断。
    if (
      facts.episodes.some((e) => e.revisionId === step.revisionId && !e.board)
    )
      return { kind: "unknown", episode: step.episode };
  }
  if (!facts.scriptReady || !facts.episodes.length) return { kind: "wait" };
  const missing = facts.episodes.find((e) => !e.board);
  const listed =
    !!goal.listsSince &&
    (facts.episodes.every((e) => e.list === "ready" || e.list === "failed") ||
      now - goal.listsSince > LIST_WAIT_MS);
  // 出图和拍摄会一直占着在途名单，由各自的步骤核对，不能拿来当作“别人在忙”。
  if (goal.through === "film" && !missing && listed) return { kind: "finish" };
  if (facts.busy) return { kind: "wait" };
  if (missing)
    return {
      kind: "storyboard",
      episode: missing.episode,
      revisionId: missing.revisionId,
    };
  if (!goal.listsSince) return { kind: "lists" };
  return { kind: listed ? "finish" : "wait" };
}

/** 只适用于创作 Agent 自己的正式剧本，连载和旧流程仍由原入口推进。 */
const workspaceOf = (run: CreationRun) =>
  run.workflow === "screenplay" ? run.writingWorkspaceId : undefined;

export async function startGoal(
  userId: string,
  run: CreationRun,
  conversation: { thread: string; sessionId?: string },
  target: { through?: DirectorGoal["through"]; only?: number } = {}
) {
  const workspaceId = workspaceOf(run);
  if (!workspaceId || !goalsEnabled() || !(await available())) return false;
  const through =
    target.through === "film" && filmGoalsEnabled() ? "film" : "storyboard";
  await prisma.$transaction(async (db) => {
    const id = await beginRun(db, userId, run);
    const cp = await readRecord(db, userId, id, true);
    // 同一作品只有一个目标。重复交代沿用原目标，不打断正在拆的那一集。
    cp.goal = {
      id: randomUUID(),
      through,
      made: [],
      ...cp.goal,
      // 已经在往成片做时，再提一次分镜不会把目标缩回去。
      ...((through === "film" || !cp.goal) && {
        through,
        only: target.only,
      }),
      thread: conversation.thread,
      sessionId: conversation.sessionId,
      nextAt: 0,
      // 作者重新交代后，每处可以再自动修一次。
      fixed: [],
      // 等着处理的事重新说一遍。
      told: [],
    };
    cp.assetWorkspace = workspaceId;
    await saveGoal(db, id, cp);
  });
  return through;
}

async function claimGoal() {
  const now = Date.now();
  return prisma.$transaction(async (db): Promise<Claimed | undefined> => {
    const [row] = await db.$queryRaw<
      {
        id: string;
        userId: string;
        creationId: string;
        checkpoint: RecordState;
      }[]
    >`SELECT r.id,r."userId",r.context->>'creationId' AS "creationId",r.checkpoint FROM "DirectorRun" r
      JOIN "User" u ON u.id=r."userId" AND u.status='ACTIVE'
      WHERE r.context->>'kind'='creation-v2' AND r.checkpoint ? 'goal'
        AND COALESCE((r.checkpoint->'goal'->>'nextAt')::bigint,0)<=${now}
      ORDER BY (r.checkpoint->'goal'->>'nextAt')::bigint LIMIT 1 FOR UPDATE OF r SKIP LOCKED`;
    const goal = row?.checkpoint.goal;
    if (!row || !goal) return;
    goal.nextAt = now + WAIT_MS;
    await saveGoal(db, row.id, row.checkpoint);
    return {
      id: row.id,
      userId: row.userId,
      creationId: row.creationId,
      goal,
    };
  });
}

const chosenScripts = (
  { only }: Pick<DirectorGoal, "only">,
  draft: WritingSnapshot
) => scriptsOf(draft).filter((s) => !only || s.episode === only);

async function readFacts(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot
): Promise<GoalFacts> {
  const { userId, goal } = item;
  const scriptReady = writingFullyReviewed(draft) && !draft.activeJob;
  if (!scriptReady && !goal.step)
    return { scriptReady, busy: false, episodes: [] };
  const episodes = await Promise.all(
    chosenScripts(goal, draft).map(async (e) => ({
      ...e,
      board: !!(await boardOf(userId, e.revisionId)),
      list: goal.listsSince
        ? await listOf(userId, draft.id, e.episode)
            .then((list) => list.status)
            .catch(() => "failed" as const)
        : undefined,
    }))
  );
  const { state } = await productionSnapshot(userId, run, draft);
  return {
    scriptReady,
    busy: state.inFlight.some((job) => job.id !== goalTask(goal)),
    episodes,
  };
}
/** 作品现状里显示的在途编号，推进时要排除自己。 */
export const goalTask = (goal: Pick<DirectorGoal, "id">) => "goal:" + goal.id;

async function makeStoryboard(
  item: Claimed,
  run: CreationRun,
  { episode, revisionId }: { episode: number; revisionId: string }
) {
  const token = randomUUID();
  const lease = () => Date.now() + LEASE_MS;
  let started = false;
  await changeGoal(item, async (cp, goal, db) => {
    // 两个进程可能同时判断到这一步，只让先登记的一个动手。
    if (goal.step && goal.step.until > Date.now()) return;
    started = true;
    goal.step = { episode, revisionId, token, until: lease() };
    await saveGoal(db, item.id, cp);
  });
  if (!started) return;
  const timer = setInterval(() => {
    void changeGoal(item, async (cp, goal, db) => {
      if (goal.step?.token !== token) return;
      goal.step.until = lease();
      goal.nextAt = Date.now() + WAIT_MS;
      await saveGoal(db, item.id, cp);
    }).catch(() => log.warn("目标续租失败，等待下次续租"));
  }, RENEW_MS);
  timer.unref();
  let trace: StoryboardTrace = { calls: 0, limit: 0, events: [] };
  let parts: StoryboardPart[] = [];
  let fixing = false;
  const stopCode = (cause: unknown) =>
    storyboardStop(
      trace.events.at(-1),
      cause instanceof Error ? cause.message : ""
    );
  /** 拆分镜期间作者换了正文，旧稿的分镜已经没有用处。 */
  const replaced = async () => {
    const draft = await readWritingWorkspace(
      item.userId,
      run.writingWorkspaceId!
    );
    return !scriptsOf(draft).some((s) => s.revisionId === revisionId);
  };
  try {
    const { performCreationCommand } =
      await import("../creation-conversation-production");
    // 作者已经交代做到分镜。段长用作品设置，正文版本和已有分镜仍由分镜服务在锁内核对。
    const request = (previousIssue?: string) => {
      trace = { calls: 0, limit: 0, events: [] };
      const keep = (saved: StoryboardPart[]) => {
        parts = saved;
      };
      return performCreationCommand(
        item.userId,
        run,
        { command: "storyboard", episode },
        `director-goal:${item.goal.id}:${episode}`,
        {
          message: "按当前正文完整拆分本集分镜。",
          sourceId: revisionId,
          clipSec: run.clipSec,
          configId: run.configId,
          modelId: run.modelId,
          trace,
          onInterrupted: keep,
          checkpoint: async (saved) => keep(saved),
          ...(fixing && { resumeParts: parts, reduceFirst: true }),
          ...(previousIssue && { previousIssue }),
        }
      );
    };
    try {
      await request();
    } catch (cause) {
      const code = stopCode(cause);
      if (
        !STAGE_STOPS[code].autoFix ||
        (await replaced()) ||
        !(await claimFix(item, "storyboard:" + episode))
      )
        throw cause;
      // 已核对的分段直接沿用，只补后面的部分。
      fixing = true;
      await request(
        code === "storyboard_invalid"
          ? trace.events.at(-1)?.reason?.slice(0, 240)
          : undefined
      );
    }
    if (!(await boardOf(item.userId, revisionId)))
      throw Error("分镜没有保存成功，正文未改动。");
    await changeGoal(item, async (cp, goal, db) => {
      delete goal.step;
      goal.made = [...new Set([...goal.made, episode])];
      goal.nextAt = 0;
      await event(
        db,
        item.id,
        cp,
        "goal_storyboard",
        `第 ${episode} 集分镜已拆好。`,
        { goalId: goal.id, episode, revisionId },
        "RESULT_RECEIVED"
      );
    });
  } catch (cause) {
    log.error("自动拆分镜失败", {
      runId: run.id,
      episode,
      error: cause instanceof Error ? cause.name : "unknown",
    });
    if (await replaced().catch(() => false)) {
      await changeGoal(item, async (cp, goal, db) => {
        delete goal.step;
        goal.nextAt = 0;
        await saveGoal(db, item.id, cp);
      });
      return;
    }
    await haltGoal(
      item,
      stopCode(cause),
      `第 ${episode} 集分镜没有拆成。${failureText(cause)}剧本和其他集的分镜都已保留，${fixing ? "已经自动修过一次。" : "没有自动重试。"}`
    );
  } finally {
    clearInterval(timer);
  }
}

async function requestLists(item: Claimed, workspaceId: string) {
  const { userId } = item;
  const draft = await readWritingWorkspace(userId, workspaceId);
  const sources = await Promise.all(
    chosenScripts(item.goal, draft).map(async ({ episode }) => {
      const source = await readEpisodeSource(userId, workspaceId, episode);
      return { source, list: await episodeList(userId, source) };
    })
  );
  await changeGoal(item, async (cp, goal, db) => {
    // 委托前就有的分镜当时没有整理清单，这里补一次。编号由版本算出，重复提交只算一次。
    for (const { source, list } of sources)
      if (list.status === "pending")
        await queueEpisodeEvent(db, {
          userId,
          workspaceId,
          episode: source.source.episode,
          revisionId: source.source.revisionId,
          ...(source.source.boardId && { boardId: source.source.boardId }),
          manual: true,
        });
    goal.listsSince = Date.now();
    goal.nextAt = Date.now() + WAIT_MS;
    await saveGoal(db, item.id, cp);
  });
}

/** 清单返回的内容不能用时，每集重新整理一次。 */
async function retryLists(item: Claimed, draft: WritingSnapshot) {
  const { userId } = item;
  let retried = false;
  for (const { episode } of chosenScripts(item.goal, draft)) {
    const source = await readEpisodeSource(userId, draft.id, episode).catch(
      () => undefined
    );
    const list = source && (await episodeList(userId, source));
    if (!source || list?.status !== "failed" || !listAutoFix(list.error))
      continue;
    if (!(await claimFix(item, "list:" + episode))) continue;
    retried = true;
    await changeGoal(item, async (cp, goal, db) => {
      await queueEpisodeEvent(db, {
        userId,
        workspaceId: draft.id,
        episode,
        revisionId: source.source.revisionId,
        ...(source.source.boardId && { boardId: source.source.boardId }),
        manual: true,
        retry: true,
      });
      goal.listsSince = Date.now();
      goal.nextAt = Date.now() + WAIT_MS;
      await saveGoal(db, item.id, cp);
    });
  }
  return retried;
}

/** 剧本停在能自动修的意见上时，替作者点一次主按钮。 */
async function repairWriting(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot
) {
  const { pausedWritingRepair } = await import("../creation-conversation");
  const repair = await pausedWritingRepair(item.userId, run, draft);
  if (!repair || item.goal.fixed?.includes(repair.key)) return false;
  // 和任务结果竞争时宁可多等一轮，所以先登记跟进，再提交任务。
  const claimed = await claimFix(item, repair.key, (cp) => {
    cp.watch = draft.id;
    cp.conversation = {
      thread: item.goal.thread,
      sessionId: item.goal.sessionId,
    };
  });
  if (!claimed) return false;
  try {
    await repair.start();
  } catch (cause) {
    log.warn("自动修剧本没有提交，留给作者处理", {
      runId: run.id,
      error: cause instanceof Error ? cause.name : "unknown",
    });
    await changeGoal(item, async (cp, _goal, db) => {
      delete cp.watch;
      delete cp.conversation;
      await saveGoal(db, item.id, cp);
    });
    return false;
  }
  await changeGoal(item, async (cp, goal, db) => {
    const text = `${repair.text}\n原稿已保留，我先${repair.label}，这一处只自动处理一次。`;
    await event(db, item.id, cp, "goal_repair", text, {
      goalId: goal.id,
      fixed: repair.key,
    });
    await report(db, item, { text });
  });
  return true;
}

async function finishGoal(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot
) {
  const { userId } = item;
  const lines: string[] = [];
  const images = new Map<string, boolean>();
  const unlisted: number[] = [];
  const scripts = chosenScripts(item.goal, draft);
  for (const { episode, revisionId } of scripts) {
    const board = await boardOf(userId, revisionId);
    if (!board) return;
    const segments = board.scenes.flatMap((scene) => scene.segments);
    const shots = segments.reduce((sum, s) => sum + s.shots.length, 0);
    lines.push(
      `第 ${episode} 集${item.goal.made.includes(episode) ? "" : "沿用已有分镜"}，${board.scenes.length} 个场次、${segments.length} 个片段、${shots} 镜，约 ${Math.round(board.durationMs / 1000)} 秒，每段上限 ${board.options.clipSec} 秒。`
    );
    const list = await listOf(userId, draft.id, episode).catch(() => undefined);
    if (list?.status !== "ready") {
      unlisted.push(episode);
      continue;
    }
    for (const asset of list.items)
      if (asset.selected && imageMethod(asset.method))
        images.set(asset.id, !!images.get(asset.id) || !!asset.mediaId);
  }
  const missing = [...images.values()].filter((ready) => !ready).length;
  const text = [
    `《${run.brief.title}》已经从剧本做到分镜，共 ${scripts.length} 集。`,
    ...lines,
    images.size
      ? `资产清单里有 ${images.size} 项要用设定图，${missing ? `其中 ${missing} 项还没有主图` : "都已有主图"}。`
      : "",
    unlisted.length
      ? `第 ${unlisted.join("、")} 集的资产清单还没整理好，分镜不受影响，可以在分镜页的资产清单里更新。`
      : "",
    "这次只用了文字模型，没有出图或拍摄。",
    missing ? "建议下一步先为缺图的资产核价，核价不扣积分。" : "",
  ]
    .filter(Boolean)
    .join("\n");
  const first = scripts[0];
  await changeGoal(item, async (cp, goal, db) => {
    delete cp.goal;
    cp.notice = "已从剧本做到分镜。";
    await event(
      db,
      item.id,
      cp,
      "goal_done",
      cp.notice,
      { goalId: goal.id, made: goal.made },
      "RESULT_RECEIVED"
    );
    await report(db, item, {
      text,
      suggestions: [
        {
          label: "打开分镜",
          href: boardHref(first),
        },
        ...(unlisted.length
          ? [
              {
                label: `打开第 ${unlisted[0]} 集资产清单`,
                href: boardHref(
                  scripts.find((s) => s.episode === unlisted[0])!
                ),
              },
            ]
          : []),
        ...(missing
          ? [
              {
                label: "为缺图的资产核价",
                message: "按资产清单为缺图的资产核价，先不要出图",
              },
            ]
          : []),
      ],
    });
  });
}

async function makeFilm(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot
) {
  const sources: EpisodeSource[] = [];
  for (const script of chosenScripts(item.goal, draft)) {
    const board = await boardOf(item.userId, script.revisionId);
    const list = await listOf(item.userId, draft.id, script.episode).catch(
      () => undefined
    );
    const boardId = list?.source.boardId;
    if (!board || !boardId || list.status !== "ready")
      return haltGoal(
        item,
        "list_failed",
        `第 ${script.episode} 集的资产清单还没整理好，没有出图。剧本和分镜都已保留。${list?.error ?? ""}`,
        [{ label: "打开资产清单", href: boardHref(script) }]
      );
    sources.push({ ...script, board, boardId });
  }
  if (!(await produceEpisodes(item, run, draft, sources))) return;
  const text = `《${run.brief.title}》${
    sources.length > 1
      ? `共 ${sources.length} 集都已做成成片`
      : `第 ${sources[0].episode} 集已做成成片`
  }。可以在每集的制作进度里观看和下载，发布前请再核对一遍片头编号和字幕。`;
  await changeGoal(item, async (cp, goal, db) => {
    delete cp.goal;
    cp.notice = "已做到成片。";
    await event(
      db,
      item.id,
      cp,
      "goal_done",
      cp.notice,
      { goalId: goal.id, through: "film" },
      "RESULT_RECEIVED"
    );
    await report(db, item, {
      text,
      suggestions: [{ label: "查看成片", href: "/video-edit" }],
    });
  });
}

/**
 * 作者批准花费或叫停。只认服务端发出的原话，不经过模型。
 * 不是这类消息时返回 undefined，照常理解。
 */
export async function answerGoalQuote(
  userId: string,
  runId: string,
  message: string
) {
  if (!goalsEnabled() || !(await available())) return;
  if (message.trim() === stopSpending)
    return (await cancelGoal(userId, runId))
      ? "已停下，后面不会再提交新的出图或拍摄。已经提交的任务会继续对账，已有内容都保留。"
      : "现在没有自动进行的安排，也没有提交新的费用。";
  const approval = readApproval(message);
  if (!approval) return;
  return prisma.$transaction(async (db) => {
    const id = directorId(userId, runId);
    const cp = await readRecord(db, userId, id, true);
    const { goal } = cp;
    if (!goal || !goal.quote || !matchesQuote(goal.quote, approval))
      return "这份报价已经失效或金额不一致，没有批准，也没有提交。请按最新报价确认，或说“继续做到成片”重新核价。";
    const { scope, episode, stage } = goal.quote;
    goal.budget = { ...goal.budget, [scope]: approval.limit };
    delete goal.quote;
    goal.nextAt = 0;
    const text =
      stage === "refs"
        ? `已确认第 ${episode} 集参考图，接着关联到镜头并核价。`
        : `已批准第 ${episode} 集，总上限 ${approval.limit} 积分。我现在接着做，超出上限会先停下来问你。`;
    cp.notice = text;
    await event(
      db,
      id,
      cp,
      "goal_approved",
      text,
      { goalId: goal.id, scope, limit: approval.limit },
      "USER_RESPONSE"
    );
    return text;
  });
}

/** 每次只推进一步。是否已做只看产物，重启后从现状接着判断。 */
export async function advanceGoal() {
  if (!creationAgentEnabled() || !goalsEnabled() || !(await available()))
    return;
  const item = await claimGoal();
  if (!item) return;
  const run = await readCreationRun(item.userId, item.creationId);
  const workspaceId = run && workspaceOf(run);
  const draft =
    workspaceId &&
    (await prisma.writingWorkspace.findFirst({
      where: { id: workspaceId, userId: item.userId, deletedAt: null },
      select: { id: true },
    }))
      ? await readWritingWorkspace(item.userId, workspaceId)
      : undefined;
  if (!run || !workspaceId || !draft) {
    // 作品已删除，没有对象可以汇报。
    await changeGoal(item, async (cp, _goal, db) => {
      delete cp.goal;
      await saveGoal(db, item.id, cp);
    });
    return;
  }
  const facts = await readFacts(item, run, draft);
  const step = nextGoalStep(item.goal, facts);
  if (step.kind === "wait") {
    if (!facts.scriptReady && !item.goal.step) {
      await repairWriting(item, run, draft);
      await changeGoal(item, async (cp, goal, db) => {
        goal.nextAt = Date.now() + SCRIPT_WAIT_MS;
        await saveGoal(db, item.id, cp);
      });
    }
    return;
  }
  if (step.kind === "storyboard") return makeStoryboard(item, run, step);
  if (step.kind === "lists") return requestLists(item, workspaceId);
  if (step.kind === "finish") {
    if (await retryLists(item, draft)) return;
    return item.goal.through === "film"
      ? makeFilm(item, run, draft)
      : finishGoal(item, run, draft);
  }
  if (step.kind === "unknown")
    return haltGoal(
      item,
      "storyboard_unknown",
      `第 ${step.episode} 集拆分镜时服务中断，结果没有保存，文字模型可能已经计费。没有自动重试，剧本和其他集的分镜都已保留。`
    );
}

/** 作者叫停。已发出的那次文字调用可能仍会保存，但不会再开始下一集。 */
export async function cancelGoal(userId: string, runId: string) {
  if (!goalsEnabled() || !(await available())) return false;
  return prisma.$transaction(async (db) => {
    const id = directorId(userId, runId);
    const cp = await readRecord(db, userId, id, true);
    if (!cp.goal) return false;
    delete cp.goal;
    await saveGoal(db, id, cp);
    return true;
  });
}

export const goalPromise = (
  scriptReady: boolean,
  through: DirectorGoal["through"] = "storyboard",
  wanted: DirectorGoal["through"] = through
) =>
  (scriptReady ? "接下来" : "剧本通过终审后，") +
  (through === "film"
    ? "我会拆好分镜、整理资产清单，再给你一份出图和拍摄的报价。你批准前不花积分。批准后我按上限出图、试拍、拍完整集并合成，需要你看样片和成片时会停下来等你。随时可以说停。"
    : "我会拆好每一集分镜并更新资产清单，做完一起交给你。这一段只用文字模型，不出图、不拍摄。随时可以说停。" +
      (wanted === "film" ? "自动拍摄跟进还没有开启，所以先做到分镜。" : ""));
