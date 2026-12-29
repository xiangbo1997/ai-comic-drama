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
  request?: PlanAction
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
  for (const unit of units) {
    const d = await readEpisodeSource(userId, workspaceId, unit.order);
    sources.push(d.source);
    let list =
      request?.action === "judge"
        ? await judgeEpisode(userId, d)
        : await episodeList(userId, d);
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
            .map((a) => a.shot + "「" + a.quote + "」")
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
              evidence.key +
              " 有画面依据，当前清单没有该项的判断。可指定加入。"
          : "没有找到「" + request.name + "」的对应画面原句，不能据此建议出图。"
      );
    }
  }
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
