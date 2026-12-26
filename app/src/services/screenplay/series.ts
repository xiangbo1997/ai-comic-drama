import type {
  ScreenplaySeries,
  ScreenplaySeriesAction,
} from "@/lib/screenplay/series";
import { prisma } from "@/lib/prisma";
import type { CreationBrief, CreationRun } from "@/lib/creation-agent";
import type { CreationReceipt } from "@/lib/creation-conversation";
import type { WritingSettings } from "@/lib/screenplay/types";
import { currentReview } from "@/lib/screenplay/contracts";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import { parseTraditionalScript } from "@/lib/timed-storyboard";
import {
  chooseContinuityAssets,
  type ContinuityShot,
} from "@/lib/assets/importance";
import { readCreationRun } from "../creation-agent";
import { performSeriesCommand, readSeriesReceipt } from "../creation-series";
import { handoffWritingUnit } from "./handoff";
import { personalStoryboardReferences } from "./storyboard-references";
import {
  lockWritingWorkspace,
  snapshotWritingWorkspace,
  writingJson,
  WritingStoreError,
  type WritingTransaction,
} from "./store";

type Workspace = {
  id: string;
  operationId: string;
  title: string;
  version: number;
  settings: unknown;
};

async function getWorkspace(userId: string, id: string) {
  const workspace = await prisma.writingWorkspace.findFirst({
    where: { userId, id, deletedAt: null },
    select: {
      id: true,
      operationId: true,
      version: true,
      title: true,
      settings: true,
    },
  });
  if (!workspace) throw new WritingStoreError("找不到剧本工作区", 404);
  return workspace;
}

async function linkedTask(
  db: WritingTransaction,
  userId: string,
  workspace: Workspace
) {
  const direct = workspace.operationId.startsWith("creation:");
  const task = await db.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      ...(direct && { id: workspace.operationId.slice("creation:".length) }),
      AND: [
        { input: { path: ["kind"], equals: "creation_agent" } },
        { input: { path: ["userId"], equals: userId } },
        ...(direct
          ? []
          : [{ input: { path: ["screenplaySource"], equals: workspace.id } }]),
      ],
    },
    select: { id: true, input: true },
  });
  if (direct && !task)
    throw new WritingStoreError("原创作任务不存在，请先核对剧本来源。");
  if (!task) return null;
  const input = task.input as { conversationThread?: string };
  return { id: task.id, thread: input.conversationThread ?? task.id, direct };
}

function summary(
  workspace: Workspace,
  task: Awaited<ReturnType<typeof linkedTask>>,
  receipt?: CreationReceipt
): ScreenplaySeries {
  const spec = (workspace.settings as WritingSettings).specification;
  if (spec.medium !== "short_drama")
    throw new WritingStoreError("请选择短剧作品制作全剧成片。");
  return {
    title: workspace.title,
    version: workspace.version,
    episodeCount: spec.episodeCount,
    runId: task?.id,
    thread: task?.thread,
    receipt,
  };
}

export async function readScreenplaySeries(userId: string, id: string) {
  const workspace = await getWorkspace(userId, id);
  const task = await linkedTask(prisma, userId, workspace);
  return summary(
    workspace,
    task,
    task ? await readSeriesReceipt(userId, task.id) : undefined
  );
}

// 手工剧本只在核对计划时交接。首次创建的关联供对话和界面共同使用，旧稿与手工项目保留。
async function prepareRun(
  userId: string,
  id: string,
  input: Extract<ScreenplaySeriesAction, { expectedVersion: number }>
) {
  return prisma.$transaction(
    async (tx) => {
      const workspace = await lockWritingWorkspace(tx, userId, id);
      if (workspace.version !== input.expectedVersion)
        throw new WritingStoreError("剧本已有更新，请刷新后核对新版。");
      const task = await linkedTask(tx, userId, workspace);
      if (task?.direct) return { workspace, task };
      if (task) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"series:" + userId + ":" + task.id},0))`;
        const last = (await readSeriesReceipt(userId, task.id, tx))?.series;
        if (
          last &&
          (input.action !== "resume" ||
            input.seriesId !== last.id ||
            !["stopped", "failed", "blocked", "completed"].includes(
              last.status
            ))
        )
          return { workspace, task };
      } else if (input.action !== "plan") {
        throw new WritingStoreError("全剧计划已变化，请刷新后核对。");
      }
      const snapshot = await snapshotWritingWorkspace(tx, userId, id);
      const settings = snapshot.settings;
      const spec = settings.specification;
      if (spec.medium !== "short_drama")
        throw new WritingStoreError("请选择短剧作品制作全剧成片。");
      if (settings.aspectRatio === "1:1")
        throw new WritingStoreError(
          "全剧视频支持 9:16 或 16:9，请先在剧本设置选择画幅。"
        );
      if (snapshot.activeJob || workspace.status === "running")
        throw new WritingStoreError(
          "剧本仍在后台处理，请完成后刷新，再核对计划。"
        );
      const episodes: NonNullable<CreationRun["result"]>["episodes"] = [];
      const props = new Set<string>();
      const shots: ContinuityShot[] = [];
      let seriesId: string | undefined;
      for (let episode = 1; episode <= spec.episodeCount; episode++) {
        const key = "episode-" + episode;
        const unit = snapshot.units.find(
          (unit) =>
            unit.key === key &&
            unit.order === episode &&
            unit.unitType === "episode"
        );
        const script = snapshot.artifacts.find(
          (a) => a.unitKey === key && a.kind === "script"
        );
        const label = "第 " + episode + " 集";
        if (!unit || !script?.revisionId || !script.text.trim())
          throw new WritingStoreError(
            label + "没有已保存的正文，请先补齐剧本。"
          );
        if (script.locked)
          throw new WritingStoreError(
            label + "正文已锁定，请先在剧本撰写中核对。"
          );
        if (!script.confirmed || !currentReview(script))
          throw new WritingStoreError(
            label + "请先在剧本撰写中核对结构、审核并确认当前正文。"
          );
        const source = screenplayStoryboardBlock(
          episode,
          unit.title,
          script.text
        );
        for (const parsed of parseTraditionalScript(source).episodes) {
          for (const scene of parsed.scenes) {
            for (const prop of scene.props) props.add(prop);
            for (const line of scene.lines)
              if (line.kind === "action") shots.push({ text: line.text });
          }
        }
        const { projectId } = await handoffWritingUnit(
          userId,
          id,
          {
            unitKey: key,
            revisionId: script.revisionId,
            expectedVersion: snapshot.version,
          },
          { tx, snapshot }
        );
        const project =
          projectId &&
          (await tx.project.findFirst({
            where: {
              id: projectId,
              userId,
              episodeNumber: episode,
              series: { userId },
            },
            select: {
              id: true,
              seriesId: true,
              _count: { select: { scenes: true, characters: true } },
            },
          }));
        if (
          !project ||
          !project.seriesId ||
          (seriesId && project.seriesId !== seriesId)
        )
          throw new WritingStoreError(
            label + "交接项目与剧集不匹配，请先核对关联项目。"
          );
        seriesId = project.seriesId;
        episodes.push({
          projectId: project.id,
          title: unit.title,
          sceneCount: project._count.scenes,
          assetCount: project._count.characters,
        });
      }
      // 复用手工分镜绑定规则，仅接入唯一同名已审主图；全剧规划再按镜头动作筛选重要道具。
      const requested = chooseContinuityAssets(
        [...props].map((name) => ({ kind: "prop" as const, name })),
        shots
      );
      const matches = requested.length
        ? await personalStoryboardReferences(
            userId,
            [
              {
                sceneId: id,
                requested,
              },
            ],
            tx,
            "bind"
          )
        : [];
      const assetIds = [
        ...new Set(
          matches.flatMap(({ entries }) =>
            entries.flatMap((entry) =>
              "assetId" in entry && entry.assetId ? [entry.assetId] : []
            )
          )
        ),
      ].sort();
      const brief: CreationBrief = {
        title: workspace.title,
        requirements:
          settings.requirements.trim().length >= 10
            ? settings.requirements.slice(0, 30_000)
            : "根据剧本工作区已审核确认的当前正文制作全剧。",
        style: settings.style,
        aspectRatio: settings.aspectRatio,
        audience: settings.tags.join("、").slice(0, 100) || "短剧观众",
        episodeCount: spec.episodeCount,
        seconds: spec.targetEpisodeSeconds,
        ...(spec.secondsRange && { secondsRange: spec.secondsRange }),
      };
      const output = writingJson({
        status: "ready",
        brief,
        configId: settings.configId,
        modelId: settings.modelId,
        writingWorkspaceId: id,
        result: {
          screenplayId: id,
          storyboardId: "screenplay:" + id,
          seriesId,
          assetIds,
          episodes,
        },
      });
      const saved = task
        ? await tx.generationTask.update({
            where: { id: task.id },
            data: { output },
            select: { id: true },
          })
        : await tx.generationTask.create({
            data: {
              type: "SCRIPT_PARSE",
              status: "COMPLETED",
              input: { kind: "creation_agent", userId, screenplaySource: id },
              output,
              completedAt: new Date(),
            },
            select: { id: true },
          });
      return {
        workspace,
        task: { id: saved.id, thread: saved.id, direct: false },
      };
    },
    { timeout: 45_000 }
  );
}

export async function controlScreenplaySeries(
  userId: string,
  id: string,
  input: ScreenplaySeriesAction
) {
  const { workspace, task } =
    "expectedVersion" in input
      ? await prepareRun(userId, id, input)
      : await getWorkspace(userId, id).then(async (workspace) => ({
          workspace,
          task: await linkedTask(prisma, userId, workspace),
        }));
  if (!task) throw new WritingStoreError("请先核对全剧制作计划。");
  const run = await readCreationRun(userId, task.id);
  if (
    !run ||
    (run.writingWorkspaceId ?? run.result?.screenplayId) !== workspace.id
  )
    throw new WritingStoreError("制作项目和剧本来源不一致，请先核对作品。");
  const receipt = await performSeriesCommand(userId, run, {
    command: "series",
    seriesAction: input.action,
    ...("seriesId" in input && { seriesId: input.seriesId }),
    ...("budget" in input && { budget: input.budget }),
  });
  if (!receipt.series) throw new WritingStoreError(receipt.text);
  return summary(workspace, task, receipt);
}
