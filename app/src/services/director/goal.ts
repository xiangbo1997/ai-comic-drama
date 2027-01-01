import { withModelCallContext } from "@/services/ai/model-call";
import { scriptsAccepted } from "@/lib/screenplay/writing-options";
import { randomUUID } from "node:crypto";
import type { CreationRun } from "@/lib/creation-agent";
import type { CreationReceipt } from "@/lib/creation-conversation";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { stepMessage } from "@/lib/episode-steps";
import { creationAgentEnabled } from "@/lib/creation-agent-toggle";
import {
  acceptExisting,
  approvalMessage,
  matchesQuote,
  readApproval,
  readPlainAnswer,
  resumeMaking,
  switchAccount,
  stopSpending,
} from "@/lib/goal-approval";
import { imageMethod } from "@/lib/assets/episode-list";
import type { EpisodeRange } from "@/lib/episode-steps";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { listAutoFix, STAGE_STOPS, storyboardStop } from "@/lib/stage-stop";
import { adjustBoardLength, lengthOptions } from "../storyboard/board-length";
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
  type RecordState,
} from "./plan";
import {
  boardHref,
  boardOf,
  changeGoal,
  claimFix,
  failureText,
  haltGoal,
  leaseStep,
  listOf,
  report,
  saveGoal,
  scriptsOf,
  type Claimed,
  type DirectorGoal,
  goalName,
  inGoal,
  type GoalScope,
} from "./goal-store";
import {
  askConsent,
  pictures,
  resumeDelivery,
  produceEpisodes,
  type EpisodeSource,
} from "./goal-production";
import { currentEpisode, episodeProgress, scriptUsable } from "./episode-next";
import { triedEnough } from "./writing-continue";
import { imagesMade } from "./asset-images";
import { episodeVideos } from "./episode-film";
import { productionSnapshot } from "./state";
import { revokeDeliveryConsent } from "../director-run-store";
import { REPORT_KIND } from "./script-handoff";

const log = createLogger("director-goal");
const WAIT_MS = 15_000;
// 等剧本可能要很久。写完时会立即叫醒，这里只兜底。
const SCRIPT_WAIT_MS = 2 * 60_000;
const LIST_WAIT_MS = 10 * 60_000;

export const goalsEnabled = () => process.env.DIRECTOR_GOALS !== "0";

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
  if (
    (goal.through === "film" || goal.through === "images") &&
    !missing &&
    listed
  )
    return { kind: "finish" };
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

const REACH = { storyboard: 0, images: 1, film: 2 };
/** 没点名第几集时，接着原来的安排，或做第一集还没做到这个终点的（文档 F0.4 第 7 条）。 */
async function nextEpisode(
  userId: string,
  workspaceId: string,
  through: DirectorGoal["through"],
  goal?: DirectorGoal
) {
  if (goal) return goal.only;
  return currentEpisode(
    await episodeProgress(
      userId,
      await readWritingWorkspace(userId, workspaceId)
    ),
    through
  );
}

export async function startGoal(
  userId: string,
  run: CreationRun,
  conversation: { thread: string; sessionId?: string },
  target: {
    through?: DirectorGoal["through"];
    /** 不写时做全部，next 表示只做当前一集。 */
    only?: number | "next";
    /** 只连着做其中几集。 */
    range?: EpisodeRange;
  } = {}
) {
  const workspaceId = workspaceOf(run);
  if (!workspaceId || !goalsEnabled() || !(await available())) return false;
  const wanted = target.through ?? "storyboard";
  const total = run.brief.episodeCount;
  if (target.range && target.range.from > total) return false;
  const to = Math.min(target.range?.to ?? 0, total);
  // 超出总集数的部分不算，覆盖全部时就是做全部。
  const range =
    target.range &&
    target.range.from < to &&
    !(target.range.from === 1 && to === total)
      ? { from: target.range.from, to }
      : undefined;
  const chosen =
    total > 1
      ? target.range
        ? target.range.from === to
          ? to
          : undefined
        : target.only === "next"
          ? await nextEpisode(
              userId,
              workspaceId,
              wanted,
              (await readRecord(prisma, userId, directorId(userId, run.id)))
                .goal
            )
          : target.only
      : undefined;
  let saved: Pick<DirectorGoal, "through" | "only" | "range"> | undefined;
  await prisma.$transaction(async (db) => {
    const id = await beginRun(db, userId, run);
    const cp = await readRecord(db, userId, id, true);
    // 同一作品只有一个目标。重复交代沿用原目标，不打断正在拆的那一集。
    const before = cp.goal;
    // 点名换了一集，就按新的一集来，上一集的同意不带过来。
    const moved =
      !!before &&
      (before.only !== chosen ||
        before.range?.from !== range?.from ||
        before.range?.to !== range?.to) &&
      (chosen !== undefined ||
        !!range ||
        REACH[wanted] > REACH[before.through]);
    // 已经在往成片做时，再提一次分镜不会把目标缩回去。
    const through =
      before && !moved && REACH[before.through] > REACH[wanted]
        ? before.through
        : wanted;
    cp.goal = {
      id: randomUUID(),
      made: [],
      ...before,
      ...(moved && {
        made: [],
        budget: undefined,
        used: undefined,
        quote: undefined,
        listsSince: undefined,
        notes: undefined,
      }),
      through,
      only: !before || moved ? chosen : before.only,
      range: !before || moved ? range : before.range,
      waiting: undefined,
      thread: conversation.thread,
      sessionId: conversation.sessionId,
      nextAt: 0,
      // 作者重新交代后，每处可以再自动修一次。
      fixed: [],
      // 等着处理的事重新说一遍。
      told: [],
    };
    // 换了终点，原来问的那笔花费不再对应。
    if (before && before.through !== through) delete cp.goal.quote;
    cp.assetWorkspace = workspaceId;
    saved = { through, only: cp.goal.only, range: cp.goal.range };
    await saveGoal(db, id, cp);
  });
  return saved ?? false;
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

const chosenScripts = (goal: GoalScope, draft: WritingSnapshot) =>
  scriptsOf(draft).filter((s) => inGoal(goal, s.episode));

async function readFacts(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot
): Promise<GoalFacts> {
  const { userId, goal } = item;
  // 作者已经决定采用现有正文时，不再等全剧终审。
  // 只做其中几集时，这几集通过就能开始，不等其他集和全剧终审。
  const picked =
    goal.only || goal.range
      ? draft.units.filter((u) => inGoal(goal, u.order))
      : undefined;
  const scripts = scriptsOf(draft);
  // 作者没点检查就拆好了分镜的集，按已经用了这版正文算。
  const boarded = new Set<number>();
  for (const { episode, revisionId } of scripts)
    if (await boardOf(userId, revisionId)) boarded.add(episode);
  const scriptReady = picked
    ? !!picked.length &&
      picked.every(({ key, order }) => {
        const own = scripts.find((s) => s.episode === order);
        return (
          !!own &&
          (boarded.has(order) || scriptUsable(draft, own.revisionId)) &&
          draft.activeJob?.unitKey !== key
        );
      })
    : !draft.activeJob &&
      (writingFullyReviewed(draft) ||
        scriptsAccepted(draft) ||
        draft.units.every((u) => boarded.has(u.order)));
  if (!scriptReady && !goal.step)
    return { scriptReady, busy: false, episodes: [] };
  const episodes = await Promise.all(
    chosenScripts(goal, draft).map(async (e) => ({
      ...e,
      board: boarded.has(e.episode),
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
    busy: state.inFlight.some(
      (job) =>
        job.id !== goalTask(goal) &&
        // 其他集还在写，不影响已经通过的这一集。
        !(picked && [draft.id, draft.activeJob?.id, run.id].includes(job.id))
    ),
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
  const release = await leaseStep(item, { episode, revisionId });
  if (!release) return;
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
      return withModelCallContext(
        { taskKind: "director", taskId: item.goal.id, runId: run.id },
        () =>
          performCreationCommand(
            item.userId,
            // 其他集还在写时作品版本会变，只核对这一集的正文。
            item.goal.only || item.goal.range
              ? { ...run, writingVersion: undefined }
              : run,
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
          )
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
    // 超出目标时长时先收紧一次，仍然超出就按现有时长做，并在结果里写明。
    const fitted = await adjustBoardLength(
      item.userId,
      revisionId,
      episode,
      "auto"
    ).catch(() => undefined);
    await changeGoal(item, async (cp, goal, db) => {
      delete goal.step;
      goal.made = [...new Set([...goal.made, episode])];
      if (fitted?.changed)
        goal.notes = [...(goal.notes ?? []), fitted.text].slice(-40);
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
    release();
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
    for (const { source, list } of sources) {
      const key = "list:" + source.source.episode;
      // 作者重新交代后，上次没整理好的清单再整理一次。
      const again = list.status === "failed" && !goal.fixed?.includes(key);
      if (again) goal.fixed = [...(goal.fixed ?? []), key];
      if (list.status === "pending" || again)
        await queueEpisodeEvent(db, {
          userId,
          workspaceId,
          episode: source.source.episode,
          revisionId: source.source.revisionId,
          ...(source.source.boardId && { boardId: source.source.boardId }),
          manual: true,
          ...(again && { retry: true }),
        });
    }
    goal.listsSince = Date.now();
    // 清单都整理过了就不用再等。
    goal.nextAt = sources.every(({ list }) => list.status === "ready")
      ? 0
      : Date.now() + WAIT_MS;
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
  if (
    !repair ||
    item.goal.fixed?.includes(repair.key) ||
    (await triedEnough(item.userId, run.id, draft))
  )
    return false;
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

/** 做完一集后接着做哪一集。其余集还没写出正文时不给按钮。 */
function followUp(
  { only, range, through }: DirectorGoal,
  draft: WritingSnapshot
): NonNullable<CreationReceipt["suggestions"]> {
  const last = range?.to ?? only;
  const next = last && scriptsOf(draft).find((s) => s.episode > last);
  return next
    ? [
        {
          label: `接着做第 ${next.episode} 集`,
          message: stepMessage(
            through === "film" ? "film" : "storyboard",
            next.episode
          ),
        },
      ]
    : [];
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
  let lacking: number | undefined;
  let tooLong: ReturnType<typeof lengthOptions>["suggestions"] = [];
  const scripts = chosenScripts(item.goal, draft);
  for (const { episode, revisionId } of scripts) {
    const board = await boardOf(userId, revisionId);
    if (!board) return;
    const segments = board.scenes.flatMap((scene) => scene.segments);
    const shots = segments.reduce((sum, s) => sum + s.shots.length, 0);
    const long = lengthOptions(episode, board);
    if (!tooLong.length) tooLong = long.suggestions;
    lines.push(
      `第 ${episode} 集${item.goal.made.includes(episode) ? "" : "沿用已有分镜"}，${board.scenes.length} 个场次、${segments.length} 个片段、${shots} 镜，约 ${Math.round(board.durationMs / 1000)} 秒，每段上限 ${board.options.clipSec} 秒。${long.text}`
    );
    const list = await listOf(userId, draft.id, episode).catch(() => undefined);
    if (list?.status !== "ready") {
      unlisted.push(episode);
      continue;
    }
    const wanted = list.items.filter(
      (asset) => asset.selected && imageMethod(asset.method)
    );
    const made = await imagesMade(userId, wanted);
    for (const asset of wanted) {
      const ready = !!images.get(asset.id) || made.has(asset.id);
      images.set(asset.id, ready);
      if (!ready) lacking ??= episode;
    }
  }
  const missing = [...images.values()].filter((ready) => !ready).length;
  const which = goalName(item.goal);
  const text = [
    which
      ? `《${run.brief.title}》${which}已经做到分镜。`
      : `《${run.brief.title}》已经从剧本做到分镜，共 ${scripts.length} 集。`,
    ...lines,
    ...(item.goal.notes ?? []),
    images.size
      ? `素材清单里有 ${images.size} 项要用设定图，${missing ? `其中 ${missing} 项还没有主图` : "都已有主图"}。`
      : "",
    unlisted.length
      ? `第 ${unlisted.join("、")} 集的素材清单还没整理好，分镜不受影响，可以在分镜页的素材清单里更新。`
      : "",
    "这次只用了文字模型，没有出图或拍摄。",
    lacking
      ? `建议下一步先为${scripts.length > 1 ? `第 ${lacking} 集` : ""}缺图的素材核价，核价不扣积分。`
      : "",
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
        ...(lacking
          ? [
              {
                label: "为缺图的素材核价",
                message: stepMessage("images", lacking),
              },
            ]
          : []),
        {
          label: "打开分镜",
          href: boardHref(first),
        },
        ...(unlisted.length
          ? [
              {
                label: `打开第 ${unlisted[0]} 集素材清单`,
                href: boardHref(
                  scripts.find((s) => s.episode === unlisted[0])!
                ),
              },
            ]
          : []),
        ...tooLong,
        ...followUp(goal, draft),
      ],
    });
  });
}

/** 出图和拍摄都从已整理好的清单开始。没整理好时停下说明。 */
async function listedSources(item: Claimed, draft: WritingSnapshot) {
  const sources: EpisodeSource[] = [];
  for (const script of chosenScripts(item.goal, draft)) {
    const board = await boardOf(item.userId, script.revisionId);
    const list = await listOf(item.userId, draft.id, script.episode).catch(
      () => undefined
    );
    const boardId = list?.source.boardId;
    if (!board || !boardId || list.status !== "ready") {
      await haltGoal(
        item,
        "list_failed",
        `第 ${script.episode} 集的素材清单还没整理好，所以没能报出价，也没有出图和扣积分。剧本和分镜都已保留。${list?.error ?? ""}`,
        [
          {
            label: "重新整理并报价",
            message: stepMessage("images", script.episode),
          },
          { label: "打开素材清单", href: boardHref(script) },
        ]
      );
      return;
    }
    sources.push({ ...script, board, boardId });
  }
  return sources;
}

/** 做到参考图就停，把图交给作者看（文档 F0.4 第 4 条）。 */
async function makeImagesOnly(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot
) {
  const sources = await listedSources(item, draft);
  if (!sources || !(await produceEpisodes(item, run, draft, sources, true)))
    return;
  const images = await pictures(item.userId, draft.id, sources);
  const spent = Object.values(item.goal.used ?? {})
    .flatMap((costs) => Object.values(costs))
    .reduce((sum, n) => sum + n, 0);
  const first = sources[0].episode;
  const text = [
    images.length
      ? `第 ${sources.map((s) => s.episode).join("、")} 集参考图已备齐，共 ${images.length} 张。${spent ? "" : "这次没有新出图，也没有扣积分。"}`
      : `第 ${first} 集没有需要出图的素材，可以直接开始拍。`,
    ...(item.goal.notes ?? []),
    images.length
      ? "请先看图。不满意的可以在素材页里换掉，满意就接着往下做。"
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  await changeGoal(item, async (cp, goal, db) => {
    delete cp.goal;
    cp.notice = "参考图已备齐。";
    await event(
      db,
      item.id,
      cp,
      "goal_done",
      cp.notice,
      { goalId: goal.id, through: "images" },
      "RESULT_RECEIVED"
    );
    await report(db, item, {
      text,
      ...(images.length && { episodeImages: images }),
      suggestions: [
        {
          label: `把第 ${first} 集做到成片`,
          message: stepMessage("film", first),
        },
        { label: "换图", href: "/assets" },
        ...followUp(goal, draft),
      ],
    });
  });
}

async function makeFilm(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot
) {
  const sources = await listedSources(item, draft);
  if (!sources || !(await produceEpisodes(item, run, draft, sources))) return;
  const text = [
    `《${run.brief.title}》${
      sources.length > 1
        ? `${goalName(item.goal) || `共 ${sources.length} 集`}都已做成成片`
        : `第 ${sources[0].episode} 集已做成成片`
    }。可以在每集的制作进度里观看和下载，发布前请再核对一遍片头和字幕。`,
    ...(item.goal.notes ?? []),
  ].join("\n");
  const { boardId } = sources.at(-1)!;
  const made = (await episodeVideos(item.userId, [boardId])).get(boardId);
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
      suggestions: [
        {
          label: "查看成片",
          href: made
            ? `/video-edit/${encodeURIComponent(made.projectId)}?view=film`
            : "/video-edit",
        },
        ...followUp(goal, draft),
      ],
    });
  });
}

/** 会话里最近一条是不是这份询问。“可以”“好的”只有紧接着询问才算答复它。 */
async function justAsked(userId: string, goal: DirectorGoal) {
  const quote = goal.quote!;
  const last = await prisma.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      AND: [
        { input: { path: ["userId"], equals: userId } },
        { input: { path: ["thread"], equals: goal.thread } },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { input: true, output: true },
  });
  return (
    (last?.input as { kind?: string } | undefined)?.kind === REPORT_KIND &&
    JSON.stringify(last?.output).includes(
      approvalMessage(quote.episode, quote.stage, quote.amounts[0])
    )
  );
}

/**
 * 作者同意或拒绝扣积分、叫停、决定怎么接着做。按固定规则判断，不经过模型。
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
  const command = message.trim().replace(/。$/u, "");
  if ([resumeMaking, acceptExisting, switchAccount].includes(command))
    return continueMaking(
      userId,
      runId,
      command === acceptExisting,
      command === switchAccount
    );
  let approval = readApproval(message);
  const answer = approval ? undefined : readPlainAnswer(message);
  if (!approval && !answer) return;
  const { goal: current } = await readRecord(
    prisma,
    userId,
    directorId(userId, runId)
  );
  if (answer) {
    const quote = current?.quote;
    if (!quote) return;
    if (answer.kind === "no")
      return quote.stage === "all"
        ? declineFilm(userId, runId)
        : (await cancelGoal(userId, runId))
          ? "好，没有花费。后面的安排已停下，已有内容都保留。"
          : undefined;
    if (answer.weak && !(await justAsked(userId, current))) return;
    approval = {
      episode: quote.episode,
      stage: quote.stage,
      limit: answer.limit ?? quote.amounts[0],
    };
  }
  const chosen = approval!;
  return prisma.$transaction(async (db) => {
    const id = directorId(userId, runId);
    const cp = await readRecord(db, userId, id, true);
    const { goal } = cp;
    if (
      !goal?.quote ||
      // 作者自己说了上限时按作者说的数，其余仍要和当前询问一致。
      !matchesQuote(
        goal.quote,
        answer?.kind === "yes" && answer.limit !== undefined
          ? { ...chosen, limit: goal.quote.amounts[0] }
          : chosen
      )
    )
      return "这份报价已经失效或金额不一致，没有批准，也没有提交。请按最新报价确认，或说“继续做到成片”重新核价。";
    const { scope, episode, stage } = goal.quote;
    goal.budget = { ...goal.budget, [scope]: chosen.limit };
    delete goal.quote;
    goal.nextAt = 0;
    const text =
      stage === "refs"
        ? `已确认第 ${episode} 集参考图，接着关联到镜头并核价。`
        : stage === "all"
          ? `好，总上限 ${chosen.limit} 积分。我现在一路做到成片，中间不再逐步确认，要超出上限时先停下来问你。随时可以说停。`
          : `已批准第 ${episode} 集，总上限 ${chosen.limit} 积分。我现在接着做，超出上限会先停下来问你。`;
    cp.notice = text;
    await event(
      db,
      id,
      cp,
      "goal_approved",
      text,
      { goalId: goal.id, scope, limit: chosen.limit },
      "USER_RESPONSE"
    );
    return text;
  });
}

/** 不同意扣积分时，保留不花钱的部分。 */
async function declineFilm(userId: string, runId: string) {
  return prisma.$transaction(async (db) => {
    const id = directorId(userId, runId);
    const cp = await readRecord(db, userId, id, true);
    const { goal } = cp;
    if (!goal) return "现在没有自动进行的安排，也没有扣积分。";
    goal.through = "storyboard";
    goal.nextAt = 0;
    delete goal.quote;
    const text =
      "好，不扣积分。我只做到分镜和素材清单，想拍的时候告诉我“做到成片”。";
    cp.notice = text;
    await event(
      db,
      id,
      cp,
      "goal_declined",
      text,
      { goalId: goal.id },
      "USER_RESPONSE"
    );
    return text;
  });
}

async function continueMaking(
  userId: string,
  runId: string,
  accept: boolean,
  switching: boolean
) {
  const id = directorId(userId, runId);
  const { goal } = await readRecord(prisma, userId, id);
  const delivery =
    goal && (await resumeDelivery({ userId, goal }, accept, switching));
  if (!goal || !delivery)
    return "现在没有停下来等你处理的片段。要接着做，可以说“继续做到成片”。";
  await changeGoal(
    { id, userId, creationId: runId, goal },
    async (cp, current, db) => {
      current.told = current.told?.filter((key) => !key.startsWith(delivery));
      current.nextAt = 0;
      await saveGoal(db, id, cp);
    }
  );
  if (switching)
    return "好，绑定的账号不可用时会换一个 Muse 账号接着拍。人物声音可能和前面不同，已拍好的片段不会重拍。";
  return accept
    ? "好，就用现有片段，我接着合成。"
    : "好，我从停下的地方接着做，已拍好的片段不会重拍。";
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
  // 分镜还没齐就先问清楚能不能花积分，问完不等，文字步骤照常做。
  if (!facts.scriptReady || facts.episodes.some((e) => !e.board))
    await askConsent(item, run);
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
    const finish = {
      storyboard: finishGoal,
      images: makeImagesOnly,
      film: makeFilm,
    }[item.goal.through];
    return finish(item, run, draft);
  }
  if (step.kind === "unknown")
    return haltGoal(
      item,
      "storyboard_unknown",
      `第 ${step.episode} 集拆分镜时服务中断，结果没有保存，文字模型可能已经计费。没有自动重试，剧本和其他集的分镜都已保留。`
    );
}

/** 分镜换了版本，正在进行的目标要按新版重新核对清单。 */
export async function relistGoal(userId: string, runId: string) {
  if (!goalsEnabled() || !(await available())) return;
  await prisma.$transaction(async (db) => {
    const id = directorId(userId, runId);
    const cp = await readRecord(db, userId, id, true);
    if (!cp.goal) return;
    delete cp.goal.listsSince;
    await saveGoal(db, id, cp);
  });
}

/** 作者叫停。已发出的那次文字调用可能仍会保存，但不会再开始下一集。 */
export async function cancelGoal(userId: string, runId: string) {
  if (!goalsEnabled() || !(await available())) return false;
  return prisma.$transaction(async (db) => {
    const id = directorId(userId, runId);
    const cp = await readRecord(db, userId, id, true);
    if (!cp.goal) return false;
    await revokeDeliveryConsent(db, userId, cp.goal.deliveries ?? []);
    delete cp.goal;
    await saveGoal(db, id, cp);
    return true;
  });
}

export const goalPromise = (
  scriptReady: boolean,
  { through, only, range }: Pick<DirectorGoal, "through" | "only" | "range"> = {
    through: "storyboard",
  },
  total = 1
) => {
  const which = total > 1 ? goalName({ only, range }) : "";
  return (
    (scriptReady
      ? "接下来"
      : which
        ? which + "正文通过后，"
        : "剧本通过终审后，") +
    {
      film: `我会拆好${which || ""}分镜、整理素材清单，再出图、拍摄、合成，一路做到成片。出图和拍摄要扣积分，我马上给你一个大概数目，问你是否同意自动扣。同意前不扣积分，同意后中间不再逐步确认。`,
      images: `我会核对${which || "本集"}的分镜和素材清单，为缺图的项目建好档案并报价。你同意后才出图，做完把图给你看。同意前不扣积分。`,
      storyboard: which
        ? `我会拆好${which}分镜并更新素材清单，做完先给你看${only ? "，再接着做下一集" : ""}。这一段只用文字模型，不出图、不拍摄。`
        : "我会拆好每一集分镜并更新素材清单，做完一起交给你。这一段只用文字模型，不出图、不拍摄。",
    }[through] +
    (which && only && through !== "images"
      ? "想连着做完，就说“全部集一起做”。"
      : "") +
    "随时可以说停。"
  );
};
