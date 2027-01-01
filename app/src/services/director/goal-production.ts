import type { CreationRun } from "@/lib/creation-agent";
import type { CreationReceipt } from "@/lib/creation-conversation";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import type { TimedEpisode } from "@/lib/timed-storyboard";
import { getUserLLMConfig, getUserVideoConfig } from "@/lib/ai-config";
import { imageMethod, type EpisodeList } from "@/lib/assets/episode-list";
import {
  approvalMessage,
  stopSpending,
  type SpendStage,
} from "@/lib/goal-approval";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import type { StageStopCode } from "@/lib/stage-stop";
import { getSystemConfigs, getVideoTierCosts } from "@/lib/system-config";
import { stableHash } from "@/lib/stable-hash";
import { defaultAssetImageModel } from "../assets/generation";
import { createAssetRecord } from "../assets/store";
import { performCreationCommand } from "../creation-conversation-production";
import { getVideoModelCapability } from "../ai/video-capabilities";
import { completeCreationText } from "../creation-model-budget";
import { directEpisodeVideo } from "../creation-episode-video";
import {
  generateRevision,
  resolveCandidate,
} from "../creation-storyboard-revision";
import { readDirectorRuns } from "../director-run-store";
import { findEpisodeWorkbench } from "../episode-workbench";
import { estimateVideoCost } from "../generation/video-segmenter";
import {
  boardHref,
  changeGoal,
  claimFix,
  failureText,
  haltGoal,
  leaseStep,
  listOf,
  report,
  saveGoal,
  type Claimed,
} from "./goal-store";
import { event, readRecord } from "./plan";

const log = createLogger("director-goal");
const STEP_MS = 2 * 60_000;
const WORK_MS = 20_000;
const AUTHOR_MS = 45_000;

export type EpisodeSource = {
  episode: number;
  revisionId: string;
  boardId: string;
  board: TimedEpisode;
};
type Listed = EpisodeList["items"][number];
type Money = { once: number; most: number };

export const filmGoalsEnabled = () => process.env.DIRECTOR_RUNS === "1";

/** 停下来等。only 之外的集不动。 */
async function wait(item: Claimed, ms: number) {
  await changeGoal(item, async (cp, goal, db) => {
    goal.nextAt = Date.now() + ms;
    await saveGoal(db, item.id, cp);
  });
}

/** 同一件事只提醒一次，作者处理完由下一轮接上。 */
async function tell(
  item: Claimed,
  key: string,
  receipt: Parameters<typeof report>[2]
) {
  await changeGoal(item, async (cp, goal, db) => {
    goal.nextAt = Date.now() + AUTHOR_MS;
    if (goal.told?.includes(key)) return saveGoal(db, item.id, cp);
    goal.told = [...(goal.told ?? []), key].slice(-200);
    cp.notice = receipt.text.slice(0, 200);
    await event(db, item.id, cp, "goal_waiting", receipt.text, {
      goalId: goal.id,
    });
    await report(db, item, receipt);
  });
}

const modeOf = async (item: Claimed) =>
  (await readRecord(prisma, item.userId, item.id)).mode;
/** “每步都问”时每个阶段各有上限，其余情况一集共用一个。 */
const scopeOf = (ask: boolean, source: EpisodeSource, stage: SpendStage) =>
  source.revisionId + ":" + (ask ? stage : "all");

const approvedLimit = (item: Claimed, scope: string) =>
  item.goal.budget?.[scope];
const usedIn = (item: Claimed, scope: string, except: string[] = []) =>
  Object.entries(item.goal.used?.[scope] ?? {}).reduce(
    (sum, [key, cost]) => sum + (except.includes(key) ? 0 : cost),
    0
  );

async function quote(
  item: Claimed,
  source: EpisodeSource,
  {
    scope,
    stage,
    money,
    lines,
    images,
  }: {
    scope: string;
    stage: SpendStage;
    money: Money;
    lines: string[];
    images?: CreationReceipt["episodeImages"];
  }
) {
  const { credits } = await prisma.user.findUniqueOrThrow({
    where: { id: item.userId },
    select: { credits: true },
  });
  const amounts = [...new Set([money.most, money.once])];
  const text = [
    `第 ${source.episode} 集${stage === "refs" ? "参考图待你确认" : "报价"}。`,
    ...lines,
    ...(stage === "refs"
      ? []
      : [
          `一次成功约 ${money.once} 积分，建议上限 ${money.most} 积分，留出每项重做一次的余量。当前余额 ${credits} 积分。`,
          "批准后，上限以内我直接做，超出会停下来再问。现在没有提交，也没有扣费。",
        ]),
  ].join("\n");
  await changeGoal(item, async (cp, goal, db) => {
    // 核价期间作者已经批准，直接按批准继续。
    if (goal.budget?.[scope] !== item.goal.budget?.[scope]) {
      goal.nextAt = 0;
      return saveGoal(db, item.id, cp);
    }
    goal.nextAt = Date.now() + AUTHOR_MS;
    const next = { scope, episode: source.episode, stage, amounts };
    const key = "quote:" + stableHash(next);
    goal.quote = next;
    if (goal.told?.includes(key)) return saveGoal(db, item.id, cp);
    goal.told = [...(goal.told ?? []), key].slice(-200);
    cp.notice = `等待批准第 ${source.episode} 集的${stage === "refs" ? "参考图" : "费用"}`;
    await event(db, item.id, cp, "goal_quote", cp.notice, {
      goalId: goal.id,
      ...next,
    });
    await report(db, item, {
      text,
      ...(images && { episodeImages: images }),
      suggestions: [
        ...amounts.map((limit, i) => ({
          label:
            stage === "refs"
              ? "使用这些参考图"
              : `同意，上限 ${limit} 积分` + (i ? "（不含重做）" : ""),
          message: approvalMessage(source.episode, stage, limit),
        })),
        { label: "先不做", message: stopSpending },
      ],
    });
  });
}

/** 先占用再提交。提交带固定编号，重启后重放只会读回原任务。 */
async function reserve(
  item: Claimed,
  scope: string,
  costs: Record<string, number>
) {
  let ok = false;
  await changeGoal(item, async (cp, goal, db) => {
    const limit = goal.budget?.[scope];
    const used = { ...goal.used?.[scope], ...costs };
    const total = Object.values(used).reduce((sum, n) => sum + n, 0);
    if (limit === undefined || total > limit) return;
    ok = true;
    goal.used = { ...goal.used, [scope]: used };
    goal.nextAt = Date.now() + STEP_MS;
    await saveGoal(db, item.id, cp);
  });
  return ok;
}

const halt = (
  item: Claimed,
  source: EpisodeSource,
  code: StageStopCode,
  text: string,
  first?: CreationReceipt["suggestions"]
) =>
  haltGoal(
    item,
    code,
    `第 ${source.episode} 集${text}已完成的图片和片段都保留。`,
    first
  );

/** 清单里要出图、还没有档案的，按原文建档。重复执行沿用同一份。 */
async function openRecords(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot,
  source: EpisodeSource,
  items: Listed[]
) {
  const profile = draft.artifacts
    .filter((a) => ["idea", "plan", "skeleton"].includes(a.kind) && !a.stale)
    .map((a) => a.text)
    .join("\n");
  for (const entry of items) {
    if (entry.assetId) continue;
    // 人物小传和场景说明写在前期资料里，出图时比单句台词更有用。
    const about = profile
      .split(/[\n。]/u)
      .map((line) => line.replace(/^[#\-*\s]+/u, "").trim())
      .filter((line) => line.includes(entry.name) && line.length >= 6)
      .slice(0, 4);
    const seen = entry.appearances.map((a) => a.quote.trim());
    const description = [...new Set([...about, ...seen, entry.reason])]
      .filter(Boolean)
      .join("。")
      .slice(0, 900);
    await prisma.$transaction((tx) =>
      createAssetRecord(tx, item.userId, {
        kind: entry.kind as "character" | "location" | "prop",
        name: entry.name,
        operationId: "creation:" + run.id + ":list:" + stableHash(entry.id),
        definition: { displayText: description, description },
        source: {
          kind: "creation_agent",
          runId: run.id,
          workspaceId: draft.id,
          episode: source.episode,
          listed: entry.id,
        },
      }).catch((cause) => {
        // 之前已按旧文字建过同一项，沿用原档案。
        if (failureText(cause, "").includes("同一操作标识")) return "";
        throw cause;
      })
    );
  }
}

type ImageState = "ready" | "active" | "unknown" | "need" | "again" | "failed";
const imageOperation = (item: Claimed, round: 1 | 2) =>
  `director-goal:${item.goal.id}:image:${round}`;
async function imageStates(item: Claimed, ids: string[]) {
  const assets = await prisma.libraryAsset.findMany({
    where: { userId: item.userId, id: { in: ids }, deletedAt: null },
    select: { id: true, currentRevisionId: true },
  });
  const [variants, plans] = await Promise.all([
    prisma.libraryAssetVariant.findMany({
      where: {
        role: "base",
        revisionId: { in: assets.map((a) => a.currentRevisionId) },
      },
      select: {
        assetId: true,
        selectedMediaId: true,
        media: { select: { technicalStatus: true } },
      },
    }),
    prisma.libraryAssetPlan.findMany({
      where: { userId: item.userId, assetId: { in: ids } },
      select: { assetId: true, status: true, confirmationKey: true },
    }),
  ]);
  return new Map(
    ids.map((id): [string, ImageState] => {
      const base = variants.find((v) => v.assetId === id);
      const mine = plans.filter((p) => p.assetId === id);
      const made = (round: 1 | 2) =>
        mine.some(
          (p) =>
            p.confirmationKey === `quick:${id}:${imageOperation(item, round)}`
        );
      if (
        base?.selectedMediaId ||
        base?.media.some((m) => m.technicalStatus === "valid")
      )
        return [id, "ready"];
      if (mine.some((p) => p.status === "UNKNOWN")) return [id, "unknown"];
      if (mine.some((p) => ["QUEUED", "RUNNING"].includes(p.status)))
        return [id, "active"];
      return [id, made(2) ? "failed" : made(1) ? "again" : "need"];
    })
  );
}

async function videoEstimate(userId: string, board: TimedEpisode) {
  const config = await getUserVideoConfig(userId);
  if (!config) return;
  const prices = await getVideoTierCosts();
  const cap = getVideoModelCapability(config.protocol ?? "", config.model);
  const segments = board.scenes.flatMap((scene) => scene.segments);
  return {
    model: config.model,
    segments: segments.length,
    cost: segments.reduce(
      (sum, segment) =>
        sum +
        estimateVideoCost(
          Math.max(1, Math.ceil((segment.endMs - segment.startMs) / 1000)),
          cap,
          prices
        ),
      0
    ),
  };
}

/** 图片全部可用时返回 true。 */
async function makeImages(
  item: Claimed,
  run: CreationRun,
  source: EpisodeSource,
  items: Listed[],
  ask: boolean
) {
  const named = new Map(
    items.flatMap((i) => (i.assetId ? [[i.assetId, i.name]] : []))
  );
  const states = await imageStates(item, [...named.keys()]);
  const list = (state: ImageState) =>
    [...states].filter(([, s]) => s === state).map(([id]) => id);
  const names = (ids: string[]) => ids.map((id) => named.get(id)).join("、");
  const unknown = list("unknown");
  if (unknown.length) {
    await halt(
      item,
      source,
      "image_unknown",
      `的${names(unknown)}出图结果没有返回，可能已经计费，没有自动重试。`
    );
    return false;
  }
  const failed = list("failed");
  if (failed.length) {
    await halt(
      item,
      source,
      "image_failed",
      `的${names(failed)}连续两次没有生成可用的图。`
    );
    return false;
  }
  const again = list("again");
  const need = list("need");
  const batch = again.length ? again : need;
  if (!batch.length) {
    if (!list("active").length) return true;
    await wait(item, WORK_MS);
    return false;
  }
  const { COST_IMAGE_NORMAL: price } = await getSystemConfigs();
  const scope = scopeOf(ask, source, "images");
  const costs = Object.fromEntries(batch.map((id) => ["image:" + id, price]));
  const once =
    usedIn(item, scope, Object.keys(costs)) +
    (need.length + again.length) * price;
  const ask4money = async () => {
    const video = ask
      ? undefined
      : await videoEstimate(item.userId, source.board);
    if (!ask && !video) {
      await halt(
        item,
        source,
        "shoot_config",
        "还没有可用的视频模型，设置后再继续。"
      );
      return;
    }
    const { config } = await defaultAssetImageModel(item.userId);
    const total = once + (video?.cost ?? 0);
    await quote(item, source, {
      scope,
      stage: ask ? "images" : "all",
      money: { once: total, most: total * 2 },
      lines: [
        `出图：${names([...need, ...again])}，共 ${need.length + again.length} 张，用 ${config.model}，每张 ${price} 积分。`,
        ...(video
          ? [
              `拍摄：${video.segments} 段，用 ${video.model}，预计 ${video.cost} 积分。先拍最难的一场给你看，你认可后再拍其余片段。`,
            ]
          : []),
      ],
    });
  };
  if (approvedLimit(item, scope) === undefined) {
    await ask4money();
    return false;
  }
  if (!(await enough(item, batch.length * price))) return false;
  if (!(await reserve(item, scope, costs))) {
    await ask4money();
    return false;
  }
  const intent = {
    command: "assets" as const,
    episode: source.episode,
    assetDecisionIds: batch,
  };
  const operation = imageOperation(item, again.length ? 2 : 1);
  const priced = await performCreationCommand(
    item.userId,
    run,
    intent,
    operation
  );
  const pending = priced.pending;
  if (
    !pending?.assetDecisionHash ||
    (pending.budget ?? Infinity) > batch.length * price
  ) {
    await halt(
      item,
      source,
      "image_failed",
      "的出图报价没有核对上。" + priced.text
    );
    return false;
  }
  const done = await performCreationCommand(
    item.userId,
    run,
    pending,
    operation
  );
  if (!done.assetPlanIds?.length) {
    await halt(item, source, "image_failed", "出图没有提交。" + done.text);
    return false;
  }
  await changeGoal(item, async (cp, goal, db) => {
    goal.nextAt = Date.now() + WORK_MS;
    await event(
      db,
      item.id,
      cp,
      "goal_images",
      `第 ${source.episode} 集已提交 ${done.assetPlanIds!.length} 张图${again.length ? "，这是对失败项的唯一一次重做" : ""}。`,
      { goalId: goal.id, episode: source.episode, plans: done.assetPlanIds }
    );
  });
  return false;
}

async function enough(item: Claimed, cost: number) {
  const { credits } = await prisma.user.findUniqueOrThrow({
    where: { id: item.userId },
    select: { credits: true },
  });
  if (credits >= cost) return true;
  await tell(item, `credits:${cost}:${credits}`, {
    text: `下一步需要 ${cost} 积分，当前余额 ${credits} 积分，还没有提交。充值后我会自动接着做。`,
    suggestions: [{ label: "查看积分", href: "/credits" }],
  });
  return false;
}

type Delivery = {
  id: string;
  projectId: string;
  full: boolean;
};
const deliveriesOf = (userId: string, boardId: string) =>
  prisma.$queryRaw<Delivery[]>`
    SELECT r.id,r."projectId",(r.plan->>'fullEpisode')::boolean AS "full"
    FROM "DirectorRun" r
    WHERE r."userId"=${userId} AND r.context->>'kind'='episode-delivery-v1'
      AND r.plan->>'revisionId'=${boardId}
    ORDER BY r."createdAt" DESC,r.id`;

/** 作者在页面上自己合成过当前时间线时，成片就算有了。 */
async function handmadeFilm(projectId: string) {
  const timeline = await prisma.videoEditTimeline.findUnique({
    where: { projectId },
    select: { version: true },
  });
  if (!timeline) return;
  return prisma.generationTask.findFirst({
    where: {
      projectId,
      type: "EXPORT",
      status: "COMPLETED",
      AND: [
        { input: { path: ["videoEditVersion"], equals: timeline.version } },
        { input: { path: ["videoEditScope"], equals: "full" } },
      ],
    },
    orderBy: { completedAt: "desc" },
    select: { id: true },
  });
}

/** 返回 true 表示本集已有成片。 */
async function followDelivery(
  item: Claimed,
  source: EpisodeSource,
  { id, projectId, full }: Delivery
): Promise<"done" | "sampled" | undefined> {
  const [run] = await readDirectorRuns(item.userId, [id]);
  if (!run) {
    await wait(item, AUTHOR_MS);
    return;
  }
  if (run.film?.decision === "approved") return "done";
  if (run.status === "done") return full ? "done" : "sampled";
  if (["wait", "adopt", "export"].includes(run.status)) {
    await wait(item, WORK_MS);
    return;
  }
  // 换手到页面上做完的，以页面的结果为准。
  if (!run.film && (await handmadeFilm(projectId))) return "done";
  const label = `第 ${source.episode} 集`;
  const base = {
    deliveryId: id,
    episodeBoard: {
      projectId,
      episode: source.episode,
      revisionId: source.boardId,
    },
    href: "/video-generation/" + encodeURIComponent(projectId),
  };
  if (run.status === "review")
    await tell(item, id + ":review", {
      ...base,
      text: full
        ? `${label}全部片段已拍好。${run.message}全部确认后我会按分镜顺序采用，加上声音、字幕和片头合成整集。`
        : `${label}样片已拍好，这是全集最难的一场。${run.message}认可后我接着拍其余片段，样片不会重拍。`,
    });
  else if (run.film)
    await tell(item, id + ":film:" + (run.film.decision ?? "wait"), {
      ...base,
      text: run.film.decision
        ? `${label}已记下你的修改意见。在审片与剪辑里调整并重新合成后，我会接着往下做。`
        : `${label}成片已合成。请观看成片和审片意见，确认后我继续下一步。`,
    });
  else if (run.openingProjectId)
    await tell(item, id + ":opening", {
      ...base,
      openingProjectId: run.openingProjectId,
      text: `${label}已剪好，只差片头信息。补齐后会自动合成。`,
    });
  else
    await tell(item, `${id}:${run.status}:${run.message}`, {
      ...base,
      text: `${label}${run.message}已有片段都保留。处理后在制作进度里点“恢复”，我会接着做。`,
      suggestions: [{ label: "打开视频画板", href: base.href }],
    });
  return;
}

/** 作者在画板自己提交的片段没有交付记录，确认完由同一个合成入口接上。 */
async function followHandmade(
  item: Claimed,
  run: CreationRun,
  source: EpisodeSource,
  projectId: string
): Promise<"done" | undefined> {
  const key = String(source.episode);
  const task = item.goal.exports?.[key];
  if (task) {
    const row = await prisma.generationTask.findFirst({
      where: { id: task, projectId, type: "EXPORT" },
      select: { status: true },
    });
    if (row?.status === "COMPLETED") return "done";
    if (row && row.status !== "FAILED") {
      await wait(item, WORK_MS);
      return;
    }
  }
  if (await handmadeFilm(projectId)) return "done";
  const href = "/video-generation/" + encodeURIComponent(projectId);
  const result = task
    ? { text: "整集合成没有完成。", href }
    : await directEpisodeVideo(
        item.userId,
        run,
        { command: "export", episode: source.episode },
        `director-goal:${item.goal.id}:${source.episode}:export`
      );
  if ("exportTaskId" in result && result.exportTaskId) {
    const { exportTaskId } = result;
    await changeGoal(item, async (cp, goal, db) => {
      goal.exports = { ...goal.exports, [key]: exportTaskId };
      goal.nextAt = Date.now() + WORK_MS;
      await event(
        db,
        item.id,
        cp,
        "goal_export",
        `第 ${source.episode} 集已提交合成。`,
        { goalId: goal.id, exportTaskId }
      );
    });
    return;
  }
  const opening =
    "openingProjectId" in result ? result.openingProjectId : undefined;
  await tell(
    item,
    `${projectId}:handmade:${opening ? "opening" : task ? "failed" : "review"}`,
    {
      text: `第 ${source.episode} 集沿用你在画板拍的片段。${result.text}处理好以后我会自动接着合成。`,
      href,
      ...(opening && { openingProjectId: opening }),
      suggestions: [{ label: "打开视频画板", href }],
    }
  );
  return;
}

// 试拍前核对拦下的连戏字段。画面、台词、时长和出镜人物不在此列。
const CONTINUITY =
  /预期状态|左手|右手|持物|持有|需补|站位|姿态|朝向|视线|空间锚点|画面方位|构图|机位|焦距|焦段|景别|连戏/u;

/** 站位、视线和持物没写全时自己补一次，存为新版分镜，原版保留。 */
async function repairBoard(
  item: Claimed,
  run: CreationRun,
  source: EpisodeSource
) {
  const release = await leaseStep(item, source);
  if (!release) return;
  let problem = "";
  try {
    const config = await getUserLLMConfig(
      item.userId,
      run.configId,
      run.modelId
    );
    if (!config) throw Error("请先启用对话模型。");
    const thread = {
      userId: item.userId,
      thread: item.goal.thread,
      sessionId: "goal:" + item.goal.id,
      requestId: `director-goal:${item.goal.id}:board:${source.boardId}`,
    };
    const { candidate } = await generateRevision(
      thread,
      run,
      { episode: source.episode, repair: "director_continuity" },
      async () => {
        throw Error("这一步只补导演字段。");
      },
      source.boardId,
      async (_shots, _scene, _issues, continuity) => {
        if (!continuity) throw Error("当前分镜缺少起止状态，请重新拆分镜。");
        return completeCreationText(
          [
            { role: "system", content: continuity.policy },
            { role: "user", content: continuity.content },
          ],
          config,
          "normal",
          undefined,
          continuity.schema
        );
      }
    );
    if (!candidate) throw Error("修复稿没有保存。");
    await resolveCandidate(thread, run, candidate.id, "adopt");
  } catch (cause) {
    log.warn("自动补分镜字段没有完成", {
      runId: run.id,
      episode: source.episode,
      error: cause instanceof Error ? cause.name : "unknown",
    });
    problem = failureText(cause, "分镜字段没有补全。");
  } finally {
    release();
  }
  await changeGoal(item, async (cp, goal, db) => {
    delete goal.step;
    goal.nextAt = 0;
    if (problem) return saveGoal(db, item.id, cp);
    // 分镜换了版本，资产清单要按新版再核对一次。
    delete goal.listsSince;
    const text = `第 ${source.episode} 集有镜头没写清站位、视线或持物，我已按原稿补齐并存为新版分镜。画面、台词和时长没有改，原版保留在历史里。`;
    await event(db, item.id, cp, "goal_repair", text, {
      goalId: goal.id,
      episode: source.episode,
    });
    await report(db, item, { text });
  });
  if (problem) log.warn("留给作者处理分镜字段", { runId: run.id });
}

async function shoot(
  item: Claimed,
  run: CreationRun,
  source: EpisodeSource,
  ask: boolean,
  sampled: boolean
) {
  const operation = `director-goal:${item.goal.id}:${source.boardId}:${sampled ? "video" : "sample"}`;
  const direct = (
    intent: Parameters<typeof directEpisodeVideo>[2],
    seen: boolean
  ) =>
    directEpisodeVideo(item.userId, run, intent, operation, undefined, !seen);
  let receipt = await direct(
    {
      command: "video",
      episode: source.episode,
      ...(sampled && { wholeEpisode: true }),
    },
    false
  );
  if (receipt.pending?.episodeAssetHash) {
    const refs =
      scopeOf(true, source, "refs") + ":" + receipt.pending.episodeAssetHash;
    const seen = approvedLimit(item, refs) !== undefined;
    if (ask && !seen)
      return quote(item, source, {
        scope: refs,
        stage: "refs",
        money: { once: 0, most: 0 },
        lines: [
          `请看 ${receipt.episodeImages?.length ?? 0} 张参考图。确认后设为主图并关联到镜头，这一步不花积分。不满意的图可以先在资产制作里换掉。`,
        ],
        images: receipt.episodeImages,
      });
    receipt = await direct(receipt.pending, seen);
  }
  const { pending } = receipt;
  if (!pending?.episodeVideoHash || pending.budget === undefined) {
    const workbench = await findEpisodeWorkbench(
      item.userId,
      source.boardId,
      String(source.episode)
    );
    const [started] = workbench
      ? await prisma.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "VideoBoardGeneration" WHERE "projectId"=${workbench.projectId} AND "userId"=${item.userId} LIMIT 1`
      : [];
    if (workbench && started)
      return followHandmade(item, run, source, workbench.projectId);
    if (
      CONTINUITY.test(receipt.text) &&
      (await claimFix(item, "board:" + source.revisionId))
    )
      return repairBoard(item, run, source);
    return halt(
      item,
      source,
      "shoot_blocked",
      "还不能拍。" + receipt.text,
      receipt.href ? [{ label: "去处理", href: receipt.href }] : undefined
    );
  }
  // 只有一场的短集没有样片，直接拍整集。
  const partial = !!receipt.episodeBoard?.sceneIds;
  const stage = partial ? ("sample" as const) : ("video" as const);
  const scope = scopeOf(ask, source, stage);
  const key = `${stage}:${source.boardId}`;
  const cost = pending.budget;
  const ask4money = async () => {
    const whole =
      !partial || ask
        ? undefined
        : await videoEstimate(item.userId, source.board);
    const once = usedIn(item, scope, [key]) + Math.max(cost, whole?.cost ?? 0);
    const spent = usedIn(item, scope, [key]);
    await quote(item, source, {
      scope,
      stage: ask ? stage : "all",
      money: { once, most: once + (once - spent) },
      lines: [
        ...(spent ? [`本集已用 ${spent} 积分，下面的金额包含这部分。`] : []),
        sampled
          ? `样片已认可。其余片段拍摄 ${cost} 积分。`
          : (partial ? "先拍最难的一场" : "拍摄整集") +
            `，${cost} 积分。` +
            (whole
              ? `整集共 ${whole.segments} 段，预计 ${whole.cost} 积分。`
              : ""),
      ],
    });
  };
  if (approvedLimit(item, scope) === undefined) return ask4money();
  if (!(await enough(item, cost))) return;
  if (!(await reserve(item, scope, { [key]: cost }))) return ask4money();
  const sent = await direct(pending, false);
  if (!sent.deliveryId)
    return halt(item, source, "shoot_blocked", "拍摄没有提交。" + sent.text);
  await changeGoal(item, async (cp, goal, db) => {
    goal.nextAt = Date.now() + WORK_MS;
    await event(
      db,
      item.id,
      cp,
      "goal_shoot",
      `第 ${source.episode} 集${sampled ? "其余片段" : partial ? "样片" : "全部片段"}已提交，最多 ${cost} 积分。`,
      { goalId: goal.id, episode: source.episode, deliveryId: sent.deliveryId }
    );
  });
  return;
}

async function advanceEpisode(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot,
  source: EpisodeSource
): Promise<"done" | undefined> {
  const ask = (await modeOf(item)) === "ask";
  const deliveries = await deliveriesOf(item.userId, source.boardId);
  const full = deliveries.find((d) => d.full);
  const sample = deliveries.find((d) => !d.full);
  let sampled = false;
  if (full ?? sample) {
    const state = await followDelivery(item, source, (full ?? sample)!);
    if (state !== "sampled") return state;
    sampled = true;
  }
  if (!sampled) {
    let list = await listOf(item.userId, draft.id, source.episode);
    const wanted = () =>
      list.items.filter(
        (i) =>
          i.selected &&
          imageMethod(i.method) &&
          ["character", "location", "prop"].includes(i.kind)
      );
    if (wanted().some((i) => !i.assetId)) {
      await openRecords(item, run, draft, source, wanted());
      list = await listOf(item.userId, draft.id, source.episode);
    }
    const unmatched = wanted().filter((i) => !i.assetId);
    if (unmatched.length) {
      await halt(
        item,
        source,
        "image_failed",
        `的${unmatched.map((i) => i.name).join("、")}有同名档案，请在资产清单里指定用哪一个。`,
        [{ label: "打开资产清单", href: boardHref(source) }]
      );
      return;
    }
    if (!(await makeImages(item, run, source, wanted(), ask))) return;
  }
  const result = await shoot(item, run, source, ask, sampled);
  return result === "done" ? "done" : undefined;
}

/**
 * 分镜和清单都好了以后，逐集做到成片（文档 F0.3）。每次只推进一步，进度只看数据库里的任务和产物。
 * 全部集都有成片时返回 true。
 */
export async function produceEpisodes(
  item: Claimed,
  run: CreationRun,
  draft: WritingSnapshot,
  sources: EpisodeSource[]
) {
  for (const source of sources) {
    // 出图和核对素材可能较久，先推迟下一次领取，进程中断后仍会接上。
    await wait(item, STEP_MS);
    try {
      const state = await advanceEpisode(item, run, draft, source);
      if (item.goal.fixed?.includes("error:" + source.boardId))
        await changeGoal(item, async (cp, goal, db) => {
          goal.fixed = goal.fixed?.filter((f) => !f.startsWith("error:"));
          await saveGoal(db, item.id, cp);
        });
      if (state !== "done") return false;
    } catch (cause) {
      log.error("目标制作步骤失败", {
        runId: run.id,
        episode: source.episode,
        error: cause instanceof Error ? cause.name : "unknown",
      });
      // 提交和扣费在同一事务里，抛错时没有新订单。再读一次现状，连续三次才停下。
      let tries = 0;
      const key = `error:${source.boardId}`;
      await changeGoal(item, async (cp, goal, db) => {
        tries = (goal.fixed ?? []).filter((f) => f === key).length + 1;
        goal.fixed = [...(goal.fixed ?? []), key];
        goal.nextAt = Date.now() + AUTHOR_MS;
        await saveGoal(db, item.id, cp);
      });
      if (tries >= 3)
        await halt(
          item,
          source,
          "shoot_failed",
          "制作停下了。" + failureText(cause, "连续三次没能核对制作状态。")
        );
      return false;
    }
  }
  return true;
}
