import { creationAssetScope } from "./asset-scope";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import type { CreationRun } from "@/lib/creation-agent";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import {
  currentReview,
  hasCurrentFinalReview,
  writingProgress,
} from "@/lib/screenplay/contracts";
import { parseTraditionalScript } from "@/lib/timed-storyboard";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import {
  currentStage,
  stages,
  type Bible,
  type PlanStep,
  type ProductionState,
  type SceneIntent,
  type Stage,
} from "@/lib/director-production";
import { snapshotWritingWorkspace } from "../screenplay/store";
import { findEpisodeWorkbench } from "../episode-workbench";
import { writingHandoff } from "./tools/writing";
import { getShootingCapabilities } from "./tools/shooting";
import { recall, suggestExperience } from "./memory";
import {
  affectedBy,
  available,
  directorId,
  planSpec,
  readRecord,
  type Db,
  type Edge,
} from "./plan";

export function budgetOf(approved: number, charged: number, reserved: number) {
  const valid = [approved, charged, reserved].every(
    (n) => Number.isSafeInteger(n) && n >= 0
  );
  return {
    approved,
    charged,
    reserved,
    available: valid ? Math.max(0, approved - charged - reserved) : 0,
  };
}
export function scenesFor(w: WritingSnapshot, episode: number) {
  const unit = w.units.find((u) => u.order === episode);
  const script =
    unit &&
    w.artifacts.find((a) => a.kind === "script" && a.unitKey === unit.key);
  if (!script || !unit) return [];
  return parseTraditionalScript(
    screenplayStoryboardBlock(unit.order, unit.title, script.text)
  ).episodes.flatMap((e) => e.scenes);
}

type Delivery = {
  id: string;
  projectId: string;
  status: string;
  sequence: number;
  limit: number;
  spent: number;
  full: boolean;
  progress: string;
  total: number;
  approved: number;
  revision: string;
  download: boolean;
  accepted: boolean;
  timelineVersion: number | null;
};
export async function productionSnapshot(
  userId: string,
  run: CreationRun,
  writing?: WritingSnapshot,
  db: Db = prisma
) {
  const id = directorId(userId, run.id),
    storage = await available(db);
  const workspace = run.writingWorkspaceId ?? run.result?.screenplayId;
  const w =
    writing?.id === workspace
      ? writing
      : workspace
        ? await snapshotWritingWorkspace(db, userId, workspace)
        : undefined;
  const cp = storage
    ? await readRecord(db, userId, id)
    : {
        sequence: 0,
        mode: "standard" as const,
        job: undefined,
        notice: undefined,
        goal: undefined,
      };
  const scripts =
    w?.artifacts.filter((a) => a.kind === "script" && a.revisionId) ?? [];
  const complete =
    !!w && writingProgress(w).reviewComplete && hasCurrentFinalReview(w);
  const episodes = scripts
    .map((a) => {
      const episode =
        w!.units.find((u) => u.key === a.unitKey)?.order ??
        Number(a.unitKey.split("-").pop());
      return {
        episode,
        revisionId: a.revisionId,
        ready: complete && currentReview(a),
        confirmed: a.confirmed,
        scenes: scenesFor(w!, episode).length,
      };
    })
    .filter((e) => Number.isInteger(e.episode) && e.episode > 0)
    .sort((a, b) => a.episode - b.episode);
  const revisionIds = episodes.map((e) => e.revisionId);
  const [sources, assets, stored, cards] = await Promise.all([
    revisionIds.length
      ? db.timedStoryboardRevision.findMany({
          where: {
            userId,
            scope: { in: revisionIds.map((r) => "standalone:script-" + r) },
          },
          orderBy: [{ scope: "asc" }, { version: "desc" }],
          distinct: ["scope"],
          select: { scope: true, id: true, version: true },
        })
      : [],
    db.libraryAsset.findMany({
      where: creationAssetScope(userId, run),
      select: {
        id: true,
        currentRevisionId: true,
        plans: {
          where: { status: { in: ["QUEUED", "RUNNING", "UNKNOWN"] } },
          orderBy: { id: "asc" },
          select: { id: true, status: true },
        },
      },
      orderBy: { id: "asc" },
    }),
    storage
      ? db.$queryRaw<
          { content: Bible; source: string }[]
        >`SELECT content,source FROM "StoryBible" WHERE "directorRunId"=${id} ORDER BY version DESC LIMIT 1`
      : [],
    storage && revisionIds.length
      ? db.$queryRaw<
          { content: SceneIntent; revisionId: string }[]
        >`SELECT DISTINCT ON ("revisionId",scene) content,"revisionId" FROM "SceneIntent" WHERE "directorRunId"=${id} AND "revisionId"=ANY(${revisionIds}::text[]) ORDER BY "revisionId",scene,version DESC`
      : [],
  ]);
  const links = await Promise.all(
    sources.map(async (source) => {
      const episode = episodes.find(
        (e) => source.scope === "standalone:script-" + e.revisionId
      )!;
      return (
        await findEpisodeWorkbench(
          userId,
          source.id,
          String(episode.episode),
          db
        )
      )?.projectId;
    })
  );
  const ids = [
    ...new Set(
      [
        ...links,
        ...(run.result?.episodes.map((e) => e.projectId) ?? []),
      ].filter((x): x is string => !!x)
    ),
  ];
  const projects = ids.length
    ? await db.project.findMany({
        where: { userId, id: { in: ids } },
        select: { id: true, updatedAt: true },
        orderBy: { id: "asc" },
      })
    : [];
  const projectIds = projects.map((p) => p.id);
  const [variants, jobs, flows, orders, deliveries, cap] = await Promise.all([
    db.libraryAssetVariant.findMany({
      where: {
        userId,
        revisionId: { in: assets.map((a) => a.currentRevisionId) },
      },
      orderBy: { id: "asc" },
      select: {
        id: true,
        role: true,
        assetId: true,
        revisionId: true,
        selectedMediaId: true,
        selectionVersion: true,
      },
    }),
    db.generationTask.findMany({
      where: {
        projectId: { in: projectIds },
        status: { in: ["PENDING", "PROCESSING"] },
      },
      select: { id: true, type: true },
      orderBy: { id: "asc" },
    }),
    db.workflowRun.findMany({
      where: {
        userId,
        projectId: { in: projectIds },
        status: { in: ["PENDING", "RUNNING"] },
      },
      select: { id: true },
      orderBy: { id: "asc" },
    }),
    projectIds.length
      ? db.$queryRaw<
          {
            id: string;
            cardId: string;
            title: string | null;
            parentGroup: string | null;
            cut: number | null;
            projectId: string;
            status: string;
            version: number;
            refs: {
              assetId?: string;
              variantId?: string;
              mediaId?: string;
              revisionId?: string;
            }[];
          }[]
        >`
    SELECT g.id,g."cardId",g."projectId",c.status,g."cardVersion" AS version,g.snapshot->'card'->'references' AS refs
    ,g.snapshot#>>'{card,title}' AS title,parent."groupId" AS "parentGroup",timeline.version AS cut
    FROM "VideoBoardGeneration" g
    LEFT JOIN "VideoBoardCandidate" parent ON parent.id=g.snapshot->>'parentResultId'
    LEFT JOIN "VideoEditTimeline" timeline ON timeline."projectId"=g."projectId" AND EXISTS (
      SELECT FROM "VideoBoardCandidate" used WHERE used."groupId"=g.id AND timeline.clips @> jsonb_build_array(jsonb_build_object('resultId',used.id)))
    CROSS JOIN LATERAL (
    SELECT CASE WHEN bool_or(status='UNKNOWN') THEN 'UNKNOWN' WHEN bool_or(status IN ('WAITING','QUEUED','PROCESSING')) THEN 'PROCESSING'
    WHEN bool_or(status='COMPLETED') THEN 'COMPLETED' ELSE 'FAILED' END AS status FROM "VideoBoardCandidate" WHERE "groupId"=g.id) c WHERE g."userId"=${userId} AND g."projectId"=ANY(${projectIds}::text[]) ORDER BY g."createdAt" DESC,g.id`
      : [],
    projectIds.length
      ? db.$queryRaw<
          Delivery[]
        >`SELECT id,"projectId",status::text,(checkpoint->>'sequence')::int AS sequence,(budget->>'limit')::int AS "limit",
  (results->>'spent')::int AS spent,(plan->>'fullEpisode')::boolean AS full,results->>'status' AS progress,
  (results->>'total')::int AS total,(results->>'approved')::int AS approved,plan->>'revisionId' AS revision, COALESCE(results->>'download','')<>'' AS download,COALESCE(results->'film'->>'decision','')='approved' AS accepted
  ,(SELECT (t.input->>'videoEditVersion')::int FROM "GenerationTask" t WHERE t.id=r.checkpoint->>'exportTaskId' AND t."projectId"=r."projectId" AND t.type='EXPORT' AND t.status='COMPLETED') AS "timelineVersion"
  FROM "DirectorRun" r WHERE "userId"=${userId} AND "projectId"=ANY(${projectIds}::text[]) AND context->>'kind'='episode-delivery-v1' ORDER BY "createdAt" DESC,id`
      : [],
    projectIds.length
      ? getShootingCapabilities(userId, projectIds[0]).catch(() => undefined)
      : undefined,
  ]);
  const memories = storage ? await recall(userId, id, cap?.model, db) : [];
  const suggestion =
    storage && cap?.quality && cap.identity && cap.model
      ? await suggestExperience(db, userId, projectIds, cap.identity, cap.model)
      : undefined;
  const experience =
    suggestion &&
    !memories.some(
      (m) => m.scope === "experience" && m.source === suggestion.source
    )
      ? suggestion
      : undefined;
  const inFlight: ProductionState["inFlight"] = [];
  if (
    ["writing", "saving", "queued"].includes(run.status) ||
    run.status === "unknown"
  )
    inFlight.push({
      id: run.id,
      label: "写作任务",
      unknown: run.status === "unknown",
    });
  if (w?.activeJob)
    inFlight.push({ id: w.activeJob.id, label: "剧本撰写与审核" });
  if (w?.status === "unknown")
    inFlight.push({ id: w.id, label: "文字调用", unknown: true });
  for (const a of assets)
    for (const p of a.plans)
      inFlight.push({
        id: p.id,
        label: "生成定妆或场景图",
        unknown: p.status === "UNKNOWN",
      });
  for (const j of jobs)
    inFlight.push({
      id: j.id,
      label: j.type === "EXPORT" ? "合成成片" : "项目制作",
    });
  for (const f of flows) inFlight.push({ id: f.id, label: "自动工作流" });
  const edges: Edge[] = [],
    current = new Map<string, string>();
  for (const a of assets) current.set("asset:" + a.id, a.currentRevisionId);
  for (const v of variants)
    current.set("image:" + v.id, v.selectedMediaId ?? "");
  const seen = new Set<string>();
  const groups = new Map(orders.map((g) => [g.id, g]));
  const included = new Set<string>();
  const clip = (id: string) => "片段 " + id.slice(-8);
  // 同卡新拍不替代已剪入时间线的旧片。沿实际尾帧来源追溯，保留未引用的相邻镜头。
  for (const g of orders) {
    if (
      ["QUEUED", "PENDING", "PROCESSING", "RUNNING", "UNKNOWN"].includes(
        g.status
      )
    )
      inFlight.push({
        id: g.id,
        label: "拍摄片段",
        unknown: g.status === "UNKNOWN",
      });
    const key = g.projectId + "/" + g.cardId;
    if ((seen.has(key) && !g.cut) || g.status === "FAILED") continue;
    seen.add(key);
    let source: typeof g | undefined = g;
    while (
      source &&
      source.projectId === g.projectId &&
      !included.has(source.id)
    ) {
      included.add(source.id);
      source = source.parentGroup ? groups.get(source.parentGroup) : undefined;
    }
  }
  for (const g of orders) {
    if (!included.has(g.id)) continue;
    const target = "镜头 " + (g.title || g.cardId) + " · " + g.id.slice(-8);
    const parent = g.parentGroup ? groups.get(g.parentGroup) : undefined;
    if (parent?.projectId === g.projectId)
      edges.push({ source: clip(parent.id), version: parent.id, target });
    edges.push({
      source: target,
      version: String(g.version),
      target: clip(g.id),
    });
    if (g.cut) {
      const edit = "剪辑 " + g.projectId.slice(-8) + " 第 " + g.cut + " 版";
      edges.push({ source: clip(g.id), version: g.id, target: edit });
      for (const delivery of deliveries.filter(
        (d) =>
          d.projectId === g.projectId &&
          d.download &&
          d.timelineVersion === g.cut
      ))
        edges.push({
          source: edit,
          version: String(g.cut),
          target: "成片 " + delivery.id.slice(-8),
        });
    }
    for (const r of g.refs ?? []) {
      if (!r.assetId || !r.revisionId) continue;
      edges.push({
        source: "asset:" + r.assetId,
        version: r.revisionId,
        target,
      });
      if (
        run.result?.assetIds?.includes(r.assetId) &&
        !current.has("asset:" + r.assetId)
      )
        current.set("asset:" + r.assetId, "");
      if (r.variantId && r.mediaId)
        edges.push({
          source: "image:" + r.variantId,
          version: r.mediaId,
          target,
        });
    }
  }
  const affected = affectedBy(edges, current);
  for (const e of edges) e.stale = affected.includes(e.target);
  for (const d of deliveries)
    if (["PENDING", "RUNNING"].includes(d.status))
      inFlight.push({
        id: d.id,
        label: "跟进拍摄与成片",
        unknown: d.progress === "unknown",
      });
  const working =
    cp.job?.name === "retention"
      ? "正在复盘留存曲线"
      : cp.job
        ? "正在整理作品设定和场次意图"
        : undefined;
  if (working) inFlight.push({ id, label: working });
  const goalStep = cp.goal?.step;
  if (cp.goal && goalStep && goalStep.until > Date.now())
    inFlight.push({
      id: "goal:" + cp.goal.id,
      label: `正在拆第 ${goalStep.episode} 集分镜`,
    });
  const unknown = inFlight.some((j) => j.unknown);
  // 旧分镜对应的订单保留在历史和在途核对中，不能作为新版交付证据。
  const currentDeliveries = deliveries.filter((d) =>
    sources.some((s) => s.id === d.revision)
  );
  const d = deliveries[0],
    full = currentDeliveries.find((d) => d.full),
    sample = currentDeliveries.find((d) => !d.full);
  // 本通道在接单事务内就完成扣款，没有跨事务冻结余额。
  const budget = budgetOf(d?.limit ?? 0, d?.spent ?? 0, 0);
  const handoff = w && writingHandoff(w),
    idea = w?.artifacts.find((a) => a.kind === "idea");
  const brief =
    !!idea &&
    !!w?.requirementsBaseline &&
    idea.revisionId === w.requirementsBaseline.revisionId &&
    currentReview(idea);
  const adopted =
    complete &&
    episodes.length > 0 &&
    episodes.every((e) => e.ready && e.confirmed);
  const look =
    assets.length > 0 &&
    assets.every((a) =>
      variants.some(
        (v) => v.assetId === a.id && v.role === "base" && v.selectedMediaId
      )
    );
  const plan = {} as ProductionState["stages"];
  function step(
    target: Stage,
    status: PlanStep["status"],
    reason: string,
    current?: string,
    review?: string
  ) {
    const [dependencies, doneWhen] = planSpec[target];
    plan[target] = {
      target,
      status,
      reason: status === "ready" ? doneWhen : reason,
      dependencies,
      doneWhen,
      current,
      review,
    };
  }
  step(
    "brief",
    brief
      ? "ready"
      : idea?.stale
        ? "stale"
        : w?.activeJob?.artifactKind === "idea"
          ? "reviewing"
          : idea
            ? "draft"
            : "missing",
    handoff?.reason ?? "先确定方向、集数和每集时长。",
    idea?.revisionId,
    idea?.review?.id
  );
  step(
    "script",
    scripts.some((a) => a.stale)
      ? "stale"
      : adopted
        ? "ready"
        : w?.activeJob
          ? "reviewing"
          : complete
            ? "draft"
            : handoff?.stage === "blocked"
              ? "blocked"
              : scripts.length
                ? "draft"
                : "missing",
    complete
      ? "请阅读关键场并确认定稿。"
      : (handoff?.reason ?? "等待正文和终审。"),
    revisionIds.join(",") || undefined,
    w?.finalReview?.id
  );
  step(
    "look",
    look
      ? "ready"
      : assets.some((a) => a.plans.length)
        ? "reviewing"
        : assets.length
          ? "draft"
          : "missing",
    "核对角色、场景和声音，再选定主图。"
  );
  step(
    "board",
    affected.length
      ? "stale"
      : sources.length && seen.size && look
        ? "ready"
        : sources.length
          ? "draft"
          : "missing",
    affected.length
      ? "主图已变化，请只核对受影响的镜头。"
      : "核对分镜和每镜起始画面，再核价。",
    sources[0]?.id
  );
  const approved = (x?: Delivery) =>
    !!x &&
    x.total > 0 &&
    x.approved === x.total &&
    (x.status === "COMPLETED" || x.download || x.progress === "export");
  step(
    "sample",
    affected.length && sample
      ? "stale"
      : approved(sample)
        ? "ready"
        : sample
          ? "draft"
          : "missing",
    "请确认困难场次的样片和整集报价。",
    sample?.id
  );
  step(
    "video",
    affected.length
      ? "stale"
      : approved(full)
        ? "ready"
        : full?.status === "FAILED"
          ? "blocked"
          : full
            ? "reviewing"
            : "missing",
    "核对授权、审片证据和已采用片段。",
    full?.id
  );
  step(
    "film",
    affected.length
      ? "stale"
      : approved(full) &&
          full?.download &&
          full.progress === "done" &&
          full.accepted
        ? "ready"
        : full?.progress === "export"
          ? "reviewing"
          : full?.download
            ? "draft"
            : "missing",
    "补齐片头编号，核对整片审核和导出版本。",
    full?.id
  );
  const allowedActions: ProductionState["allowedActions"] = [
      { tool: "get_state", effect: "read" },
      { tool: "read_artifact", effect: "read" },
      { tool: "find_affected", effect: "read" },
    ],
    blockedActions: ProductionState["blockedActions"] = [];
  function gate(
    tool: string,
    effect: "draft" | "adopt" | "spend" | "read",
    ok: boolean,
    reason: string,
    recover: string
  ) {
    if (ok) allowedActions.push({ tool, effect });
    else blockedActions.push({ tool, reason, recover });
  }
  gate(
    "confirm_brief",
    "adopt",
    handoff?.stage === "confirm_brief",
    "当前需求无需确认或尚不可用",
    "核对工作区当前版本。"
  );
  gate(
    "start_writing",
    "draft",
    handoff?.stage === "start_writing" || handoff?.stage === "confirm_brief",
    handoff?.reason ?? "尚未确认写作范围",
    "核对需求与文字预算。"
  );
  gate(
    "continue_writing",
    "draft",
    !!w && !!handoff && handoff.stage === "start_writing" && !w.activeJob,
    handoff?.reason ?? "尚未确认写作范围",
    "核对工作区当前版本和任务状态。"
  );
  gate(
    "import_script",
    "draft",
    !!w && !unknown && !w.activeJob && scripts.length > 0,
    "当前没有可导入的正文",
    "先在画布或剧本页保存正文。"
  );
  gate(
    "revise_script",
    "draft",
    !!w &&
      !w.activeJob &&
      !unknown &&
      w.budgetUsed < w.budgetLimit &&
      scripts.length > 0,
    "当前没有可修改的正文，或仍有任务、预算需要核对。",
    "请先核对当前正文、任务和剩余额度。"
  );
  gate(
    "adopt_script",
    "adopt",
    episodes.some((e) => e.ready && !e.confirmed) && !w?.activeJob,
    "终审与正文需要同版",
    "核对本版终审。"
  );
  gate(
    "create_storyboard",
    "draft",
    adopted && !unknown,
    "当前正文尚未定稿",
    "先完成审核、解析和人工确认。"
  );
  gate(
    "quote",
    "read",
    !!sources.length && !unknown,
    "缺分镜或原单待核对",
    "先核对原单与分镜。"
  );
  gate(
    "review",
    "read",
    !!cap?.audit,
    "审片服务或视觉模型不可用",
    "核对模型与审片服务。"
  );
  gate(
    "dub_line",
    "spend",
    false,
    cap?.voice ? "配音需按句核价" : "配音服务不可用",
    "在画板核对本句和报价。"
  );
  gate(
    "shoot",
    "spend",
    false,
    unknown ? "原单待核对" : "需要对应版本的起画、审批和额度",
    "先核对原任务，再确认本次报价。"
  );
  const first = currentStage(plan);
  const decision = unknown
    ? "请先核对原任务，暂不重复提交。"
    : d?.progress === "review" && d.approved < d.total
      ? "请查看审片意见，确认要采用的片段。"
      : full?.download && !full.accepted
        ? "请观看本版成片和审查意见，再决定是否定稿。"
        : inFlight.length
          ? "暂不需要决定"
          : (first?.reason ?? "请观看成片，决定是否发布。");
  const intents = cards
    .map((c) => ({
      ...c.content,
      episode: episodes.find((e) => e.revisionId === c.revisionId)!.episode,
    }))
    .sort((a, b) => a.episode - b.episode || Number(a.scene) - Number(b.scene));
  const source = stableHash([
    run.brief,
    run.id,
    w?.version,
    w?.updatedAt,
    w?.artifacts
      .map((a) => [
        a.id,
        a.revisionId,
        a.stale,
        a.confirmed,
        a.locked,
        a.review?.id,
      ])
      .sort(),
    w?.finalReview?.id,
  ]);
  const stateVersion = stableHash([
    source,
    run.status,
    cp.sequence,
    sources,
    projects,
    assets,
    variants,
    orders,
    deliveries,
    inFlight,
    memories,
    experience,
    cap,
  ]);
  const state: ProductionState = {
    projectId: run.id,
    stateVersion,
    goal: {
      scope: run.brief.title,
      doneWhen: Object.values(plan).map((x) => x.doneWhen),
    },
    stages: plan,
    inFlight,
    budget,
    allowedActions,
    blockedActions,
    memories,
    experience,
    intents,
    bible: stored[0]?.content,
    episodes,
    affected,
    storage,
    mode: cp.mode,
    current: first ? stages[first.target] : "交付",
    activity:
      working ??
      (unknown
        ? "等待原单核对"
        : (inFlight[0]?.label ??
          (cp.goal
            ? cp.goal.quote
              ? `等你批准第 ${cp.goal.quote.episode} 集的报价`
              : `会接着做到${{ storyboard: "分镜", images: "参考图", film: "成片" }[cp.goal.through]}`
            : "暂无在途任务"))),
    decision,
    working,
    notice: cp.notice,
    sequence: cp.sequence,
    capabilities: cap
      ? {
          model: cap.model,
          quality: cap.quality,
          voice: cap.voice,
          calibrated: cap.calibration.accepted,
          required: cap.calibration.required,
          referenceLimit: cap.muse?.referenceLimit,
          unverified: cap.muse?.unverified,
        }
      : undefined,
  };
  return { state, cp, edges, w, source };
}
export async function getProductionState(
  userId: string,
  run: CreationRun,
  writing?: WritingSnapshot
) {
  return (await productionSnapshot(userId, run, writing)).state;
}
