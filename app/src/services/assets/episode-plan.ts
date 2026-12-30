import type { CreationRun } from "@/lib/creation-agent";
import { prisma } from "@/lib/prisma";
import {
  imageMethod,
  treatments,
  pendingSource,
  type EpisodeItem,
  type Basis,
} from "@/lib/assets/episode-list";
import { readEpisodeSource, SourceConflict } from "./episode-source";
import {
  changeList,
  episodeList,
  judgeEpisode,
  type Choice,
} from "./episode-list";

export type PlanAction = {
  action: "judge" | "explain" | "include" | "exclude";
  episode?: number;
  name?: string;
  kind?: Choice["kind"];
};
export async function episodePlan(
  userId: string,
  run: CreationRun,
  request?: PlanAction,
  projects?: string[]
) {
  const workspaceId = run.writingWorkspaceId ?? run.result?.screenplayId;
  if (!workspaceId) throw new SourceConflict();
  const units = await prisma.writingUnit.findMany({
    where: {
      workspaceId,
      workspace: { userId, deletedAt: null, version: run.writingVersion },
      order: request?.episode,
    },
    orderBy: { order: "asc" },
  });
  if (!units.length) throw new SourceConflict();
  const sources: Basis[] = [],
    decisions: EpisodeItem[] = [],
    lines: string[] = [];
  let ready = true;
  const editing =
    request?.action === "include" || request?.action === "exclude";
  if (editing && (units.length !== 1 || !request.name))
    return {
      decisions,
      selectedAssetIds: [],
      sources,
      summary: "请指定要调整的集数和资产名称。",
      ready: false,
    };
  if (projects && projects.length !== run.result?.episodes.length)
    throw new SourceConflict();
  const artifacts = await prisma.writingArtifact.findMany({
    where: { workspaceId, kind: "script" },
    select: { unitKey: true, currentRevision: { select: { text: true } } },
  });
  for (const unit of units) {
    if (
      !artifacts.some(
        (a) => a.unitKey === unit.key && a.currentRevision?.text.trim()
      )
    ) {
      lines.push("已跳过第" + unit.order + "集，正文尚未写完。");
      continue;
    }
    const d = await readEpisodeSource(userId, workspaceId, unit.order);
    if (projects) {
      const project = projects[unit.order - 1];
      if (!project) throw new SourceConflict();
      const { assertSeriesSource } = await import("../creation-series-source");
      await assertSeriesSource(
        userId,
        run,
        unit.order,
        project,
        d.source.revisionId
      );
    }
    sources.push(d.source);
    let list = await episodeList(userId, d);
    if (
      request?.action === "judge" &&
      (list.status === "pending" || list.status === "failed")
    )
      list = await judgeEpisode(userId, d, undefined, list.status === "failed");
    const current = await readEpisodeSource(userId, workspaceId, unit.order);
    if (
      current.source.boardId !== d.source.boardId ||
      current.source.digest !== d.source.digest
    )
      throw new SourceConflict();
    if (editing && request?.name) {
      const matches = list.items.filter(
        (i) =>
          i.name === request.name && (!request.kind || request.kind === i.kind)
      );
      const kind = matches.length === 1 ? matches[0].kind : request.kind;
      if (!kind)
        return {
          decisions,
          selectedAssetIds: [],
          sources,
          summary: "请说明要调整的是人物、场景还是道具。",
          ready: false,
        };
      list = await changeList(userId, workspaceId, unit.order, list.version, {
        name: request.name,
        kind,
        method: request.action === "include" ? "image" : "describe",
      });
    }
    const label =
      "第" +
      unit.order +
      "集 · 正文 v" +
      d.source.revisionNumber +
      (d.source.boardId ? " · 分镜 v" + d.source.version : " · 仅正文");
    lines.push(label);
    if (list.rejected)
      lines.push("已去掉 " + list.rejected + " 项无法核对的引文或判断。");
    if (list.status !== "ready") {
      ready = false;
      lines.push(
        list.error ??
          (list.status === "processing"
            ? "正在核对逐镜证据。"
            : "清单待更新。请在资产清单选择「更新本集清单」。")
      );
    }
    for (const item of list.items) {
      decisions.push(item);
      if (request?.name && item.name !== request.name) continue;
      lines.push(
        item.name +
          " · " +
          treatments[item.method] +
          "，" +
          item.reason +
          " " +
          item.appearances
            .slice(0, 3)
            .map(
              (a) => (list.labels?.[a.shot] ?? "原文") + "「" + a.quote + "」"
            )
            .join(" ")
      );
    }
    if (request?.name && !list.items.some((i) => i.name === request.name)) {
      const evidence = d.shots.find((s) => s.visible.includes(request.name!));
      lines.push(
        evidence
          ? "「" +
              request.name +
              "」在 " +
              evidence.label +
              " 有画面依据，当前清单没有该项的判断。可指定加入。"
          : "没有找到「" + request.name + "」的对应画面原句，不能据此建议出图。"
      );
    }
  }
  ready &&= sources.length > 0;
  return {
    decisions,
    selectedAssetIds: ready
      ? [
          ...new Set(
            decisions.flatMap((i) =>
              i.assetId && imageMethod(i.method) ? [i.assetId] : []
            )
          ),
        ]
      : [],
    sources,
    summary: lines.join("\n"),
    ready,
  };
}
export const pendingPlan = {
  decisions: [],
  selectedAssetIds: [],
  summary: pendingSource,
  ready: false,
};
