import { withWorkStyle } from "./storyboard/work-settings";
import { stepMessage } from "@/lib/episode-steps";
import { requireWritingEpisodeKey } from "./screenplay/episode-keys";
import { currentStoryboard, scopeFor } from "./assets/episode-source";
import { pendingSource } from "@/lib/assets/episode-list";
import { readApprovedPilot } from "./director-reuse";
import { selectSample } from "@/lib/director-sample";
import { readShotIntents } from "./director/tools/shot-intent";
import { readReviewStorage } from "./director/reviewers/storage";
import { auditConfig } from "./director-audit";
import { directorRunId } from "./director-run-store";
import {
  preparePerformanceProps,
  propsChanged,
} from "./muse-performance-props";
import { describePerformance } from "./creation-muse-status";
import { compileMusePerformance } from "@/lib/muse-performance";
import { continuityBlockers } from "@/lib/video-board-continuity";
import { readMusePilotEvidence } from "./muse-v2-pilot-evidence";
import { readPilotFailure } from "./muse-pilot-recovery";
import {
  isMuseV2PilotCard,
  museV2PilotScope,
} from "@/lib/muse-v2-card-adapter";
import {
  bindMissingIdentities,
  characterDetails,
  directorContext,
  episodeForReferences,
} from "./episode-cast";
import { museLabels } from "@/lib/video-board-muse";
import type { Prisma } from "@prisma/client";
import type { CreationRun } from "@/lib/creation-agent";
import type {
  CreationIntent,
  CreationReceipt,
} from "@/lib/creation-conversation";
import { assetVariantScope } from "@/lib/assets/authoring";
import { locationIdentity } from "@/lib/assets/subject-evidence";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { type TimedDocument, type TimedEpisode } from "@/lib/timed-storyboard";
import { episodeAssetRequests } from "./episode-assets";
import { episodeList } from "./assets/episode-list";
import { readEpisodeSource } from "./assets/episode-source";
import type { EpisodeItem } from "@/lib/assets/episode-list";
import { getUserVideoConfig } from "@/lib/ai-config";
import {
  assetCandidateHash,
  lockAsset,
  reviewAssetMediaInTransaction,
  selectAssetMediaInTransaction,
} from "./assets/store";
import {
  creationAssets,
  exportCreationEpisode,
} from "./creation-conversation-production";
import {
  findEpisodeWorkbench,
  openEpisodeWorkbench,
} from "./episode-workbench";
import { verifyDirectorSource } from "./screenplay/storyboard";
import { personalStoryboardReferences } from "./screenplay/storyboard-references";
import {
  readVideoBoardWorkspace,
  validateVideoBoardReferences,
} from "./video-board-store";
import {
  listVideoBoardGenerations,
  resumeVideoBoardResult,
  submitVideoBoardGeneration,
} from "./video-board-generation";
import { readQuality } from "./video-quality";
import { adoptVideoBoardResult } from "./video-board-adoption";
import { readVideoBoardPreflight } from "./video-composition-preflight";
import {
  conflictsWithLiveAction,
  episodeStyle,
  screenStyle,
} from "./creation-episode-direction";
import { parseVideoBoardMentions } from "@/lib/video-board-references";
import { quoteNativeRetake } from "./creation-episode-retake";
import { CREATION_PICTURE_ONLY } from "./creation-picture-only";
import { resolveStyleId } from "@/lib/prompts/style-packs";
import { RevisionSpecZ } from "@/lib/creation-choices";
import {
  directorRepairQuestion,
  videoPreflightGuidance,
} from "@/lib/video-preflight-guidance";

type Assets = Awaited<ReturnType<typeof creationAssets>>;

// 对话只能提议画布上当前可见、当前作品的候选。绝不改选已有主图或恢复已撤审的图片。
async function proposeImages(
  userId: string,
  episode: TimedEpisode,
  assets: Assets,
  db: Prisma.TransactionClient,
  items: EpisodeItem[],
  aliases: ReadonlyMap<string, string>
) {
  const requests = episodeAssetRequests(episode, items, aliases);
  const unique = [
    ...new Map(requests.flat().map((r) => [r.kind + ":" + r.name, r])).values(),
  ];
  const [{ entries }] = await personalStoryboardReferences(
    userId,
    [{ sceneId: episode.episodeId, requested: unique }],
    db,
    "bind",
    new Set(assets.map((a) => a.id))
  );
  const pending = [];
  const approved = [];
  const missing = [];
  const blocked: string[] = [];
  for (const item of entries) {
    if ("assetId" in item) {
      if (!assets.some((a) => a.id === item.assetId)) blocked.push(item.name);
      else
        approved.push({
          name: item.assetName,
          mediaId: item.mediaId,
          purpose: item.variant,
          hash: item.contentHash,
        });
      continue;
    }
    const name =
      item.kind === "location" ? locationIdentity(item.name).name : item.name;
    const matches = assets.filter(
      (a) => a.kind === item.kind && (a.name === name || a.name === item.name)
    );
    if (!matches.length && item.issue === "缺素材") {
      missing.push(item.name);
      continue;
    }
    if (matches.length !== 1 || item.issue !== "缺已审核的参考图") {
      blocked.push(name);
      continue;
    }
    const asset = matches[0];
    const variants = await db.libraryAssetVariant.findMany({
      where: {
        userId,
        assetId: asset.id,
        role: "base",
        revisionId: asset.currentRevisionId,
        revision: {
          asset: {
            userId,
            projectId: null,
            deletedAt: null,
            currentRevisionId: asset.currentRevisionId,
          },
        },
      },
      include: {
        media: {
          where: { userId, technicalStatus: "valid" },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: { reviews: true },
        },
      },
    });
    const base = variants[0];
    const media = base?.selectedMediaId
      ? base.media.find((m) => m.id === base.selectedMediaId)
      : base?.media[0];
    if (
      variants.length !== 1 ||
      !media ||
      media.reviews.length ||
      (!base.selectedMediaId && base.selectionVersion) ||
      (await db.libraryAssetPlan.count({
        where: {
          userId,
          variantId: base.id,
          status: { in: ["RUNNING", "QUEUED", "UNKNOWN"] },
        },
      }))
    ) {
      blocked.push(name);
      continue;
    }
    const scope = assetVariantScope({
      name: base.name,
      axes: base.axes as Record<string, unknown>,
    });
    pending.push({
      name: asset.name,
      assetId: asset.id,
      revisionId: asset.currentRevisionId,
      variantId: base.id,
      mediaId: media.id,
      scope,
      select: !base.selectedMediaId,
      version: base.selectionVersion,
      hash: assetCandidateHash(base, base.media),
    });
  }
  return { pending, blocked, approved, missing };
}

const changed =
  "当前分镜、参考图或模型报价已有变化，请重新核对本集。本轮未提交视频。";

/**
 * 采用分镜试点后，正式分镜版本会保留候选回执 ID。视频入口从该回执读取
 * 已确认的场次范围，避免把“先做 1-1 九镜”扩大成整集扣费。
 */
async function adoptedPilotSceneIds(
  userId: string,
  document: TimedDocument,
  episode: number
) {
  const candidateId = document.revisionCandidateId;
  if (!candidateId) return undefined;
  const row = await prisma.timedStoryboardRevision.findFirst({
    where: {
      id: candidateId,
      userId,
      scope: { startsWith: "candidate:" },
    },
    select: { document: true },
  });
  const candidate = row?.document as
    | { status?: unknown; spec?: unknown }
    | undefined;
  const spec = RevisionSpecZ.safeParse(candidate?.spec);
  if (
    candidate?.status !== "adopted" ||
    !spec.success ||
    !spec.data.pilot ||
    spec.data.episode !== episode ||
    !spec.data.sceneIds?.length
  )
    return undefined;
  return [...spec.data.sceneIds];
}
export async function directEpisodeVideo(
  userId: string,
  run: CreationRun,
  intent: CreationIntent,
  requestId: string,
  confirmedProps?: string,
  /** 作者批准了花费范围，没有逐张看图。审核记录要写清楚。 */
  byGoal = false
): Promise<CreationReceipt> {
  if (confirmedProps && !intent.performancePreview)
    return { text: propsChanged };
  const episode =
    intent.episode ?? (run.brief.episodeCount === 1 ? 1 : undefined);
  if (
    intent.performancePreview &&
    (intent.command !== "video" ||
      !intent.previewOnly ||
      episode !== 1 ||
      intent.budget !== undefined ||
      intent.episodeAssetHash ||
      intent.episodeVideoHash ||
      intent.resumeVideoReceipt)
  )
    return { text: "表演编排仅支持第 1 集首场独立预览，请重新选择预览。" };
  const workspaceId = run.writingWorkspaceId ?? run.result?.screenplayId;
  if (!workspaceId || !episode || episode > run.brief.episodeCount)
    return { text: "请指定要继续制作的集数，本轮没有提交视频。" };
  const episodeId = String(episode),
    unitKey = await requireWritingEpisodeKey(
      prisma,
      userId,
      workspaceId,
      episode
    );
  const script = await prisma.writingArtifact.findFirst({
    where: {
      workspaceId,
      kind: "script",
      unitKey,
      stale: false,
      workspace: { userId, deletedAt: null, version: run.writingVersion },
    },
    select: {
      currentRevisionId: true,
      workspace: { select: { version: true } },
    },
  });
  const revisionId = script?.currentRevisionId;
  if (!revisionId) return { text: changed };
  const scope = scopeFor(revisionId);
  const current = await currentStoryboard(
    prisma,
    userId,
    revisionId,
    workspaceId,
    episode,
    unitKey
  ).catch(() => null);
  if (current === null) return { text: pendingSource };
  const { row: source, doc, board } = current ?? {};
  if (
    !source ||
    !doc?.screenplay ||
    doc.screenplay.workspaceId !== workspaceId ||
    doc.screenplay.revisionId !== revisionId ||
    doc.screenplay.unitKey !== unitKey ||
    doc.boards.length !== 1 ||
    board?.episodeId !== episodeId ||
    !board.scenes.some((s) => s.segments.length)
  )
    return {
      text: `第 ${episode} 集没有与当前正文绑定的分镜，请先生成并保存本集分镜。`,
    };
  if (intent.command === "status" && intent.resumeVideoReceipt) {
    // 原订单可能在更新分镜前提交。只续查同账号、同一正文、同集且已有通道编号的唯一待核任务。
    const versions = await prisma.timedStoryboardRevision.findMany({
      where: { userId, scope },
      select: { id: true },
      orderBy: { version: "desc" },
      take: 20,
    });
    const matches = [];
    for (const row of versions) {
      const work = await findEpisodeWorkbench(userId, row.id, episodeId);
      if (!work) continue;
      const { groups } = await listVideoBoardGenerations(
        userId,
        work.projectId
      );
      for (const group of groups)
        for (const result of group.results)
          if (result.status === "UNKNOWN") matches.push({ work, result });
    }
    if (matches.length !== 1 || !matches[0].result.canResume)
      return {
        text: matches.length
          ? "待核原订单无法唯一定位或缺少通道编号，请在原画板核对。未重新下单。"
          : "当前正文没有待续查的原视频任务，未重新下单。",
      };
    const { work, result } = matches[0];
    await resumeVideoBoardResult(userId, work.projectId, result.id);
    return {
      text:
        "已接续查询第 " +
        episode +
        " 集的原视频订单。结果将回到原画板，未重新下单。",
      href: work.href,
    };
  }
  const adoptedScenes = await adoptedPilotSceneIds(userId, doc, episode);
  const prior = await findEpisodeWorkbench(userId, source.id, episodeId);
  const base = {
    command: intent.command,
    episode,
    ...(intent.wholeEpisode && { wholeEpisode: true as const }),
  };
  const status = intent.command === "status";
  if (!prior && status)
    return { text: `第 ${episode} 集已保存分镜，尚未开始生成视频。` };
  if (!prior && intent.episodeVideoHash) return { text: changed };
  await verifyDirectorSource(userId, doc);
  const basis = await readEpisodeSource(userId, workspaceId, episode);
  if (basis.source.boardId !== source.id) return { text: pendingSource };
  const list = await episodeList(userId, basis);
  if (!status && list.status !== "ready")
    return {
      text:
        list.error ??
        "本集素材清单待更新，请先在素材页更新本集清单，再核对参考图。未扣费。",
      href: "/assets",
      // 正在整理时等它做完，没整理好的由参考图这一步重新整理。
      ...(list.status === "failed" && { needsImages: episode }),
    };
  const assets = await creationAssets(userId, run);
  const assetIds = new Set(assets.map((a) => a.id));
  const style = episodeStyle(
    run.brief.style,
    (await withWorkStyle(prisma, userId, doc)).screenplay?.style
  );
  const live = resolveStyleId(style) === "realistic";
  const { ages: voiceAges, aliases } = await characterDetails(
    prisma,
    userId,
    assets,
    workspaceId
  );
  const lookup = episodeForReferences(board, aliases);
  const time =
    "按第 " +
    source.version +
    " 版分镜的实际时长 " +
    Number((board.durationMs / 1000).toFixed(3)) +
    " 秒核对，保留 " +
    board.scenes.flatMap((s) => s.segments).length +
    " 个片段。";
  // 只补齐仍是原始导入的片段卡。人工修改、已有订单、来源变更一律不替换。
  const existing =
    prior && !status && !intent.episodeVideoHash
      ? await readVideoBoardWorkspace(userId, prior.projectId, prisma, false)
      : undefined;
  const firstScene =
    !intent.wholeEpisode &&
    episode === 1 &&
    (intent.command === "video" || status) &&
    (!adoptedScenes || adoptedScenes.includes("1-1")) &&
    board.scenes.some(
      (s) => s.id === "1-1" && s.segments.flatMap((g) => g.shots).length === 9
    );
  // 首场资料齐全时，不能因为其他场次缺图而重建工作区。
  const firstCard = firstScene
    ? existing?.document.cards.find(isMuseV2PilotCard)
    : undefined;
  const firstId =
    firstCard?.videoConfigId ?? existing?.document.defaults.videoConfigId;
  const missingElsewhere =
    firstCard &&
    existing?.document.cards.some(
      (c) => !isMuseV2PilotCard(c) && !c.references.length
    );
  const checkFirstOnly =
    missingElsewhere &&
    (
      await getUserVideoConfig(
        userId,
        firstId,
        firstId ? { db: prisma, exact: true } : undefined
      )
    )?.protocol === "muse2api";
  const missing = existing?.document.cards.some(
    (c) =>
      (!checkFirstOnly || isMuseV2PilotCard(c)) &&
      (!adoptedScenes ||
        c.shotSources?.some((s) => adoptedScenes.includes(s.sceneId))) &&
      !c.references.length
  );
  if (
    intent.performancePreview &&
    (!firstScene || !prior || !existing || missing)
  )
    return {
      text: "第 1 集 1-1 的现有分镜或参考图不齐，请先核对本场九镜。未新建画板或提交视频。",
    };
  const recover =
    existing && prior && missing
      ? {
          projectId: prior.projectId,
          fingerprint: stableHash([
            existing.version,
            existing.document,
            existing.episodeSource,
          ]),
        }
      : undefined;
  if (recover && existing) {
    const linked = existing.episodeSource;
    if (
      existing.version !== 1 ||
      linked?.revisionId !== source.id ||
      linked.episodeId !== episodeId ||
      linked.scope !== scope ||
      linked.segments?.length !== existing.document.cards.length ||
      existing.document.cards.some(
        (c, i) =>
          c.id !== linked.segments?.[i].cardId ||
          c.references.some((r) => !r.assetId || !assetIds.has(r.assetId))
      ) ||
      (await listVideoBoardGenerations(userId, recover.projectId)).groups.length
    )
      return {
        text: "画板已有修改、制作记录或其他来源的参考图。请在原画板核对缺图的片段，已保留现有内容，未扣费。",
        href: prior?.href,
      };
  }
  if (intent.episodeAssetHash && prior && !recover) return { text: changed };
  let beforeBind: ((tx: Prisma.TransactionClient) => Promise<void>) | undefined;
  if (!prior || recover) {
    const plan = await proposeImages(
      userId,
      lookup,
      assets,
      prisma,
      list.items,
      aliases
    );
    if (plan.blocked.length)
      return {
        text: `第 ${episode} 集的${plan.blocked.join("、")}需要核对参考图版本、审核或原任务回执。请在素材库处理后继续，未扣费。`,
        href: "/assets",
      };
    const fingerprint = (value: typeof plan) =>
      stableHash([
        run.id,
        source.id,
        episode,
        base.command,
        list.version,
        recover,
        [...aliases].sort(),
        value,
      ]);
    if (
      intent.episodeAssetHash &&
      intent.episodeAssetHash !== fingerprint(plan)
    )
      return { text: changed };
    if (!plan.pending.length && !plan.approved.length)
      return {
        text: `第 ${episode} 集还没有参考图，要先出图才能核价。未扣费。`,
        needsImages: episode,
        suggestions: [
          {
            label: "出参考图，先报价",
            message: stepMessage("images", episode),
          },
        ],
      };
    const needsConfirmation =
      !!plan.pending.length ||
      !!recover ||
      !!intent.episodeAssetHash ||
      intent.previewOnly;
    if (needsConfirmation && !intent.episodeAssetHash) {
      const requested = new Set(
        episodeAssetRequests(board, list.items)
          .flat()
          .filter((x) => x.kind === "character")
          .map((x) => x.name)
      );
      const links = [...aliases].filter(([label]) => requested.has(label));
      const names = links.length
        ? "本剧角色对应：" +
          links.map(([label, name]) => label + " → " + name).join("、") +
          "。"
        : "";
      const gaps = plan.missing.length
        ? "未匹配参考图的项目：" + plan.missing.join("、") + "。"
        : "";
      const images = [
        ...plan.pending.map((p) => ({
          name: p.name,
          mediaId: p.mediaId,
          purpose: p.scope.purpose,
        })),
        ...plan.approved,
      ];
      return {
        text: `第 ${episode} 集，${time}${names}${gaps}请核对以下 ${images.length} 张参考图。${recover ? "确认后在原画板补齐引用，保留原版和片段顺序。" : ""}${plan.pending.length ? "确认会将未选定的图片设为主图，按所列用途审核通过。" : ""}随后逐段关联并核价，本步不扣积分。视频费用需另行确认。`,
        episodeImages: images.map((p) => ({
          name: p.name,
          purpose: p.purpose,
          image:
            "/api/asset-media/" + encodeURIComponent(p.mediaId) + "/content",
        })),
        pending: { ...base, episodeAssetHash: fingerprint(plan) },
        ...(plan.missing.length && {
          suggestions: [
            {
              label: "先补齐缺的参考图，报价",
              message: stepMessage("images", episode),
            },
          ],
        }),
      };
    }
    if (needsConfirmation)
      beforeBind = async (tx) => {
        for (const id of plan.pending.map((p) => p.assetId).sort())
          await lockAsset(tx, userId, id);
        if (
          (await episodeList(userId, basis, tx)).version !== list.version ||
          fingerprint(
            await proposeImages(userId, lookup, assets, tx, list.items, aliases)
          ) !== intent.episodeAssetHash
        )
          throw new Error(changed);
        for (const p of plan.pending) {
          if (p.select)
            await selectAssetMediaInTransaction(tx, userId, p.assetId, {
              variantId: p.variantId,
              mediaId: p.mediaId,
              expectedSelectionVersion: p.version,
            });
          await reviewAssetMediaInTransaction(tx, userId, p.assetId, {
            mediaId: p.mediaId,
            scope: p.scope,
            status: "approved",
            viewed: true,
            note: byGoal
              ? `导演按作者批准的范围选用第 ${episode} 集参考图，作者未逐张查看，分镜 v${source.version}。`
              : `作者在创作 Agent 确认第 ${episode} 集参考图，分镜 v${source.version}。`,
          });
        }
      };
  }
  const { projectId, href } =
    (recover ? undefined : prior) ??
    (await openEpisodeWorkbench(
      userId,
      scope,
      { episodeId, expectedVersion: source.version },
      {
        assetIds,
        beforeBind,
        planMuse:
          live && (await getUserVideoConfig(userId))?.protocol === "muse2api",
        style,
        voiceAges,
        aliases,
        recover,
        directorContext: directorContext(assets, aliases),
      }
    ));
  const workspace = await readVideoBoardWorkspace(
    userId,
    projectId,
    prisma,
    false
  );
  const allCards = workspace.document.cards;
  // 后续整集导演修订可能不再带早期试点标记。Muse 首场按原镜号限范围，禁止隐式扩大报价。
  const modelId = (card: (typeof allCards)[number]) =>
    card.videoConfigId ?? workspace.document.defaults.videoConfigId;
  const candidate = firstScene
    ? allCards.find((c) =>
        c.shotSources?.some((s) => s.episodeId === "1" && s.sceneId === "1-1")
      )
    : undefined;
  const selectedId = candidate && modelId(candidate);
  const config = firstScene
    ? await getUserVideoConfig(
        userId,
        selectedId,
        selectedId ? { db: prisma, exact: true } : undefined
      )
    : undefined;
  if (firstScene && !config && !status)
    return {
      text: "当前场次选定的视频模型不可用，未切换到其他模型。请告诉我要用哪个视频模型重新报价。",
    };
  const pilot = firstScene && config?.protocol === "muse2api";
  if (pilot && museV2PilotScope(allCards) !== "complete")
    return {
      text: "第 1 集 1-1 的九镜有缺失、重复或跨场合并。我已暂停核价，未扩大到整集。请告诉我是否重新整理首场分镜。",
    };
  const history = await listVideoBoardGenerations(userId, projectId);
  const sample =
    !pilot &&
    !adoptedScenes &&
    !history.groups.length &&
    intent.command === "video"
      ? selectSample(allCards)
      : undefined;
  const pilotSceneIds = pilot
    ? ["1-1"]
    : sample
      ? [sample.scene]
      : adoptedScenes;
  let cards = pilot
    ? allCards.filter(isMuseV2PilotCard)
    : pilotSceneIds
      ? allCards.filter((card) =>
          card.shotSources?.some((shot) => pilotSceneIds.includes(shot.sceneId))
        )
      : allCards;
  if (pilotSceneIds && !cards.length)
    return {
      text: "当前画板没有找到已采用试点场次的镜头，请重新打开本集分镜。",
      href,
    };
  const scopeTime = pilotSceneIds
    ? (sample
        ? `建议先试拍 ${sample.scene}，${sample.reason}。确认样片后再单独核算整集剩余费用。`
        : "") +
      `按第 ${source.version} 版分镜的试点场次 ${pilotSceneIds.join("、")} 核对，共 ${cards.reduce((n, c) => n + (c.shotSources?.length ?? 1), 0)} 镜。`
    : time;
  const linked = workspace.episodeSource;
  if (
    status &&
    linked?.revisionId === source.id &&
    cards.some((c) => !c.references.length)
  ) {
    const absent = cards.filter((c) => !c.references.length).length;
    return {
      text:
        "第 " +
        episode +
        " 集已有 " +
        cards.length +
        " 段，其中 " +
        absent +
        " 段尚未关联参考图。请让我核对本集参考图和报价。",
      href,
    };
  }
  if (
    linked?.revisionId !== source.id ||
    linked.episodeId !== episodeId ||
    linked.scope !== scope ||
    linked.segments?.length !== allCards.length ||
    allCards.some((c, i) => c.id !== linked.segments?.[i].cardId) ||
    cards.some(
      (c) =>
        !c.references.length ||
        c.references.some(
          (r) => r.type !== "image" || !r.assetId || !assetIds.has(r.assetId)
        )
    )
  )
    return {
      text: "画板与当前分镜或本集参考图不一致，请打开画板核对后再继续。",
      href,
    };
  const receipt = {
    href,
    nodeId: "video:" + episode,
    intent: base,
    episodeBoard: {
      projectId,
      episode,
      revisionId: source.id,
      ...(pilotSceneIds && { sceneIds: pilotSceneIds }),
    },
  };
  // 预览只读取现有画板和停止回执。在核价、重试和发单之前返回。
  if (intent.performancePreview) {
    const response = { ...receipt, intent, offerMusePerformance: true };
    if (!pilot || !live || cards.some((c) => modelId(c) !== selectedId))
      return {
        text: "当前场次未统一使用真人实拍 Muse 配置。保留原模型，未提交视频。",
      };
    const continuity = [...continuityBlockers(cards).values()].flat()[0];
    if (continuity)
      return {
        ...response,
        text: continuity + " 请先核对连戏再预览。未提交视频。",
      };
    try {
      const issues = await validateVideoBoardReferences(
        userId,
        projectId,
        { ...workspace.document, cards },
        prisma,
        true
      );
      if (issues.length)
        return {
          ...response,
          text: issues[0].message + " 请核对素材后重新预览。",
        };
      const evidence = await readMusePilotEvidence(userId, projectId, cards);
      if (!evidence)
        return {
          ...response,
          text: "未能核实本场原稿，请核对剧本版本再预览。",
        };
      const previous = await readPilotFailure(prisma, userId, projectId);
      const { plan, key, images } = await preparePerformanceProps(
        {
          userId,
          assets,
          cards,
          projectId,
          boardVersion: workspace.version,
          scope,
          workspaceId,
          workspaceVersion: script.workspace.version,
          scriptId: revisionId,
          revisionId: source.id,
          recheckReferences: async (tx) => {
            const issues = await validateVideoBoardReferences(
              userId,
              projectId,
              { ...workspace.document, cards },
              tx,
              true
            );
            if (issues.length) throw Error(propsChanged);
          },
          compile: (input) =>
            compileMusePerformance(
              input,
              evidence.scriptDialogueByShot,
              evidence.verifiedSheetMediaIds
            ),
        },
        confirmedProps
      );
      return {
        ...response,
        musePerformance: plan,
        museSourceVersion: source.version,
        musePropKey: key,
        episodeImages: images,
        text: [
          confirmedProps ? "已确认道具主图和用途，并关联至本场预览。" : "",
          describePerformance(plan, source.version),
          "仅预览，未提交视频、未扣费。原画板和历史订单均保留。",
          previous?.stopped ? previous.text : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (error) {
      if (confirmedProps)
        return {
          ...response,
          museStatus: true,
          text: propsChanged + " 未关联新图片，未提交视频。",
        };
      const message =
        error instanceof Error && /^1-1\/S[1-9] /u.test(error.message)
          ? error.message
          : "请核对本场原稿、参考图和模型设置";
      return {
        ...response,
        text: message + "。修正后可重新预览，未提交视频。",
      };
    }
  }
  const reuse =
    intent.wholeEpisode &&
    !pilotSceneIds &&
    intent.command === "video" &&
    history.groups.length
      ? await readApprovedPilot(
          prisma,
          userId,
          projectId,
          workspace.version,
          allCards
        )
      : undefined;
  if (reuse) cards = cards.filter((c) => !reuse.some((r) => r.id === c.id));
  const groups =
    pilotSceneIds || reuse
      ? history.groups.filter((g) => cards.some((c) => c.id === g.cardId))
      : history.groups;
  const legacy = cards.some((c) =>
    c.prompt.endsWith("\n" + CREATION_PICTURE_ONLY)
  );
  const conflicts = live
    ? cards.flatMap((c, i) =>
        conflictsWithLiveAction(c.prompt.split(/\n镜头\s*1[（：]/u)[0])
          ? [i + 1]
          : []
      )
    : [];
  const warning = conflicts.length
    ? "第 " + conflicts.join("、") + " 段的画风指令与真人实拍冲突。"
    : "";
  const retake =
    !pilotSceneIds && legacy && intent.command === "video" && groups.length
      ? await quoteNativeRetake(
          userId,
          projectId,
          workspace,
          // 重放原画板导入时的身份绑定。人物档案或作者编辑有变化时仍按完整镜头比对。
          {
            ...doc,
            boards: [
              // 旧画板导入时只补过人物。
              bindMissingIdentities(
                board,
                directorContext(assets, aliases),
                false
              ),
            ],
          },
          style,
          voiceAges
        )
      : undefined;
  if (
    groups.length &&
    legacy &&
    !retake &&
    intent.command !== "export" &&
    !groups.some((g) => g.status === "PROCESSING" || g.status === "UNKNOWN")
  ) {
    return {
      ...receipt,
      text:
        warning +
        "原订单要求无声画面，无法保证对白。原片和审核均已保留，未提交新任务。" +
        (intent.command === "video"
          ? "请核对画板编辑、候选或已采用的片段。"
          : "如需带原声的版本，请告诉我重新制作本集视频。"),
    };
  }
  if (!groups.length && !status && (conflicts.length || legacy))
    return {
      ...receipt,
      text: warning + "请先核对旧画板的画风和声音要求，本轮未提交。",
    };
  const failure =
    pilot && groups.length && groups.every((g) => g.status === "FAILED")
      ? await readPilotFailure(prisma, userId, projectId)
      : undefined;
  const pilotRetry = failure?.key;
  if (failure && (status || !pilotRetry))
    return {
      ...receipt,
      text: failure.text,
      ...(failure.stopped && { offerMusePerformance: true }),
      ...(pilotRetry && { prepareVideo: true, museRetry: true }),
    };
  if (!retake && !pilotRetry && (groups.length || status)) {
    const completed = cards.filter((c) =>
      groups.some(
        (g) =>
          g.cardId === c.id &&
          g.cardVersion === c.version &&
          g.results.some((r) => r.status === "COMPLETED")
      )
    ).length;
    const unknown = groups.some((g) =>
      g.results.some((r) => r.status === "UNKNOWN")
    );
    const active = groups.some((g) => g.status === "PROCESSING");
    const failed = cards.filter(
      (c) =>
        groups.some((g) => g.cardId === c.id && g.status === "FAILED") &&
        !groups.some(
          (g) =>
            g.cardId === c.id && g.results.some((r) => r.status === "COMPLETED")
        )
    ).length;
    if (
      !pilotSceneIds &&
      !unknown &&
      !active &&
      !status &&
      intent.command === "export" &&
      completed === cards.length
    ) {
      // 只接续已确认的候选。缺段、有多个选择、人工调整过顺序时，绝不替作者猜选或覆盖。
      const quality = await readQuality(userId, projectId);
      const selected = cards.map((card, i) => {
        const adopted = quality.clips[i];
        const available = groups
          .filter((g) => g.cardId === card.id && g.cardVersion === card.version)
          .flatMap((g) => g.results.filter((r) => r.status === "COMPLETED"))
          .flatMap((r) => {
            const review = quality.reviews.find(
              (q) => q.kind === "candidate" && q.targetId === r.id
            );
            return review?.status === "completed" && review.decision?.approved
              ? [{ reviewId: review.id, resultId: r.id }]
              : [];
          });
        if (adopted)
          return adopted.cardId === card.id
            ? available.find((r) => r.resultId === adopted.resultId)
            : undefined;
        return available.length === 1 ? available[0] : undefined;
      });
      if (quality.clips.length > cards.length || selected.some((r) => !r))
        return {
          ...receipt,
          text:
            warning +
            (legacy
              ? "原订单要求无声画面，如需同期对白请告诉我重新制作本集视频。"
              : "") +
            "整集尚未合成。请逐段核对审核结果和候选选择，确保每段有一版已确认的候选、时间线与分镜顺序一致。原剪辑已保留。",
        };
      let version = quality.timelineVersion;
      for (const choice of selected.slice(quality.clips.length)) {
        if (!choice) throw new Error(changed);
        const timeline = await adoptVideoBoardResult(userId, projectId, {
          ...choice,
          expectedTimelineVersion: version,
          operationId: "agent-" + stableHash([requestId, choice]),
        });
        if ("conflict" in timeline)
          return { ...receipt, text: "片段与已有剪辑重叠，请先核对时间线。" };
        version = timeline.version;
      }
      const exported = await exportCreationEpisode(
        userId,
        projectId,
        episode,
        requestId,
        version
      );
      if (exported.exportTaskId || exported.openingProjectId)
        return {
          ...exported,
          episodeBoard: receipt.episodeBoard,
          intent: base,
        };
      return {
        ...receipt,
        text: exported.text + " 请先核对并采用各段候选，确认时间线已覆盖本集。",
      };
    }
    return {
      ...receipt,
      text:
        (pilot ? "第 1 集 1-1 " : `第 ${episode} 集`) +
        `已生成 ${completed}/${cards.length} 段。` +
        (failed ? `有 ${failed} 段失败。` : "") +
        (unknown
          ? "原任务回执待核对，请先续查原任务。"
          : active
            ? "正在制作，请稍后查看原任务。"
            : !groups.length
              ? "尚未提交视频。"
              : completed === cards.length
                ? pilot
                  ? "本场九镜已完成，可以继续核对候选。"
                  : "请核对各段候选，确认后告诉我合成整集。"
                : pilot
                  ? "本批已停止，未重复提交。请告诉我要核对的镜号。"
                  : "请在画板查看各段回执，未重复提交。"),
    };
  }
  const { preflight } = await readVideoBoardPreflight(
    userId,
    projectId,
    pilotSceneIds || reuse
      ? { cardIds: cards.map((card) => card.id) }
      : undefined
  );
  const budget = retake?.budget ?? preflight.summary.estimatedCredits;
  // 只允许本批已退款的失败记录通过历史检查，其他阻断与首次提交一致。
  const retryReady =
    !!pilotRetry &&
    !!failure &&
    failure.rows.length === cards.length &&
    preflight.cards.length === cards.length &&
    preflight.blockers.length === cards.length &&
    preflight.blockers.every((b) => b.code === "GENERATION_FAILED") &&
    preflight.cards.every(
      (c) =>
        c.generation?.status === "FAILED" &&
        failure.rows.some(
          (r) =>
            r.cardId === c.id &&
            r.snapshot.boardVersion === workspace.version &&
            r.cost === c.estimatedCredits &&
            r.snapshot.museRequestSeconds === c.museRequestSeconds
        )
    );
  if (
    pilotRetry &&
    !retryReady &&
    preflight.blockers.every((b) => b.code === "GENERATION_FAILED")
  )
    return { ...receipt, text: changed };
  if (
    (!retake && !retryReady && preflight.status !== "ready") ||
    budget === null ||
    (!retake && !retryReady && preflight.summary.ready !== cards.length) ||
    preflight.sources.boardVersion !== workspace.version
  ) {
    if (preflight.blockers.length) {
      if (pilotRetry)
        preflight.blockers = preflight.blockers.filter(
          (b) => b.code !== "GENERATION_FAILED"
        );
      const question = directorRepairQuestion(episode, preflight);
      const missingCostumes = [
        ...new Set(
          preflight.cards.flatMap(
            (c) =>
              c.museV2?.missingAssets
                .filter(
                  (m) =>
                    m.severity === "blocking" && m.name.endsWith("固定服装参考")
                )
                .map((m) => m.name.slice(0, -6)) ?? []
          )
        ),
      ].filter(Boolean);
      return {
        ...receipt,
        text: videoPreflightGuidance(episode, preflight),
        ...(question ? { questions: [question] } : {}),
        ...(missingCostumes.length
          ? {
              suggestions: [
                {
                  label: "核算定妆图费用",
                  message:
                    "只核价，给" +
                    missingCostumes.join("、") +
                    "补四栏定妆图，保留现有主图。",
                },
              ],
            }
          : {}),
      };
    }
    return { ...receipt, text: changed };
  }
  const videoConfig = pilot ? config : await getUserVideoConfig(userId);
  if (
    !videoConfig ||
    cards.some(
      (c) =>
        (pilot ? modelId(c) !== selectedId : c.videoConfigId) ||
        (c.candidateCount && c.candidateCount !== 1)
    ) ||
    (!pilot && workspace.document.defaults.videoConfigId)
  )
    return {
      ...receipt,
      text: "当前片段的模型或候选数量设置不统一。请在这里说明要保留的模型与每段候选数量，我会重新核对费用。",
    };
  const pilotTasks = pilot
    ? preflight.cards.flatMap((c) => c.museV2?.tasks ?? [])
    : [];
  if (
    pilot &&
    (pilotTasks.length !== 9 ||
      preflight.cards.some((c) => !c.museV2?.formalEligible))
  )
    return { ...receipt, text: changed };
  if (!(await readReviewStorage()).quality)
    return {
      ...receipt,
      text: "审片服务尚未完成数据库升级，已保留画板。请联系管理员完成迁移后重新报价，未提交或扣费。",
    };
  const shotIntents = await readShotIntents(userId, doc);
  const audit = !pilotRetry ? await auditConfig(userId) : undefined;
  const auditSummary = audit
    ? `使用已配置的 ${audit.config.model} 和 ${audit.speechModel} 辅助核对画面及对白，每段至多 1 次起画核对、2 次画面分析和 1 次转写，模型服务用量另计，仍由你确认候选。`
    : "";
  const frames = preflight.cards.flatMap((c) =>
    c.framePlan ? [{ id: c.id, ...c.framePlan }] : []
  );
  const frameSummary = frames.length
    ? `含 ${frames.length} 张起画图（${frames[0].model}），共 ${frames.reduce((sum, f) => sum + f.cost, 0)} 积分，已计入本次上限。`
    : "";
  const hash = stableHash([
    userId,
    run.id,
    source.id,
    projectId,
    base,
    preflight.manifestHash,
    ...(shotIntents.size ? [[...shotIntents]] : []),
    ...(reuse ? [reuse] : []),
    ...(frames.length ? [frames] : []),
    ...(audit ? [audit.hash] : []),
    "director-runs-v1",
    workspace.version,
    videoConfig.protocol,
    videoConfig.model,
    budget,
    pilotSceneIds,
    retake?.revision,
    ...(pilot
      ? [
          ...(pilotRetry ? [pilotRetry] : []),
          selectedId,
          videoConfig.configId,
          cards.map((c) => c.id),
          pilotTasks,
          preflight.cards.map((c) => c.museRequestSeconds),
        ]
      : []),
  ]);
  const follow = !pilotRetry;
  const fullEpisode =
    !pilotSceneIds && cards.length + (reuse?.length ?? 0) === allCards.length;
  if (!intent.episodeVideoHash && pilot) {
    const names = [
      ...new Set(
        pilotTasks.flatMap((t) =>
          t.references.filter((r) => r.purpose === "costume").map((r) => r.name)
        )
      ),
    ];
    const pending = { ...base, budget, episodeVideoHash: hash };
    return {
      ...receipt,
      ...(pilotRetry && { museRetry: true }),
      text:
        (pilotRetry
          ? "上次在提交 Muse 前失败，原费用已退回。本次是重新报价，确认后才会再次扣费。\n"
          : "") +
        auditSummary +
        frameSummary +
        `第 1 集 1-1 的 9 镜已通过复核，按当前编排生成 ${cards.length} 段。已核对${names.join("、")}的身份与固定服装，沿用现有素材。\nMuse 每段 1 版，最多 ${budget} 积分。仅包含本场，未提交、未扣费。`,
      musePilot: preflight.cards.map((c) => ({
        seconds: c.museRequestSeconds!,
        shots: c.museV2!.tasks.map((t) => ({
          id: t.shotIds[0],
          mode: t.mode,
          prompt: t.prompt,
          directorMs: t.directorDuration,
          generationMs: t.generationDuration,
          editMs: t.editDuration,
        })),
      })),
      pending,
    };
  }
  if (!intent.episodeVideoHash) {
    const proposed = retake?.revision.document.cards ?? cards;
    const aliases = [
      ...new Set(
        proposed.flatMap((c) =>
          parseVideoBoardMentions(c.prompt, c.references)
            .occurrences.filter((o) => o.type === "image" && o.referenceId)
            .map((o) => o.alias)
        )
      ),
    ];
    const names = [
      ...new Set(
        proposed.flatMap((c) =>
          c.references.filter((r) => r.type === "image").map((r) => r.name)
        )
      ),
    ];
    const mediaSummary = proposed.flatMap((c, i) => {
      if (!c.muse) return [];
      const refs = museLabels(c.muse.media).map(
        ({ ref, label }) =>
          label + " " + ref.name + (ref.role ? "（" + ref.role + "）" : "")
      );
      if (c.muse.mode)
        refs.push(c.muse.mode === "edit" ? "编辑原片" : "从原片续拍");
      if (c.muse.endImageId) refs.push("首尾帧引导");
      return ["第 " + (i + 1) + " 段 " + refs.join("、")];
    });
    const links = aliases.length
      ? "提示词按镜头引用" + aliases.join("、")
      : "已逐段关联" + names.join("、");
    return {
      ...receipt,
      text:
        (retake
          ? warning +
            "原订单按无声画面制作。确认后会保存新版画板，保留原片及历史，重新生成全部片段。这是新增费用。"
          : "") +
        (mediaSummary.length ? mediaSummary.join("\n") + "\n" : "") +
        (reuse
          ? `沿用已确认的样片 ${reuse.length} 段，不再扣费。以下只核算剩余片段。`
          : "") +
        scopeTime +
        auditSummary +
        frameSummary +
        `第 ${episode} 集${links}，共 ${cards.length} 段。${pilotSceneIds ? "本轮只提交所列场次，其他镜头保留不提交。" : ""}${screenStyle(style)}视频直接生成普通话对白与现场声，不另配音。使用 ${videoConfig.protocol === "muse2api" ? "Muse Video 2.0" : videoConfig.model}，每段生成 1 版，最多 ${budget} 积分。片段完成后请逐段核对声线、台词和画面，${follow && fullEpisode ? "全部确认后我会按分镜顺序采用并合成整集。" : fullEpisode ? "全部确认后可请我合成整集。" : "本次不合成整集。"}请确认本次视频费用。`,
      pending: { ...base, budget, episodeVideoHash: hash },
    };
  }
  if (
    intent.previewOnly ||
    hash !== intent.episodeVideoHash ||
    budget !== intent.budget
  )
    return { ...receipt, text: changed };
  await submitVideoBoardGeneration(
    userId,
    projectId,
    {
      operationId: "creation:" + requestId,
      expectedVersion: workspace.version,
      cardIds: cards.map((c) => c.id),
    },
    {
      budget,
      model: videoConfig.model,
      protocol: videoConfig.protocol ?? "",
      scope,
      sourceId: source.id,
      document: doc,
      revision: retake?.revision,
      pilotRetry,
      ...(reuse && { reuse }),
      ...(frames.length && { frames }),
      ...(sample && { sampleScene: sample.scene }),
      ...(audit && { auditHash: audit.hash }),
      ...(follow && { delivery: { episode, fullEpisode, quoteHash: hash } }),
    }
  );
  return {
    ...receipt,
    ...(follow && {
      deliveryId: directorRunId(userId, projectId, "creation:" + requestId),
    }),
    text: pilot
      ? `第 1 集 1-1 的 ${cards.length} 段视频已进入后台队列，最多 ${budget} 积分。可在这里查询制作进度。`
      : `第 ${episode} 集 ${cards.length} 段视频已提交，最多 ${budget} 积分。` +
        (fullEpisode && follow
          ? "可以关掉页面。片段全部确认、片头编号齐全后自动合成整集，请在这里确认成片。"
          : fullEpisode
            ? "完成后请核对候选。"
            : "本次仅跟进试拍场次，不合成整集。"),
  };
}
