import type { CreationRun } from "@/lib/creation-agent";
import { prisma } from "@/lib/prisma";
import {
  imageMethod,
  treatments,
  pendingSource,
  type EpisodeItem,
  type Basis,
} from "@/lib/assets/episode-list";
import {
  episodeFamily,
  readEpisodeSource,
  SourceConflict,
  type Db,
} from "./episode-source";
import { listSummary, sideConflicts } from "@/lib/assets/list-summary";
import { oneSideMessage, stepMessage } from "@/lib/episode-steps";
import { creationAssetScope } from "../director/asset-scope";
import {
  changeList,
  episodeList,
  judgeEpisode,
  type Choice,
} from "./episode-list";

const imagesLabel = "出参考图，先报价";
export type PlanAction = {
  action: "judge" | "explain" | "include" | "exclude";
  episode?: number;
  name?: string;
  kind?: Choice["kind"];
};
export type EpisodeQuoteSource = Basis & {
  listVersion: string;
  imageAssetIds: string[];
  productionProjectId?: string;
};

function sameSource(a: Basis, b: Basis) {
  return (
    a.revisionId === b.revisionId &&
    a.boardId === b.boardId &&
    a.digest === b.digest
  );
}

// 在确认任务的事务内只复核本张图涉及的集，不重新跑全剧判断或调用模型。
export async function assertAssetQuote(
  tx: Db,
  userId: string,
  run: CreationRun,
  assetId: string,
  sources: EpisodeQuoteSource[]
) {
  const workspaceId = run.writingWorkspaceId ?? run.result?.screenplayId;
  const relevant = sources.filter((s) => s.imageAssetIds.includes(assetId));
  const changed = "正文、分镜、素材选择或作品归属已变化，请重新核价。";
  if (
    !workspaceId ||
    !relevant.length ||
    relevant.some((s) => s.workspaceId !== workspaceId)
  )
    throw Error(changed);
  const { lockWritingWorkspace } = await import("../screenplay/store");
  const workspace = await lockWritingWorkspace(tx, userId, workspaceId);
  const projects = relevant.flatMap((s) => s.productionProjectId ?? []);
  if (
    (run.writingVersion !== undefined &&
      workspace.version !== run.writingVersion) ||
    (projects.length &&
      (await tx.project.count({
        where: { userId, id: { in: projects } },
      })) !== projects.length) ||
    !(await tx.libraryAsset.findFirst({
      where: { ...creationAssetScope(userId, run), id: assetId },
      select: { id: true },
    }))
  )
    throw Error(changed);
  for (const expected of relevant) {
    const family = episodeFamily(userId, workspaceId, expected.episode);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${family},0))`;
    const source = await readEpisodeSource(
      userId,
      workspaceId,
      expected.episode,
      tx
    );
    if (!sameSource(expected, source.source)) throw Error(changed);
    const list = await episodeList(userId, source, tx);
    if (
      list.status !== "ready" ||
      list.version !== expected.listVersion ||
      !list.items.some((i) => i.assetId === assetId && imageMethod(i.method))
    )
      throw Error(changed);
  }
}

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
  const sources: EpisodeQuoteSource[] = [],
    decisions: EpisodeItem[] = [],
    lines: string[] = [],
    suggestions: { label: string; message: string }[] = [];
  let ready = true;
  const editing =
    request?.action === "include" || request?.action === "exclude";
  if (editing && (units.length !== 1 || !request.name))
    return {
      decisions,
      selectedAssetIds: [],
      sources,
      summary: "请指定要调整的集数和素材名称。",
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
    let list = await episodeList(userId, d);
    if (
      request?.action === "judge" &&
      (list.status === "pending" || list.status === "failed")
    )
      list = await judgeEpisode(userId, d, undefined, list.status === "failed");
    const current = await readEpisodeSource(userId, workspaceId, unit.order);
    if (!sameSource(d.source, current.source)) throw new SourceConflict();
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
    sources.push({
      ...d.source,
      listVersion: list.version,
      imageAssetIds: list.items.flatMap((i) =>
        i.assetId && imageMethod(i.method) ? [i.assetId] : []
      ),
      productionProjectId: projects?.[unit.order - 1],
    });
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
            : "清单待更新。请在素材清单选择「更新本集清单」。")
      );
    }
    if (!request?.name && list.items.length) {
      lines.push(...listSummary(list.items));
      for (const { name, sides } of sideConflicts(list.items, d.shots)) {
        lines.push(
          `「${name}」在不同镜头里左右不一致：${sides.map((s) => `${s.shots.slice(0, 4).join("、")}${s.shots.length > 4 ? "等" : ""}写${s.side}`).join("，")}。建议统一，免得画面穿帮。`
        );
        suggestions.push(
          ...sides.map((s) => ({
            label: `${name}统一成${s.side}`,
            message: oneSideMessage(unit.order, name, s.side),
          }))
        );
      }
      if (
        list.status === "ready" &&
        d.source.boardId &&
        list.items.some(
          (i) => i.selected && imageMethod(i.method) && !i.mediaId
        ) &&
        !suggestions.some((s) => s.label === imagesLabel)
      )
        suggestions.unshift({
          label: imagesLabel,
          message: stepMessage("images", unit.order),
        });
    }
    for (const item of list.items) {
      decisions.push(item);
      // 单问某一项时才给逐镜依据，其余只写分组结论。
      if (item.name !== request?.name) continue;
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
    ...(suggestions.length && { suggestions }),
  };
}
export const pendingPlan = {
  decisions: [],
  selectedAssetIds: [],
  summary: pendingSource,
  ready: false,
};
