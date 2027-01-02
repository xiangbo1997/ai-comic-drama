import { imageMethod } from "@/lib/assets/episode-list";
import type {
  AgentWritingNotice,
  AgentWritingOption,
} from "@/lib/creation-conversation";
import { stepMessage } from "@/lib/episode-steps";
import {
  approvalMessage,
  declineSpending,
  stopSpending,
} from "@/lib/goal-approval";
import { prisma } from "@/lib/prisma";
import { episodeScriptReview } from "@/lib/screenplay/desk";
import { currentReview } from "@/lib/screenplay/contracts";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { readDirectorRuns } from "../director-run-store";
import { imagesMade } from "./asset-images";
import { episodeVideos } from "./episode-film";
import {
  boardHref,
  goalName,
  listOf,
  scriptsOf,
  type DirectorGoal,
} from "./goal-store";
import { available, directorId, readRecord } from "./plan";

export type EpisodeStage =
  | "script"
  | "storyboard"
  | "listing"
  | "list_failed"
  | "images"
  | "ready"
  | "shooting"
  | "done";
export type EpisodeProgress = {
  episode: number;
  revisionId?: string;
  stage: EpisodeStage;
  missing?: string[];
  href?: string;
  /** 合成好的成片。changed 表示之后又改过剪辑。 */
  film?: { url?: string; changed: boolean };
  /** 已经开拍时，片段在哪看，存在哪个项目。 */
  video?: string;
  projectId?: string;
};

export const scriptUsable = (draft: WritingSnapshot, revisionId: string) =>
  draft.artifacts.some(
    (a) => a.revisionId === revisionId && !a.stale && currentReview(a)
  );

/** 每一集做到哪，只看已保存的产物（文档 F0.4 第 3 条）。页面、按钮和逐集判断共用。 */
export async function episodeProgress(
  userId: string,
  draft: WritingSnapshot
): Promise<EpisodeProgress[]> {
  const scripts = scriptsOf(draft);
  if (!scripts.length) return [];
  const boards = await prisma.$queryRaw<
    { id: string; scope: string; boards: number }[]
  >`SELECT DISTINCT ON (scope) id,scope,jsonb_array_length(document->'boards') AS boards
    FROM "TimedStoryboardRevision" WHERE "userId"=${userId}
      AND scope=ANY(${scripts.map((s) => "standalone:script-" + s.revisionId)}::text[])
    ORDER BY scope,version DESC`;
  const saved = new Map(
    boards.filter((b) => b.boards).map((b) => [b.scope, b.id])
  );
  const deliveries = saved.size
    ? await prisma.$queryRaw<
        { id: string; board: string; projectId: string; full: boolean }[]
      >`SELECT id,plan->>'revisionId' AS board,"projectId",(plan->>'fullEpisode')::boolean AS "full"
        FROM "DirectorRun" WHERE "userId"=${userId} AND context->>'kind'='episode-delivery-v1'
          AND plan->>'revisionId'=ANY(${[...saved.values()]}::text[])
        ORDER BY "createdAt" DESC,id`
    : [];
  const videos = await episodeVideos(userId, [...saved.values()]);
  const films = await readDirectorRuns(
    userId,
    deliveries.filter((d) => d.full).map((d) => d.id)
  );
  return Promise.all(
    scripts.map(async ({ episode, revisionId }): Promise<EpisodeProgress> => {
      const base = {
        episode,
        revisionId,
        href: boardHref({ episode, revisionId }),
      };
      const board = saved.get("standalone:script-" + revisionId);
      // 作者没点检查就自己拆了分镜，等于已经用了这版正文。
      if (!board && !scriptUsable(draft, revisionId))
        return { ...base, stage: "script" };
      if (!board) return { ...base, stage: "storyboard" };
      const mine = deliveries.filter((d) => d.board === board);
      // 作者在视频页、剪辑页自己做的也算（文档 F0.12）。
      const video = videos.get(board);
      const projectId = mine[0]?.projectId ?? video?.projectId;
      const shot = projectId &&
        (mine.length || video?.started) && {
          video: "/video-generation/" + encodeURIComponent(projectId),
          projectId,
        };
      const done = {
        ...base,
        ...shot,
        stage: "done" as const,
        ...(projectId && {
          href: `/video-edit/${encodeURIComponent(projectId)}?view=film`,
        }),
        ...(video?.film && { film: video.film }),
      };
      if (video?.film && !mine.length) return done;
      if (
        films.some(
          (f) =>
            mine.some((d) => d.id === f.id) &&
            (f.status === "done" ||
              f.film?.decision === "approved" ||
              (f.consent && f.film))
        )
      )
        return done;
      if (shot)
        return { ...base, ...shot, stage: "shooting", href: shot.video };
      const list = await listOf(userId, draft.id, episode).catch(
        () => undefined
      );
      if (list?.status !== "ready")
        return {
          ...base,
          stage: !list || list.status === "failed" ? "list_failed" : "listing",
        };
      const wanted = list.items.filter(
        (i) => i.selected && imageMethod(i.method)
      );
      const made = await imagesMade(userId, wanted);
      const missing = wanted.filter((i) => !made.has(i.id)).map((i) => i.name);
      return { ...base, stage: missing.length ? "images" : "ready", missing };
    })
  );
}

/** 没点名第几集时做哪一集：按顺序第一集还没做到这个终点的。 */
export function currentEpisode(
  progress: EpisodeProgress[],
  through: DirectorGoal["through"]
) {
  const reached: Record<DirectorGoal["through"], EpisodeStage[]> = {
    storyboard: [
      "listing",
      "list_failed",
      "images",
      "ready",
      "shooting",
      "done",
    ],
    images: ["ready", "shooting", "done"],
    film: ["done"],
  };
  return (
    progress.find((e) => !reached[through].includes(e.stage))?.episode ??
    (progress.length ? undefined : 1)
  );
}

const button = (
  label: string,
  hint: string,
  message: string
): AgentWritingOption => ({ label, hint, message });

/** 目标正在做或等作者同意时，进度卡说目标的事。 */
function goalNotice(goal: DirectorGoal, notice?: string): AgentWritingNotice {
  const { quote } = goal;
  if (quote)
    return {
      stage: "script",
      quote: true,
      title:
        quote.stage === "refs"
          ? `等你确认第 ${quote.episode} 集参考图`
          : quote.episode || goalName(goal)
            ? `等你确认${quote.episode ? `第 ${quote.episode} 集` : goalName(goal)}的花费`
            : "等你确认花费",
      text: "明细在对话的报价里。同意之前不扣积分。",
      options: [
        ...quote.amounts.map((limit, i) =>
          button(
            quote.stage === "refs"
              ? "使用这些参考图"
              : `同意，上限 ${limit} 积分`,
            quote.stage === "refs"
              ? "设为主图并关联到镜头，不花积分。"
              : i
                ? "只够一次成功，不含重做。"
                : "含每项重做一次的余量，超出会先问你。",
            approvalMessage(quote.episode, quote.stage, limit)
          )
        ),
        quote.stage === "all"
          ? button("先不扣积分", "只做到分镜和素材清单。", declineSpending)
          : button("先不做", "停在这里，已有内容都保留。", stopSpending),
      ],
    };
  const name = goalName(goal);
  if (goal.waiting)
    return {
      stage: "script",
      title: `${name || "本剧"}等你处理一步`,
      text: notice ?? "请看上面的说明，处理好后我会自动接着做。",
      options: [button("先停在这里", "已有内容都保留。", stopSpending)],
    };
  return {
    stage: "script",
    title: goal.step
      ? `正在做第 ${goal.step.episode} 集分镜`
      : `正在把${name || "本剧"}做到${{ storyboard: "分镜", images: "参考图", film: "成片" }[goal.through]}`,
    text: "可以关闭页面，做完或需要你决定时会在这里告诉你。",
    running: true,
  };
}

/**
 * 有分镜以后，进度卡只按产物给下一步，不再提示终审和拆分镜。
 * rest 为真表示正文还没全部写完，这里的按钮列在写作按钮后面。
 */
export function productionNotice(
  progress: EpisodeProgress[],
  total: number,
  goal?: DirectorGoal,
  notice?: string
): (AgentWritingNotice & { rest: boolean }) | undefined {
  const rest =
    progress.length < total || progress.some((e) => e.stage === "script");
  const boarded = progress.filter(
    (e) => !["script", "storyboard"].includes(e.stage)
  );
  if (goal && progress.some((e) => e.stage !== "script"))
    return { ...goalNotice(goal, notice), rest };
  if (!boarded.length) return;
  const now = boarded.find((e) => e.stage !== "done");
  if (!now) {
    const last = boarded.at(-1)!;
    const next = progress.find(
      (e) => e.episode > last.episode && e.stage === "storyboard"
    );
    return {
      rest,
      stage: "script",
      title: `第 ${last.episode} 集已做完`,
      text: next ? "看过成片后，可以接着做下一集。" : "成片可以观看和下载。",
      options: next
        ? [
            button(
              `接着做第 ${next.episode} 集`,
              "先拆分镜，只用文字模型。",
              stepMessage("storyboard", next.episode)
            ),
          ]
        : [
            {
              label: "查看成片",
              hint: "可以观看、下载，也能接着剪。",
              href: last.href ?? "/video-edit",
            },
          ],
    };
  }
  const n = now.episode;
  const film = button(
    `把第 ${n} 集做到成片`,
    "先报总价，你同意后才扣积分。",
    stepMessage("film", n)
  );
  const view: AgentWritingOption = {
    label: `看第 ${n} 集分镜`,
    hint: "可以逐镜修改。",
    href: now.href,
  };
  const later = progress.find((e) => e.stage === "storyboard");
  const more = later
    ? [
        button(
          `拆第 ${later.episode} 集分镜`,
          "只用文字模型。",
          stepMessage("storyboard", later.episode)
        ),
      ]
    : [];
  const card = (
    title: string,
    text: string,
    options: AgentWritingOption[],
    running?: true
  ) => ({
    rest,
    stage: "script" as const,
    title,
    text,
    options,
    ...(running && { running }),
  });
  switch (now.stage) {
    case "listing":
      return card(`第 ${n} 集分镜已完成`, "正在整理要用哪些参考图。", [
        button(
          "出参考图，先报价",
          "清单整理好后自动报价，同意后才出图。",
          stepMessage("images", n)
        ),
        view,
        ...more,
      ]);
    case "list_failed":
      return card(
        `第 ${n} 集分镜已完成，素材清单没有整理好`,
        "可以重新整理，或打开分镜页的素材清单更新。",
        [
          button(
            "重新整理并报价",
            "用 1 次文字调用，同意后才出图。",
            stepMessage("images", n)
          ),
          view,
          ...more,
        ]
      );
    case "images":
      return card(
        `第 ${n} 集分镜已完成，下一步是参考图`,
        `还缺 ${now.missing!.length} 张：${now.missing!.slice(0, 8).join("、")}${now.missing!.length > 8 ? "等" : ""}。`,
        [
          button(
            "出参考图，先报价",
            "报价不扣积分，同意后才出图。",
            stepMessage("images", n)
          ),
          film,
          view,
          ...more,
        ]
      );
    case "ready":
      return card(
        `第 ${n} 集参考图已备齐`,
        "可以开始拍了。先拍最难的一场，检查没问题再拍其余片段。",
        [film, view, ...more]
      );
    default:
      return card(`第 ${n} 集正在拍摄和审片`, "已拍好的片段在画板里。", [
        { label: "打开视频画板", hint: "查看片段和制作进度。", href: now.href },
        button(
          `把第 ${n} 集做到成片`,
          "沿用已拍好的片段，接着往下做。",
          stepMessage("film", n)
        ),
        ...more,
      ]);
  }
}

/** 正文都已定稿、还没有分镜时的下一步。 */
export function storyboardNotice(
  progress: EpisodeProgress[]
): NonNullable<AgentWritingNotice["production"]> | undefined {
  const next = progress.find((e) => e.stage === "storyboard");
  if (!next) return;
  const n = next.episode;
  return {
    title: "剧本已定稿，下一步是分镜",
    text: "把每一场拆成镜头，写清画面、台词和时长。",
    options: [
      button(
        `拆第 ${n} 集分镜`,
        "只用文字模型。",
        stepMessage("storyboard", n)
      ),
      button(
        `把第 ${n} 集做到成片`,
        "先报总价，你同意后才扣积分。",
        stepMessage("film", n)
      ),
    ],
  };
}

/** “各集进度”，没写的集也列出来（文档 F0.12）。 */
export function episodeRows(
  progress: EpisodeProgress[],
  draft: WritingSnapshot
): AgentWritingNotice["episodes"] {
  return draft.units.map(({ key, order, title }) => {
    const now = progress.find((e) => e.episode === order);
    const stage = now?.stage ?? "script";
    return {
      episode: order,
      title,
      stage,
      ...(now && { written: true }),
      ...(now &&
        stage === "script" && {
          scriptReview: episodeScriptReview(draft, key, now.revisionId),
        }),
      href:
        stage === "script"
          ? `/screenplays/${encodeURIComponent(draft.id)}?stage=${now ? "review" : "script"}&unit=${encodeURIComponent(key)}`
          : now!.href!,
      ...(now?.missing?.length && { missing: now.missing.length }),
      ...(now?.film && { film: now.film }),
      ...(now?.video && { video: now.video, projectId: now.projectId }),
    };
  });
}

/** 页面进度线用的当前一集：先看做到一半的，再看下一集，都做完时看最后一集。 */
export function episodeWork(
  progress: EpisodeProgress[],
  total: number
): AgentWritingNotice["work"] {
  const now =
    progress.find((e) => !["script", "storyboard", "done"].includes(e.stage)) ??
    progress.find((e) => e.stage !== "done") ??
    progress.at(-1);
  return now && { total, ...pick(now) };
}
const pick = ({ episode, stage, missing }: EpisodeProgress) => ({
  episode,
  stage,
  ...(missing && { missing }),
});

export async function productionStep(
  userId: string,
  runId: string,
  draft: WritingSnapshot
) {
  const progress = await episodeProgress(userId, draft);
  if (!progress.length) return;
  const { goal, notice } = (await available())
    ? await readRecord(prisma, userId, directorId(userId, runId))
    : {};
  return {
    work: episodeWork(progress, draft.units.length),
    episodes: episodeRows(progress, draft),
    making: !!goal,
    next: productionNotice(progress, draft.units.length, goal, notice),
    start: storyboardNotice(progress),
  };
}
