import { clipWithin } from "@/lib/segment-planning";
import { readVideoClipLimit } from "./storyboard/clip-limit";
import type { CreationRun } from "@/lib/creation-agent";
import type {
  CreationIntent,
  CreationReceipt,
} from "@/lib/creation-conversation";
import type { StoryboardRequest } from "./creation-storyboard-director";
import { prisma } from "@/lib/prisma";
import { timedDocumentSchema } from "@/lib/timed-storyboard";
import { performCreationCommand } from "./creation-conversation-production";
import { directEpisodeVideo } from "./creation-episode-video";
import { readDirectorRuns, controlDirectorRun } from "./director-run-store";

type Context = {
  userId: string;
  requestId: string;
  run: CreationRun;
  intent: CreationIntent;
  request: StoryboardRequest;
  progress: (activity: string, tool: string) => Promise<void>;
};

// 只组合已明确委托的工作。核价、选择偏好和确认已有报价都不能新建分镜。
export async function prepareEpisode(input: Context): Promise<CreationReceipt> {
  const { userId, run, intent, requestId, request, progress } = input;
  const episode =
    intent.episode ?? (run.brief.episodeCount === 1 ? 1 : undefined);
  let prepared: CreationReceipt | undefined;
  if (
    episode &&
    episode <= run.brief.episodeCount &&
    intent.command === "video" &&
    intent.wholeEpisode &&
    intent.prepareStoryboard &&
    !intent.previewOnly &&
    !intent.episodeVideoHash &&
    !intent.episodeAssetHash &&
    intent.budget === undefined &&
    run.workflow === "screenplay" &&
    run.writingWorkspaceId &&
    run.writingVersion != null
  ) {
    await progress("正在核对本集正文和已保存分镜…", "read_storyboard");
    const script = await prisma.writingArtifact.findFirst({
      where: {
        workspaceId: run.writingWorkspaceId,
        workspace: { userId, deletedAt: null, version: run.writingVersion },
        kind: "script",
        unitKey: "episode-" + episode,
        stale: false,
      },
      select: { currentRevisionId: true },
    });
    const sourceId = script?.currentRevisionId;
    if (!sourceId)
      return {
        text: "没有与当前作品版本匹配的正文，请核对本集终审稿。未提交视频。",
      };
    const scope = "standalone:script-" + sourceId;
    const latest = () =>
      prisma.timedStoryboardRevision.findFirst({
        where: { userId, scope },
        orderBy: { version: "desc" },
      });
    const prior = await latest();
    const doc = prior && timedDocumentSchema.parse(prior.document);
    if (!doc?.boards.length) {
      await progress("正在按终审稿设计本集分镜，保留已有版本…", "storyboard");
      prepared = await performCreationCommand(
        userId,
        run,
        { command: "storyboard", episode },
        requestId,
        {
          ...request,
          sourceId,
          askLimit: true,
          clipSec:
            doc?.options.skill === "seedance_15"
              ? 15
              : clipWithin(
                  await readVideoClipLimit(userId),
                  request.projectLimit ?? doc?.options.clipSec
                ),
          progress: (activity) => progress(activity, "storyboard"),
        }
      );
      if (
        prepared.clipQuestion ||
        prepared.questions ||
        prepared.pending ||
        !prepared.href
      )
        return prepared;
      const stored = await latest();
      const board = stored && timedDocumentSchema.parse(stored.document);
      if (
        !board?.boards.some(
          (b) =>
            b.episodeId === String(episode) &&
            b.scenes.some((s) => s.segments.length)
        ) ||
        board.screenplay?.revisionId !== sourceId
      )
        return prepared;
      await progress(
        "分镜已保存，正在核对定妆、场景和整集报价…",
        "read_assets"
      );
    }
  }
  const next = await directEpisodeVideo(userId, run, intent, requestId);
  return prepared ? { ...next, text: prepared.text + "\n" + next.text } : next;
}

export type DeliveryContext = {
  sessionId?: string;
  runId?: string;
  receipt?: CreationReceipt;
};
export async function followConversationDelivery(
  userId: string,
  runId: string,
  sessionId: string | undefined,
  history: DeliveryContext[],
  episode: number | undefined,
  stop: boolean
): Promise<CreationReceipt | undefined> {
  const ids = new Map<string, number>();
  for (const item of history) {
    const r = item.receipt;
    if (
      item.sessionId !== sessionId ||
      item.runId !== runId ||
      !r?.deliveryId ||
      !r.episodeBoard ||
      (episode && r.episodeBoard.episode !== episode)
    )
      continue;
    ids.set(r.deliveryId, r.episodeBoard.episode);
  }
  if (!ids.size) return;
  const runs = await readDirectorRuns(userId, [...ids.keys()]);
  const active = runs.filter((r) => r.active);
  const relevant = active.length ? active : stop ? [] : runs;
  if (!relevant.length) return;
  if (relevant.length > 1)
    return {
      text: "本会话有多个交付任务。请从对应集的导演跟进卡查看或暂停，本轮未改变任务。",
    };
  const current = relevant[0];
  if (stop) {
    const paused = await controlDirectorRun(
      userId,
      current.id,
      current.sequence,
      "pause"
    );
    return {
      text: paused
        ? "已暂停第 " +
          ids.get(current.id) +
          " 集后续采用、重拍和合成。已提交订单继续对账，可在原进度卡恢复。"
        : "进度已变化，请核对最新回执后再暂停。",
    };
  }
  return {
    text:
      "第 " +
      ids.get(current.id) +
      " 集已生成 " +
      current.completed +
      "/" +
      current.total +
      " 段，已确认 " +
      current.approved +
      " 段。" +
      current.message,
    ...(current.download && { href: current.download }),
  };
}
