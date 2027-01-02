import * as videoBoardStore from "./video-board-store";
import { claimBoardVideo } from "./video-board-queue";
import { requireReviewStorage } from "./director/reviewers/storage";
import {
  readShotIntents,
  cardIntent,
  type ShotIntent,
} from "./director/tools/shot-intent";
import { videoConfigIdentity } from "./director/tools/shooting";
import { readApprovedPilot, type Reuse } from "./director-reuse";
import {
  reserveRepair,
  repairAction,
  repairKey,
  type Automation,
} from "./director-automation";
import {
  generateStartFrame,
  type StartFrame,
  type FramePlan,
} from "./director-first-frame";
import { createDirectorRun } from "./director-run-store";
import { museUnitPromptLimit } from "@/lib/muse-task-planner";
import { requeuePilot } from "./muse-pilot-recovery";
import {
  compilePilotExecution,
  type MusePilotEvidence,
} from "@/lib/muse-v2-execution";
import { directorVoiceSource } from "@/lib/video-board-voice";
import { directorShotPackets } from "@/lib/director-shot-packet";
import { ownedMuseMedia, loadMuseMedia } from "./video-board-muse";
import {
  compileVideoBoardCardPrompt,
  museRepairSubmission,
} from "@/lib/video-board-shot-mentions";
import {
  continuityBlockers,
  continuityGates,
} from "@/lib/video-board-continuity";
import { qualityGuidance, type QualityReview } from "@/lib/video-quality";
import { videoBoardCardInputHash } from "./video-board-store";
import { silentBatch, type EpisodeRetake } from "./creation-episode-retake";
import { nativeDialogue } from "./creation-episode-direction";
import type { TimedDocument } from "@/lib/timed-storyboard";
import { verifyDirectorSource } from "./screenplay/storyboard";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import { getUserVideoConfig } from "@/lib/ai-config";
import { chargeCredits, refundCredits } from "@/lib/credits";
import { contentSafetyMiddleware } from "@/lib/content-safety";
import {
  videoBoardFailureStatus,
  videoBoardInputCheck,
} from "@/lib/video-board-generation";
import {
  videoBoardDocumentSchema,
  type VideoBoardCard,
} from "@/lib/video-board";
import {
  compileVideoBoardPrompt,
  type VideoBoardReference,
} from "@/lib/video-board-references";
import { generatePrivateShotVideo } from "@/services/assets/shot-video";
import {
  createVideoBoardCardPreflight,
  requireVideoBoardCardPreflight,
} from "./video-board-card-preflight";
import { unknownResultNotice } from "@/lib/billing";
import { museAccountBlocked } from "@/lib/muse2api-settings";
import { WritingHttpError } from "@/services/screenplay/errors";
import {
  lockVideoBoard,
  readVideoBoardRow,
  requireVideoBoardProject,
  saveVideoBoardWorkspace,
  validateVideoBoardReferences,
} from "./video-board-store";
import { resolveVideoBoardImage } from "./video-board-media";

export const videoBoardGenerateSchema = z
  .object({
    repair: z
      .object({
        reviewId: z.string().min(1).max(160),
        maxCost: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
    operationId: z.string().min(1).max(160),
    expectedVersion: z.number().int().nonnegative(),
    cardIds: z.array(z.string().min(1).max(160)).min(1).max(100),
    /** 作者已看过连戏待确认项，决定按当前提示词生成。冲突项不受此影响。 */
    acceptPending: z.literal(true).optional(),
    /** 作者看到并同意的合计积分。现价更高就不提交。 */
    maxCost: z.number().int().nonnegative().optional(),
  })
  .strict();
type GenerateRequest = z.infer<typeof videoBoardGenerateSchema>;
type ResolvedImage = Awaited<ReturnType<typeof resolveVideoBoardImage>>;
export type Snapshot = {
  /** 作者同意换账号继续的候选和对应的尝试次数，重试下一次时自动失效。 */
  accountSwitch?: Record<string, number>;
  promptReceipt?: { submitted: string; gateway?: string; gatewayHash?: string };
  framePlan?: FramePlan;
  startFrame?: StartFrame;
  directorAudit?: string;
  acceptedPending?: string[];
  intent?: ShotIntent;
  previousCard?: { id: string; operationId: string };
  pilotEvidence?: MusePilotEvidence;
  museRequestSeconds?: number;
  card: VideoBoardCard;
  qualityPolicy?: "v1" | "manual-v1";
  queueVersion?: 2;
  sceneQueue?: string;
  queueIndex?: number;
  sampleScene?: string;
  preparation?: {
    baseCardHash: string;
    changes: import("@/lib/director-preparation").DirectionChange[];
  };
  directorPacket?: ReturnType<typeof directorShotPackets>;
  repair?: {
    reviewId: string;
    originalId: string;
    guidance: string;
    round: number;
    baseCardHash: string;
  };
  sourcePrompt: string;
  compiledPrompt: string;
  submissionPrompt?: string;
  referenceManifest?: ReturnType<
    typeof compileVideoBoardPrompt
  >["referenceManifest"];
  compilerVersion: string;
  attachments: VideoBoardReference[];
  occurrences: unknown[];
  resolved: ResolvedImage[];
  configId?: string;
  model: string;
  protocol: string;
  parentResultId?: string;
  configIdentity: string;
  waitingForCardId?: string;
  predecessorHash?: string;
  boardVersion: number;
  inputHash: string;
  soundStrategy: "picture-only" | "post-production" | "native";
  voiceManifest?: { references: VideoBoardReference[] };
};

function snapshotNativeAudio(card: VideoBoardCard, protocol?: string | null) {
  return (
    !!card.generationPlan &&
    protocol === "muse2api" &&
    card.direction?.shots[0]?.continuityPlan?.audioMode !== "post_dub"
  );
}
function snapshotInputIssue(snapshot: Snapshot) {
  return videoBoardInputCheck(snapshot.card, snapshot, snapshot).issue;
}

// 单卡快照没有前镜。按下单时的完整画板复查，既不拿当前草稿替代，也不误报缺前驱。
async function frozenContinuityIssues(
  db: Prisma.TransactionClient,
  userId: string,
  projectId: string,
  groups: BoardGenerationRow[]
) {
  const blocked = new Map<string, string>();
  const relevant = groups.filter(({ snapshot: { card } }) =>
    Boolean(
      card.shotSources?.length ||
      card.direction?.shots.some((shot) => shot.continuityPlan)
    )
  );
  if (!relevant.length) return blocked;
  const versions = [...new Set(relevant.map((g) => g.snapshot.boardVersion))];
  const history = await db.$queryRaw<{ version: number; document: unknown }[]>`
    SELECT r.version,r.document FROM "VideoBoardRevision" r JOIN "VideoBoard" b ON b.id=r."boardId"
    WHERE b."projectId"=${projectId} AND b."userId"=${userId} AND r.version = ANY(${versions}::int[])`;
  for (const group of relevant) {
    blocked.set(group.id, "无法核对原版连戏依据，请从当前分镜重新导入后生成。");
  }
  for (const row of history) {
    const document = videoBoardDocumentSchema.safeParse(row.document);
    if (!document.success) continue;
    const cards = document.data.cards;
    const strict = continuityBlockers(cards);
    const accepted = continuityBlockers(cards, true, true);
    for (const group of relevant) {
      const { snapshot } = group;
      const issues = snapshot.acceptedPending ? accepted : strict;
      if (row.version !== snapshot.boardVersion) continue;
      const original = cards.find((card) => card.id === group.cardId);
      if (
        !original ||
        videoBoardCardInputHash(original) !==
          (snapshot.repair?.baseCardHash ??
            snapshot.preparation?.baseCardHash ??
            videoBoardCardInputHash(snapshot.card))
      )
        continue;
      const reason = issues.get(original.id)?.[0];
      if (reason) blocked.set(group.id, "连戏检查未通过，" + reason);
      else blocked.delete(group.id);
    }
  }
  return blocked;
}

function assertFrozenCompilation(snapshot: Snapshot) {
  // 旧任务按原编译版本续查，新任务须保证用途、槽位、附件与已确认正文同源。
  if (snapshot.compilerVersion === "video-board-mentions-v1") return;
  if (
    (snapshot.compilerVersion !== "video-board-mentions-v2" &&
      snapshot.compilerVersion !== "video-board-mentions-v3" &&
      snapshot.compilerVersion !== "video-board-muse-v4" &&
      snapshot.compilerVersion !== "video-board-muse-v5" &&
      snapshot.compilerVersion !== "video-board-muse-v6" &&
      snapshot.compilerVersion !== "video-board-seedance-v1" &&
      snapshot.compilerVersion !== "video-board-frame-v1") ||
    !snapshot.submissionPrompt ||
    !Array.isArray(snapshot.referenceManifest)
  )
    throw new WritingHttpError(
      "生成输入的图片用途快照缺失，请重新核对后生成",
      409
    );
  const expected =
    snapshot.compilerVersion === "video-board-muse-v5" ||
    snapshot.compilerVersion === "video-board-muse-v6" ||
    snapshot.compilerVersion === "video-board-seedance-v1" ||
    snapshot.compilerVersion === "video-board-frame-v1"
      ? compileVideoBoardCardPrompt(snapshot.card, snapshot.protocol)
      : compileVideoBoardPrompt(
          snapshot.card.prompt,
          snapshot.card.references,
          {
            startImageReferenceId: snapshot.card.startImageReferenceId,
            direction: snapshot.card.direction,
            slotOffset: snapshot.card.predecessorCardId ? 1 : 0,
            compilerVersion: snapshot.compilerVersion,
          }
        );
  if (snapshot.pilotEvidence) {
    const execution = compilePilotExecution(
      snapshot.card,
      expected,
      snapshot.pilotEvidence
    );
    if (
      snapshot.protocol !== "muse2api" ||
      !execution.result?.formalEligible ||
      execution.seconds !== snapshot.museRequestSeconds
    )
      throw new WritingHttpError(
        "Muse 任务依据或时长已变化，请重新报价。",
        409
      );
    if (execution.submissionPrompt)
      expected.submissionPrompt = execution.submissionPrompt;
  }
  if (snapshot.repair && expected.compilerVersion === "video-board-muse-v6")
    expected.submissionPrompt = museRepairSubmission(
      snapshot.card,
      snapshot.protocol,
      expected.submissionPrompt,
      snapshot.repair.guidance
    );
  if (
    expected.compilerVersion !== snapshot.compilerVersion ||
    (snapshot.compilerVersion !== "video-board-muse-v6" &&
      Boolean(snapshot.card.muse) !==
        (snapshot.compilerVersion === "video-board-muse-v5")) ||
    (snapshot.compilerVersion === "video-board-muse-v6" &&
      (!snapshot.card.generationPlan || snapshot.protocol !== "muse2api")) ||
    expected.sourcePrompt !== snapshot.sourcePrompt ||
    expected.compiledPrompt !== snapshot.compiledPrompt ||
    expected.submissionPrompt !== snapshot.submissionPrompt ||
    assetHash(expected.attachments) !== assetHash(snapshot.attachments) ||
    assetHash(expected.referenceManifest) !==
      assetHash(snapshot.referenceManifest)
  )
    throw new WritingHttpError(
      "生成输入与已保存的图片用途或顺序不一致，请核对后重新生成",
      409
    );
}
export type BoardGenerationRow = {
  id: string;
  userId: string;
  projectId: string;
  operationId: string;
  requestHash: string;
  cardId: string;
  cardVersion: number;
  snapshot: Snapshot;
  status: string;
  error: string | null;
  createdAt: Date;
};
export type BoardCandidateRow = {
  id: string;
  groupId: string;
  ordinal: number;
  status: string;
  upstreamTaskId: string | null;
  outputKey: string | null;
  contentHash: string | null;
  mimeType: string | null;
  duration: number | null;
  cost: number;
  charged: boolean;
  error: string | null;
  leaseToken: string | null;
  attemptNumber: number;
  updatedAt: Date;
};
export async function readVideoBoardResult(
  userId: string,
  resultId: string,
  db: Prisma.TransactionClient = prisma,
  visited = new Set<string>()
) {
  if (visited.has(resultId) || visited.size > 100)
    throw new WritingHttpError("视频前驱链异常，请重新核对", 409);
  visited.add(resultId);
  const rows = await db.$queryRaw<
    Array<
      BoardCandidateRow & {
        userId: string;
        projectId: string;
        snapshot: Snapshot;
        cardId: string;
      }
    >
  >`SELECT c.*,g."userId",g."projectId",g.snapshot,g."cardId" FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" JOIN "Project" p ON p.id=g."projectId" AND p."userId"=g."userId" WHERE c.id=${resultId} AND g."userId"=${userId}`;
  const result = rows[0];
  if (
    !result ||
    result.status !== "COMPLETED" ||
    !result.outputKey ||
    !result.contentHash
  )
    throw new WritingHttpError("视频结果不存在或尚未完成", 404);
  // 撤审或失去权限的旧媒体不因历史任务快照而绕过当前校验。
  for (const ref of result.snapshot.card.muse?.media ?? [])
    await ownedMuseMedia(db, userId, result.projectId, ref);
  for (const ref of result.snapshot.attachments)
    await resolveVideoBoardImage(userId, result.projectId, ref, db);
  if (result.snapshot.soundStrategy === "post-production") {
    // 合成历史同样核对当前角色音色权限，撤销资产后不能继续下载或采用。
    await validateVideoBoardReferences(
      userId,
      result.projectId,
      {
        name: "配音结果",
        defaults: { duration: 8, aspectRatio: "9:16" },
        cards: [
          {
            ...result.snapshot.card,
            prompt: "",
            references:
              result.snapshot.voiceManifest?.references ??
              result.snapshot.card.references,
          },
        ],
      },
      db,
      true
    );
  }
  if (result.snapshot.parentResultId) {
    const parent = await readVideoBoardResult(
      userId,
      result.snapshot.parentResultId,
      db,
      visited
    );
    if (parent.projectId !== result.projectId)
      throw new WritingHttpError("前驱结果不属于当前作品", 403);
  }
  return result;
}
export async function listVideoBoardGenerations(
  userId: string,
  projectId: string
) {
  await requireVideoBoardProject(userId, projectId);
  // 长剧集反复重拍后，仍需看到每段的当前成片和未结束任务。避免每个历史组单独查库。
  const rows = await prisma.$queryRaw<BoardGenerationRow[]>`
    WITH owned AS (
      SELECT id, "cardId", "cardVersion", "createdAt" FROM "VideoBoardGeneration"
      WHERE "userId"=${userId} AND "projectId"=${projectId}
    ), latest AS (
      SELECT id FROM owned ORDER BY "createdAt" DESC, id DESC LIMIT 200
    ), current_results AS (
      SELECT DISTINCT ON (g."cardId") g.id FROM owned g
      JOIN "VideoCard" v ON v."boardId"=${projectId} AND v.id=g."cardId"
        AND NOT v.archived AND v."currentVersion"=g."cardVersion"
      JOIN "VideoBoardCandidate" c ON c."groupId"=g.id AND c.status='COMPLETED'
      ORDER BY g."cardId",g."createdAt" DESC,g.id DESC
    ), pending AS (
      SELECT g.id FROM owned g JOIN "VideoBoardCandidate" c ON c."groupId"=g.id
      WHERE c.status IN ('QUEUED','PROCESSING','WAITING','UNKNOWN')
    )
    SELECT * FROM "VideoBoardGeneration" WHERE id IN (
      SELECT id FROM latest UNION SELECT id FROM pending UNION SELECT id FROM current_results
    ) ORDER BY "createdAt" DESC,id DESC`;
  if (!rows.length) return { groups: [] };
  const candidates = await prisma.$queryRaw<BoardCandidateRow[]>`
    SELECT * FROM "VideoBoardCandidate" WHERE "groupId" = ANY(${rows.map((row) => row.id)}::text[]) ORDER BY ordinal`;
  const grouped = new Map<string, BoardCandidateRow[]>();
  for (const candidate of candidates) {
    const list = grouped.get(candidate.groupId) ?? [];
    list.push(candidate);
    grouped.set(candidate.groupId, list);
  }
  const blocked = await frozenContinuityIssues(
    prisma,
    userId,
    projectId,
    rows.filter((row) =>
      grouped.get(row.id)?.some((r) => r.status === "FAILED")
    )
  );
  const groups = [];
  for (const group of rows) {
    const results = grouped.get(group.id) ?? [];
    const status = results.some((r) =>
      ["QUEUED", "PROCESSING", "WAITING"].includes(r.status)
    )
      ? "PROCESSING"
      : results.some((r) => r.status === "UNKNOWN")
        ? "UNKNOWN"
        : results.length > 0 && results.every((r) => r.status === "COMPLETED")
          ? "COMPLETED"
          : "FAILED";
    groups.push({
      id: group.id,
      // task_id 是一次生成任务的内部组标识，和导演 shot_id、候选 candidate_id
      // 分开返回。一个任务可以覆盖多个来源镜头，候选也可以独立重试。
      taskId: group.id,
      cardId: group.cardId,
      shotIds:
        group.snapshot.card.shotSources?.map((source) => source.shotId) ?? [],
      operationId: group.operationId,
      repair:
        group.snapshot.soundStrategy !== "post-production"
          ? group.snapshot.repair
          : undefined,
      cardVersion: group.cardVersion,
      targetSeconds:
        group.snapshot.museRequestSeconds ?? group.snapshot.card.duration,
      status,
      error: group.error,
      createdAt: group.createdAt.toISOString(),
      model: group.snapshot.model,
      completedAt: ["COMPLETED", "FAILED"].includes(status)
        ? new Date(
            Math.max(...results.map((r) => r.updatedAt.getTime()))
          ).toISOString()
        : null,
      sourcePrompt: group.snapshot.sourcePrompt,
      preparation: group.snapshot.preparation?.changes,
      startCheck: group.snapshot.startFrame?.check,
      promptReceipt: group.snapshot.promptReceipt,
      voiceSource: directorVoiceSource(
        group.snapshot.card,
        group.snapshot.sourcePrompt
      ),
      references: group.snapshot.card.references,
      compiledPrompt:
        group.snapshot.submissionPrompt ?? group.snapshot.compiledPrompt,
      attachments: group.snapshot.attachments,
      soundStrategy: group.snapshot.soundStrategy,
      retryIssue: results.some((r) => r.status === "FAILED")
        ? (blocked.get(group.id) ?? snapshotInputIssue(group.snapshot))
        : null,
      results: results.map((r) => ({
        id: r.id,
        candidateId: r.id,
        taskId: group.id,
        status: r.status,
        duration: r.duration,
        cost: r.cost,
        error:
          r.status === "UNKNOWN"
            ? `${r.error ?? "视频任务结果不明。"}${unknownResultNotice(r.updatedAt)}`
            : r.error,
        canResume: r.status === "UNKNOWN" && Boolean(r.upstreamTaskId),
        ...(r.status === "COMPLETED"
          ? { videoUrl: `/api/video-board-results/${r.id}/content` }
          : {}),
      })),
    });
  }
  return { groups };
}
export async function submitVideoBoardGeneration(
  userId: string,
  projectId: string,
  request: GenerateRequest,
  agent?: {
    budget: number;
    model: string;
    protocol: string;
    sourceId: string;
    scope: string;
    document: TimedDocument;
    revision?: EpisodeRetake;
    pilotRetry?: string;
    automation?: Automation;
    reuse?: Reuse[];
    auditHash?: string;
    frames?: (FramePlan & { id: string })[];
    sampleScene?: string;
    delivery?: { episode: number; fullEpisode: boolean; quoteHash: string };
  }
) {
  await requireVideoBoardProject(userId, projectId);
  const requestHash = assetHash(request);
  const prior = await prisma.$queryRaw<
    BoardGenerationRow[]
  >`SELECT * FROM "VideoBoardGeneration" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=${request.operationId}`;
  if (prior.length) {
    if (prior.some((g) => g.requestHash !== requestHash))
      throw new WritingHttpError("提交标识已用于另一组生成，请重新核对", 409);
    return listVideoBoardGenerations(userId, projectId);
  }
  const generationBasis = videoBoardStore.readEpisodeSource;
  if (generationBasis) {
    const basis = await generationBasis(userId, projectId, prisma);
    if (
      basis?.sourceIssue &&
      !request.cardIds.every((id) => basis.unchangedCardIds?.includes(id))
    )
      throw new WritingHttpError(basis.sourceIssue, 409);
  }
  if (agent) await requireReviewStorage("quality");
  const row = await readVideoBoardRow(projectId);
  if (!row || row.version !== request.expectedVersion)
    throw new WritingHttpError("画板已更新，请先保存当前提示词并重新读取", 409);
  const originalDocument = videoBoardDocumentSchema.parse(row.document);
  const revision = agent?.revision;
  const document = revision
    ? videoBoardDocumentSchema.parse(revision.document)
    : originalDocument;
  const cards = request.cardIds.map((id) =>
    document.cards.find((c) => c.id === id)
  );
  if (cards.some((c) => !c) || new Set(request.cardIds).size !== cards.length)
    throw new WritingHttpError("所选卡片已变化，请重新选择", 409);
  let repair: Snapshot["repair"];
  let originalResult:
    | Awaited<ReturnType<typeof readVideoBoardResult>>
    | undefined;
  if (request.repair) {
    if (cards.length !== 1)
      throw new WritingHttpError("修复一次只能选择一个片段", 409);
    const [row] = await prisma.$queryRaw<
      QualityReview[]
    >`SELECT * FROM "VideoQualityReview" WHERE id=${request.repair.reviewId} AND kind='candidate' AND "userId"=${userId} AND "projectId"=${projectId}`;
    if (
      !row ||
      !row.report ||
      row.status !== "completed" ||
      row.decision?.approved
    )
      throw new WritingHttpError("请先审核并选择仍需修复的片段", 409);
    const result = await readVideoBoardResult(userId, row.targetId);
    const current = cards[0]!;
    originalResult = result;
    const base = result.snapshot;
    const auto = agent?.automation;
    if (
      // 作者同意自动重拍时整段一起重来，不用指定是哪一镜。
      !auto?.consent &&
      Math.max(
        current.direction?.shots.length ?? 0,
        current.shotSources?.length ?? 0
      ) > 1
    )
      throw new WritingHttpError(
        "多镜片段请在审片中选择实际失败镜号，单独生成修复卡。",
        409
      );
    const guidance = auto
      ? (repairAction(row, auto)?.guidance ?? "")
      : qualityGuidance(row);
    if (
      auto &&
      (auto.reviewId !== row.id ||
        auto.cardId !== current.id ||
        request.operationId !== repairKey(auto.runId, row.id) ||
        row.decision ||
        auto.round !== (base.repair?.round ?? 0) + 1 ||
        agent?.auditHash !== base.directorAudit)
    )
      throw new WritingHttpError("自动重拍依据已变更，请核对原片。", 409);
    if (
      result.projectId !== projectId ||
      !guidance ||
      result.contentHash !== row.contentHash ||
      base.inputHash !== row.inputHash ||
      result.cardId !== current.id ||
      base.card.version !== current.version ||
      base.soundStrategy === "post-production" ||
      (base.repair?.baseCardHash ??
        base.preparation?.baseCardHash ??
        videoBoardCardInputHash(base.card)) !== videoBoardCardInputHash(current)
    )
      throw new WritingHttpError(
        "原片、画板版本或修复依据不一致，请核对当前候选。配音成片请回原镜修复。",
        409
      );
    const round = (base.repair?.round ?? 0) + 1;
    if (round > 2)
      throw new WritingHttpError(
        "已连续修复两次，请人工调整分镜或素材后再生成",
        409
      );
    repair = {
      reviewId: row.id,
      originalId: result.id,
      guidance,
      round,
      baseCardHash: videoBoardCardInputHash(current),
    };
  }
  const prepared: Array<{
    card: VideoBoardCard;
    snapshot: Snapshot;
    cost: number;
  }> = [];
  // 只有作者能接受依据不足，自动制作仍须补齐。修复沿用原片提交时的确认。
  const acceptPending =
    !agent &&
    (!!request.acceptPending || !!originalResult?.snapshot.acceptedPending);
  const gates = acceptPending ? continuityGates(document.cards) : undefined;
  // 仅检查本次提交的镜头，修复按加入审核建议后的实际提示词检查。
  const inspect = createVideoBoardCardPreflight(
    userId,
    document.cards,
    document.defaults.videoConfigId,
    projectId,
    cards as VideoBoardCard[],
    acceptPending
  );
  const packets = document.cards.some((c) => c.generationPlan)
    ? directorShotPackets(document.cards)
    : undefined;
  const intentMap = agent
    ? await readShotIntents(userId, agent.document)
    : undefined;
  for (const original of cards as VideoBoardCard[]) {
    const intent = intentMap
      ? cardIntent(original, intentMap)
      : originalResult?.snapshot.intent;
    let card =
      repair && !original.generationPlan
        ? { ...original, prompt: original.prompt + "\n\n" + repair.guidance }
        : original;
    if (card.prompt.length > 48000)
      throw new WritingHttpError("修复建议超出提示词长度，请先精简正文", 409);
    if (!card.prompt.trim())
      throw new WritingHttpError(`${card.title}：请先填写完整提示词`, 409);
    await validateVideoBoardReferences(
      userId,
      projectId,
      { ...document, cards: [card] },
      prisma,
      true
    );
    const {
      compiled,
      config,
      configId,
      cost: quotedCost,
      pilotEvidence,
      seconds,
      card: effective,
      changes,
      framePlan,
    } = requireVideoBoardCardPreflight(await inspect(card));
    card = effective;
    // 作者手动重拍只复用同一输入下已核准的起画图。核价或素材变化时仍需重新确认。
    const reuseFrame =
      !agent &&
      repair &&
      framePlan &&
      originalResult?.snapshot.framePlan?.hash === framePlan.hash &&
      originalResult.snapshot.startFrame?.check === "passed"
        ? originalResult.snapshot.startFrame
        : undefined;
    const cost = quotedCost - (reuseFrame && framePlan ? framePlan.cost : 0);
    if (
      framePlan &&
      !reuseFrame &&
      (!agent?.frames ||
        !agent.frames.some(
          (f) =>
            f.id === card.id &&
            f.hash === framePlan.hash &&
            f.cost === framePlan.cost
        ))
    )
      throw new WritingHttpError(
        "起画图需通过导演对话确认当前报价，未扣费。",
        409
      );
    if (repair && compiled.compilerVersion === "video-board-muse-v6")
      compiled.submissionPrompt = museRepairSubmission(
        card,
        config.protocol,
        compiled.submissionPrompt,
        repair.guidance
      );
    if (
      card.generationPlan?.shootingUnit &&
      config.protocol === "muse2api" &&
      compiled.submissionPrompt.length > museUnitPromptLimit(card)
    )
      throw new WritingHttpError(
        "本次重拍说明超过单段上限，请先精简动作或拆分。",
        409
      );
    let parentResultId: string | undefined;
    let waitingForCardId: string | undefined;
    let predecessorHash: string | undefined;
    if (card.predecessorCardId) {
      const predecessors = await prisma.$queryRaw<
        Array<{ id: string; snapshot: Snapshot }>
      >`SELECT c.id,g.snapshot FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON c."groupId"=g.id WHERE g."userId"=${userId} AND g."projectId"=${projectId} AND g."cardId"=${card.predecessorCardId} AND c.status='COMPLETED' ORDER BY c."createdAt" DESC LIMIT 1`;
      const predecessor = document.cards.find(
        (c) => c.id === card.predecessorCardId
      );
      if (!predecessor) throw new WritingHttpError("前驱卡片不存在", 409);
      predecessorHash = assetHash({ ...predecessor, version: undefined });
      if (request.cardIds.includes(predecessor.id))
        waitingForCardId = predecessor.id;
      else if (
        predecessors[0] &&
        predecessorHash ===
          (predecessors[0].snapshot.repair?.baseCardHash ??
            predecessors[0].snapshot.preparation?.baseCardHash ??
            videoBoardCardInputHash(predecessors[0].snapshot.card))
      )
        parentResultId = predecessors[0].id;
      else
        throw new WritingHttpError(
          `${card.title}：请先生成前驱卡片，或在本批次一并选择前驱`,
          409
        );
    }
    if (
      originalResult &&
      originalResult.snapshot.parentResultId !== parentResultId
    )
      throw new WritingHttpError(
        "前驱候选已变化，请核对前后镜并按新版本生成",
        409
      );
    const resolved = await Promise.all(
      compiled.attachments.map((ref) =>
        resolveVideoBoardImage(userId, projectId, ref)
      )
    );
    if (
      reuseFrame &&
      assetHash(resolved) !== assetHash(originalResult?.snapshot.resolved)
    )
      throw new WritingHttpError("起画所用参考已变化，请重新报价。", 409);
    if (config.protocol === "muse2api" && (card.muse || resolved.length > 5))
      await loadMuseMedia(
        userId,
        projectId,
        card.muse ?? { media: [] },
        resolved,
        false
      );
    const safety = await contentSafetyMiddleware(
      compiled.submissionPrompt,
      "video"
    );
    if (!safety.safe)
      throw new WritingHttpError(`${card.title}：提示词未通过内容检查`, 400);
    if (
      request.repair &&
      cost > Math.min(request.repair.maxCost, originalResult?.cost ?? 0)
    )
      throw new WritingHttpError(
        "当前报价超过上次单镜费用，请核对模型和预算",
        409
      );
    const previous = prepared.at(-1)?.card;
    const previousSource = previous?.shotSources?.at(-1);
    const currentSource = card.shotSources?.[0];
    const snapshot: Snapshot = {
      qualityPolicy: "v1",
      queueVersion: 2,
      ...(agent &&
        currentSource && {
          sceneQueue: currentSource.sceneId,
          queueIndex: prepared.length,
        }),
      ...(agent?.sampleScene && { sampleScene: agent.sampleScene }),
      ...(intent && { intent }),
      ...(framePlan && { framePlan }),
      ...(reuseFrame && { startFrame: reuseFrame }),
      ...(agent?.auditHash && { directorAudit: agent.auditHash }),
      ...(agent?.automation &&
        originalResult?.snapshot.previousCard && {
          previousCard: originalResult.snapshot.previousCard,
        }),
      ...(agent?.auditHash &&
        previous &&
        previousSource &&
        currentSource &&
        previousSource.episodeId === currentSource.episodeId &&
        previousSource.sceneId === currentSource.sceneId && {
          previousCard: { id: previous.id, operationId: request.operationId },
        }),
      ...(changes.length && {
        preparation: {
          baseCardHash: videoBoardCardInputHash(original),
          changes,
        },
      }),
      ...(pilotEvidence && { pilotEvidence, museRequestSeconds: seconds }),
      ...(packets &&
        compiled.compilerVersion === "video-board-muse-v6" && {
          directorPacket: {
            schema_version: 1 as const,
            shots: packets.shots.filter((s) =>
              card.shotSources?.some(
                (x) => x.shotId === s.shot_id && x.episodeId === s.episode_id
              )
            ),
          },
        }),
      ...(gates?.get(original.id)?.pending.length && {
        acceptedPending: gates.get(original.id)!.pending,
      }),
      ...(repair && { repair }),
      ...compiled,
      card,
      resolved,
      configId,
      model: config.model,
      protocol: config.protocol ?? "",
      parentResultId,
      waitingForCardId,
      predecessorHash,
      configIdentity: videoConfigIdentity(config),
      boardVersion: row.version + (revision ? 1 : 0),
      inputHash: assetHash({
        ...(intent && { intent }),
        ...(framePlan && { framePlan }),
        ...(reuseFrame && { startHash: reuseFrame.outputHash }),
        ...(pilotEvidence && { pilotEvidence, museRequestSeconds: seconds }),
        card,
        compiled,
        resolved,
        model: config.model,
        protocol: config.protocol,
        parentResultId,
      }),
      soundStrategy:
        snapshotNativeAudio(card, config.protocol) ||
        card.prompt.includes(nativeDialogue) ||
        card.muse?.media.some((r) => r.kind === "audio")
          ? "native"
          : "picture-only",
    };
    if (
      agent?.automation &&
      originalResult &&
      (snapshot.configIdentity !== originalResult.snapshot.configIdentity ||
        cost !== originalResult.cost ||
        assetHash(resolved) !== assetHash(originalResult.snapshot.resolved) ||
        snapshot.boardVersion !== originalResult.snapshot.boardVersion)
    )
      throw new WritingHttpError("重拍输入或模型已变更，请重新报价。", 409);
    prepared.push({ card, snapshot, cost });
  }
  const total = prepared.reduce(
    (sum, { cost, card }) => sum + cost * (card.candidateCount ?? 1),
    0
  );
  if (request.maxCost !== undefined && total > request.maxCost)
    throw new WritingHttpError(
      `价钱变了，现在要 ${total} 积分。没有提交，请重新看报价。`,
      409
    );
  await prisma.$transaction(
    async (db) => {
      if (agent) {
        // 与分镜交接按同一顺序加锁，确认期间改稿、涨价或换模型均不得扣费。
        await verifyDirectorSource(userId, agent.document, db);
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timed-storyboard:${userId}:${agent.scope}`}, 0))`;
        const source = await db.timedStoryboardRevision.findFirst({
          where: { userId, scope: agent.scope },
          orderBy: { version: "desc" },
          select: { id: true },
        });
        if (
          source?.id !== agent.sourceId ||
          prepared.some(
            ({ snapshot }) =>
              snapshot.model !== agent.model ||
              snapshot.protocol !== agent.protocol
          ) ||
          total !== agent.budget
        )
          throw new WritingHttpError(
            "分镜、模型或费用已变化，请重新报价。",
            409
          );
      }
      await lockVideoBoard(db, projectId);
      await requireVideoBoardProject(userId, projectId, db);
      const duplicate = await db.$queryRaw<
        BoardGenerationRow[]
      >`SELECT * FROM "VideoBoardGeneration" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=${request.operationId}`;
      if (duplicate.length) {
        if (duplicate.some((g) => g.requestHash !== requestHash))
          throw new WritingHttpError("提交内容不一致", 409);
        return;
      }
      if ((await readVideoBoardRow(projectId, db))?.version !== row.version)
        throw new WritingHttpError("画板保存版本发生变化，请重新核对", 409);
      if (agent) {
        if (revision) {
          // 旧版无声画板只允许按本次报价升级一次，画板保存与扣费同一事务，任何冲突整体回滚。
          if (
            request.repair ||
            prepared.length !== originalDocument.cards.length ||
            revision.batch !==
              (await silentBatch(
                db,
                userId,
                projectId,
                originalDocument,
                row.version
              ))
          )
            throw new WritingHttpError(
              "原片或审核已变化，请重新核对本集。",
              409
            );
          const saved = await saveVideoBoardWorkspace(
            userId,
            projectId,
            {
              operationId: request.operationId,
              expectedVersion: row.version,
              document,
            },
            db,
            "revision"
          );
          if (
            saved.version !== row.version + 1 ||
            assetHash(saved.document) !== assetHash(document)
          )
            throw new WritingHttpError(
              "本集画板或参考图已变化，请重新报价。",
              409
            );
        } else if (agent.reuse) {
          const reused = await readApprovedPilot(
            db,
            userId,
            projectId,
            row.version,
            document.cards
          );
          if (
            !reused ||
            !agent.delivery?.fullEpisode ||
            agent.automation ||
            assetHash(reused) !== assetHash(agent.reuse) ||
            assetHash(request.cardIds) !==
              assetHash(
                document.cards
                  .filter((c) => !reused.some((r) => r.id === c.id))
                  .map((c) => c.id)
              )
          )
            throw new WritingHttpError(
              "试拍候选或整集范围已变化，请重新报价。",
              409
            );
        } else if (!agent.pilotRetry && !agent.automation) {
          const prior = await db.$queryRaw<
            { id: string }[]
          >`SELECT id FROM "VideoBoardGeneration" WHERE "userId"=${userId} AND "projectId"=${projectId} LIMIT 1`;
          if (prior.length)
            throw new WritingHttpError("已有视频回执，请核对原任务。", 409);
        }
        await validateVideoBoardReferences(
          userId,
          projectId,
          { ...document, cards: prepared.map(({ card }) => card) },
          db,
          true
        );
      }
      if (repair) {
        const latest = await db.$queryRaw<
          QualityReview[]
        >`SELECT * FROM "VideoQualityReview" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "targetId"=${repair.originalId} AND kind='candidate' ORDER BY "createdAt" DESC,id DESC LIMIT 1 FOR UPDATE`;
        if (
          latest[0]?.id !== repair.reviewId ||
          latest[0].decision?.approved ||
          (agent?.automation
            ? repairAction(latest[0], agent.automation)?.guidance
            : qualityGuidance(latest[0])) !== repair.guidance
        )
          throw new WritingHttpError("审核已变化，请按最新意见修复", 409);
        const submitted = await db.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "VideoBoardGeneration" WHERE "projectId"=${projectId} AND "userId"=${userId} AND snapshot->'repair'->>'reviewId'=${repair.reviewId} LIMIT 1`;
        if (submitted.length)
          throw new WritingHttpError(
            "已为本次审核提交修复，请查看候选或续查原任务",
            409
          );
      }
      // 在画板锁内整批核对，任何镜头回执未知时都不开始本批次扣费。
      const [active] = await db.$queryRaw<
        Array<{ cardId: string; status: string }>
      >`
        SELECT g."cardId", c.status FROM "VideoBoardCandidate" c
        JOIN "VideoBoardGeneration" g ON g.id=c."groupId"
        WHERE g."projectId"=${projectId} AND g."userId"=${userId}
          AND g."cardId"=ANY(${request.cardIds}::text[])
          AND c.status IN ('QUEUED','PROCESSING','UNKNOWN','WAITING')
        ORDER BY (c.status='UNKNOWN') DESC LIMIT 1`;
      if (active) {
        const title =
          prepared.find(({ card }) => card.id === active.cardId)?.card.title ||
          "当前镜头";
        throw new WritingHttpError(
          active.status === "UNKNOWN"
            ? `${title} 的原任务回执未知，请先查询原任务，避免重复扣费。`
            : `${title} 已有执行中的任务，请先查看原任务。`,
          409
        );
      }
      if (agent?.automation) {
        if (
          !repair ||
          !originalResult ||
          revision ||
          agent.pilotRetry ||
          prepared.length !== 1 ||
          agent.delivery
        )
          throw Error("重拍计划无效");
        const [group] = await db.$queryRaw<
          { operationId: string }[]
        >`SELECT "operationId" FROM "VideoBoardGeneration" WHERE id=${originalResult.groupId} AND "userId"=${userId} AND "projectId"=${projectId}`;
        await reserveRepair(
          db,
          userId,
          projectId,
          agent.automation,
          prepared[0].cost,
          group.operationId,
          originalResult.id
        );
      }
      if (agent?.pilotRetry) {
        if (revision || repair || agent.protocol !== "muse2api")
          throw new WritingHttpError("重试范围已变化，请重新报价。", 409);
        for (const { snapshot } of prepared) assertFrozenCompilation(snapshot);
        return requeuePilot(
          db,
          userId,
          projectId,
          request.operationId,
          agent.pilotRetry,
          prepared
        );
      }
      for (const { card, snapshot, cost } of prepared) {
        const id = randomUUID();
        await db.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot) VALUES (${id},${userId},${projectId},${request.operationId},${requestHash},${card.id},${card.version ?? row.version},${JSON.stringify(snapshot)}::jsonb)`;
        for (
          let ordinal = 0;
          ordinal < (repair ? 1 : (card.candidateCount ?? 1));
          ordinal++
        ) {
          const candidateId = randomUUID();
          await chargeCredits(db, {
            userId,
            amount: cost,
            type: "GENERATE_VIDEO",
            source: "video-board",
            sourceId: `${candidateId}:attempt:1`,
          });
          await db.$executeRaw`INSERT INTO "VideoBoardCandidate" (id,"groupId",ordinal,cost,charged,status) VALUES (${candidateId},${id},${ordinal},${cost},true,${snapshot.waitingForCardId ? "WAITING" : "QUEUED"})`;
        }
      }
      if (agent?.delivery) {
        const ordered = document.cards.flatMap((c) => {
          const old = agent.reuse?.find((r) => r.id === c.id);
          if (old) return [old];
          return prepared.some((p) => p.card.id === c.id)
            ? [{ id: c.id, version: c.version ?? row.version }]
            : [];
        });
        const fullEpisode =
          agent.delivery.fullEpisode &&
          document.cards.length === ordered.length;
        await createDirectorRun(
          db,
          userId,
          projectId,
          {
            ...agent.delivery,
            auditHash: agent.auditHash,
            videoIdentity: prepared[0].snapshot.configIdentity,
            fullEpisode,
            operationId: request.operationId,
            scope: agent.scope,
            revisionId: agent.sourceId,
            boardVersion: prepared[0].snapshot.boardVersion,
            cards: ordered,
          },
          agent.budget
        );
      }
    },
    { timeout: 30_000 }
  );
  return listVideoBoardGenerations(userId, projectId);
}

// 任务在数据库领取；页面断开不影响执行，租约过期且已可能下单的任务不盲目重投。
export async function runOneVideoBoardGeneration(
  options: { projectId?: string } = {}
) {
  const expired =
    options.projectId === undefined
      ? await prisma.$queryRaw<
          Array<{ id: string }>
        >`UPDATE "VideoBoardCandidate" SET status='UNKNOWN',error='后台执行中断，原通道任务待核对；请继续查询原任务。',"leaseToken"=NULL WHERE status='PROCESSING' AND "leaseUntil"<now() RETURNING id`
      : await prisma.$queryRaw<
          Array<{ id: string }>
        >`UPDATE "VideoBoardCandidate" SET status='UNKNOWN',error='后台执行中断，原通道任务待核对；请继续查询原任务。',"leaseToken"=NULL WHERE status='PROCESSING' AND "leaseUntil"<now() AND "groupId" IN (SELECT id FROM "VideoBoardGeneration" WHERE "projectId"=${options.projectId}) RETURNING id`;
  const refund =
    options.projectId === undefined
      ? await prisma.$queryRaw<
          Array<{
            id: string;
            cost: number;
            userId: string;
            attemptNumber: number;
          }>
        >`SELECT c.id,c.cost,c."attemptNumber",g."userId" FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" WHERE c.status='FAILED' AND c.charged=true LIMIT 1`
      : await prisma.$queryRaw<
          Array<{
            id: string;
            cost: number;
            userId: string;
            attemptNumber: number;
          }>
        >`SELECT c.id,c.cost,c."attemptNumber",g."userId" FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" WHERE c.status='FAILED' AND c.charged=true AND g."projectId"=${options.projectId} LIMIT 1`;
  if (refund[0]) {
    await refundCredits({
      userId: refund[0].userId,
      amount: refund[0].cost,
      source: "video-board",
      sourceId: `${refund[0].id}:attempt:${refund[0].attemptNumber}`,
    });
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET charged=false WHERE id=${refund[0].id} AND "attemptNumber"=${refund[0].attemptNumber} AND status='FAILED'`;
    return true;
  }
  const waiting =
    options.projectId === undefined
      ? await prisma.$queryRaw<
          Array<BoardGenerationRow>
        >`SELECT g.* FROM "VideoBoardGeneration" g WHERE EXISTS (SELECT 1 FROM "VideoBoardCandidate" c WHERE c."groupId"=g.id AND c.status='WAITING') ORDER BY g."createdAt" LIMIT 20`
      : await prisma.$queryRaw<
          Array<BoardGenerationRow>
        >`SELECT g.* FROM "VideoBoardGeneration" g WHERE g."projectId"=${options.projectId} AND EXISTS (SELECT 1 FROM "VideoBoardCandidate" c WHERE c."groupId"=g.id AND c.status='WAITING') ORDER BY g."createdAt" LIMIT 20`;
  for (const child of waiting) {
    const parentGroups = await prisma.$queryRaw<
      BoardGenerationRow[]
    >`SELECT * FROM "VideoBoardGeneration" WHERE "projectId"=${child.projectId} AND "operationId"=${child.operationId} AND "cardId"=${child.snapshot.waitingForCardId ?? ""}`;
    if (!parentGroups[0]) continue;
    const parentResults = await prisma.$queryRaw<
      BoardCandidateRow[]
    >`SELECT * FROM "VideoBoardCandidate" WHERE "groupId"=${parentGroups[0].id} ORDER BY ordinal`;
    const parentResult = parentResults.find((r) => r.status === "COMPLETED");
    if (
      parentResult &&
      child.snapshot.predecessorHash ===
        (parentGroups[0].snapshot.repair?.baseCardHash ??
          parentGroups[0].snapshot.preparation?.baseCardHash ??
          videoBoardCardInputHash(parentGroups[0].snapshot.card))
    ) {
      await prisma.$transaction(async (db) => {
        await lockVideoBoard(db, child.projectId);
        const stillWaiting = await db.$queryRaw<
          Array<{ id: string }>
        >`SELECT id FROM "VideoBoardCandidate" WHERE "groupId"=${child.id} AND status='WAITING' FOR UPDATE`;
        if (!stillWaiting.length) return;
        // 依赖解锁只绑定一次实际前驱；并发轮询不得覆写已领取任务的快照。
        const nextSnapshot = {
          ...child.snapshot,
          parentResultId: parentResult.id,
          waitingForCardId: undefined,
        };
        nextSnapshot.inputHash = assetHash({
          ...nextSnapshot,
          inputHash: undefined,
        });
        await db.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=${JSON.stringify(nextSnapshot)}::jsonb WHERE id=${child.id}`;
        await db.$executeRaw`UPDATE "VideoBoardCandidate" SET status='QUEUED',"updatedAt"=now() WHERE "groupId"=${child.id} AND status='WAITING'`;
      });
    } else if (
      parentResults.length &&
      parentResults.every((r) => r.status === "FAILED")
    ) {
      await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='FAILED',error='上一段没拍成，请先重拍上一段，再拍这一段',"updatedAt"=now() WHERE "groupId"=${child.id} AND status='WAITING'`;
    }
  }
  const token = randomUUID();
  const candidate = await claimBoardVideo(token, options.projectId);
  if (!candidate) return expired.length > 0;
  const groups = await prisma.$queryRaw<
    BoardGenerationRow[]
  >`SELECT * FROM "VideoBoardGeneration" WHERE id=${candidate.groupId}`;
  const group = groups[0];
  const snapshot = group.snapshot;
  const timer = setInterval(() => {
    void prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "leaseUntil"=now()+interval '90 seconds',"updatedAt"=now() WHERE id=${candidate.id} AND "leaseToken"=${token}`.catch(
      () => {}
    );
  }, 20_000);
  timer.unref();
  let submitted = Boolean(candidate.upstreamTaskId);
  try {
    assertFrozenCompilation(snapshot);
    // 新提交和失败重试遵守当前上限，旧请求续查不重新发单。
    const issue =
      !submitted &&
      (snapshotInputIssue(snapshot) ??
        (
          await frozenContinuityIssues(prisma, group.userId, group.projectId, [
            group,
          ])
        ).get(group.id));
    if (issue) throw new WritingHttpError(issue, 409);
    await requireVideoBoardProject(group.userId, group.projectId);
    const config = await getUserVideoConfig(
      group.userId,
      snapshot.configId,
      snapshot.configId ? { db: prisma, exact: true } : undefined
    );
    if (
      !config ||
      config.model !== snapshot.model ||
      config.protocol !== snapshot.protocol ||
      videoConfigIdentity(config) !== snapshot.configIdentity
    )
      throw new WritingHttpError("模型配置已变化，请重新核对后生成", 409);
    const resolved = await Promise.all(
      snapshot.attachments.map((ref) =>
        resolveVideoBoardImage(group.userId, group.projectId, ref)
      )
    );
    if (
      snapshot.submissionPrompt &&
      assetHash(resolved) !== assetHash(snapshot.resolved)
    )
      throw new WritingHttpError(
        "参考图片与已保存的生成输入不一致，请重新核对",
        409
      );
    const start = snapshot.card.startImageReferenceId ? resolved[0] : undefined;
    if (
      snapshot.card.generationPlan?.shootingUnit &&
      snapshot.protocol === "muse2api" &&
      !start &&
      !snapshot.parentResultId &&
      !snapshot.framePlan
    )
      throw Error("缺少起画图依据，请先重新报价");
    if (submitted && snapshot.framePlan && !snapshot.startFrame)
      throw Error("起画图结果需核对");
    const generated =
      snapshot.startFrame ??
      (snapshot.framePlan
        ? await generateStartFrame({
            userId: group.userId,
            token,
            candidateId: candidate.id,
            card: snapshot.card,
            refs: snapshot.attachments,
            resolved,
            plan: snapshot.framePlan,
            auditHash: snapshot.directorAudit,
            intent: snapshot.intent,
          })
        : undefined);
    if (!submitted && generated?.check && generated.check !== "passed")
      throw Error("起画图片未通过核对，请检查定妆和场景参考后重新报价。");
    const parent = snapshot.parentResultId
      ? await readVideoBoardResult(group.userId, snapshot.parentResultId)
      : undefined;
    const references = start ? resolved.slice(1) : resolved;
    let promptReceipt: Snapshot["promptReceipt"];
    const video = await generatePrivateShotVideo({
      shootingUnit: snapshot.card.generationPlan?.shootingUnit,
      onMusePrompt: (submitted, gateway) => {
        promptReceipt = {
          submitted,
          ...(gateway && {
            gatewayHash: assetHash(gateway),
            ...(gateway.length <= 48000 && { gateway }),
          }),
        };
      },
      workflow: "video-board",
      userId: group.userId,
      projectId: group.projectId,
      allowAccountSwitch:
        snapshot.accountSwitch?.[candidate.id] === candidate.attemptNumber,
      muse:
        snapshot.card.muse && !submitted
          ? await loadMuseMedia(
              group.userId,
              group.projectId,
              snapshot.card.muse,
              resolved,
              true
            )
          : undefined,
      config,
      prompt: snapshot.submissionPrompt ?? snapshot.compiledPrompt,
      referencePromptCompiled: Boolean(snapshot.submissionPrompt),
      duration: snapshot.museRequestSeconds ?? snapshot.card.duration,
      aspectRatio: snapshot.card.aspectRatio,
      trim: false,
      image: start ?? generated,
      references: references as Parameters<
        typeof generatePrivateShotVideo
      >[0]["references"],
      previousVideo: parent
        ? {
            sceneId: parent.cardId,
            renderId: parent.id,
            outputKey: parent.outputKey!,
            outputHash: parent.contentHash!,
            bindingId: "card",
            bindingHash: parent.snapshot.inputHash,
            bindingEpoch: 1,
          }
        : undefined,
      resumeTaskId: candidate.upstreamTaskId ?? undefined,
      onTaskSubmitted: async (taskId) => {
        submitted = true;
        const changed =
          await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "upstreamTaskId"=${taskId},"updatedAt"=now() WHERE id=${candidate.id} AND "leaseToken"=${token}`;
        if (!changed) throw Error("原任务结果需核对");
        if (promptReceipt && snapshot.card.generationPlan?.shootingUnit)
          await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=jsonb_set(snapshot,'{promptReceipt}',${JSON.stringify(promptReceipt)}::jsonb) WHERE id=${group.id} AND "userId"=${group.userId} AND NOT snapshot ? 'promptReceipt'`;
      },
    });
    await prisma.$transaction(
      async (db) => {
        await requireVideoBoardProject(group.userId, group.projectId, db);
        for (const ref of snapshot.card.muse?.media ?? [])
          await ownedMuseMedia(db, group.userId, group.projectId, ref);
        for (const ref of snapshot.attachments)
          await resolveVideoBoardImage(group.userId, group.projectId, ref, db);
        const completed =
          await db.$executeRaw`UPDATE "VideoBoardCandidate" SET status='COMPLETED',"outputKey"=${video.media.objectKey},"contentHash"=${video.media.contentHash},"mimeType"=${video.media.mimeType},duration=${video.duration},"leaseUntil"=NULL,"leaseToken"=NULL,"updatedAt"=now(),error=NULL WHERE id=${candidate.id} AND "leaseToken"=${token} AND "attemptNumber"=${candidate.attemptNumber} AND status='PROCESSING'`;
        if (completed !== 1)
          throw new WritingHttpError("执行租约已失效，保留原任务待核对", 409);
        await db.$executeRaw`INSERT INTO "VideoBoardAttempt" ("candidateId","attemptNumber",snapshot) SELECT id,"attemptNumber",to_jsonb(c) FROM "VideoBoardCandidate" c WHERE id=${candidate.id} ON CONFLICT DO NOTHING`;
      },
      { timeout: 30_000 }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "视频任务未完成";
    const status = videoBoardFailureStatus(message, submitted);
    const safeError =
      status === "UNKNOWN"
        ? "视频通道原任务待核对。请继续查询原任务，不能直接重复下单。"
        : museAccountBlocked(message) ||
            /积分不足|图片|参考|配置|权限|用途|审核|请选择|连戏/u.test(message)
          ? message.slice(0, 240)
          : "视频生成失败，请检查模型通道后重试；本次积分将自动退回。";
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status=${status},error=${safeError},"leaseUntil"=NULL,"leaseToken"=NULL,"updatedAt"=now() WHERE id=${candidate.id} AND "leaseToken"=${token}`;
    // 失败先按原尝试号退款；只有新的授权操作可创建下一次尝试。
  } finally {
    clearInterval(timer);
  }
  return true;
}
export async function resumeVideoBoardResult(
  userId: string,
  projectId: string,
  resultId: string
) {
  await requireVideoBoardProject(userId, projectId);
  const rows = await prisma.$queryRaw<
    BoardCandidateRow[]
  >`SELECT c.* FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" WHERE c.id=${resultId} AND g."userId"=${userId} AND g."projectId"=${projectId}`;
  if (!rows[0] || rows[0].status !== "UNKNOWN" || !rows[0].upstreamTaskId)
    throw new WritingHttpError(
      "没有可继续查询的原任务ID，请先到模型通道人工核对",
      409
    );
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='QUEUED',error=NULL,"updatedAt"=now() WHERE id=${resultId} AND status='UNKNOWN'`;
  return listVideoBoardGenerations(userId, projectId);
}

export async function retryVideoBoardResult(
  userId: string,
  projectId: string,
  resultId: string,
  operationId: string,
  switchAccount = false
) {
  await requireVideoBoardProject(userId, projectId);
  const rows = await prisma.$queryRaw<
    BoardCandidateRow[]
  >`SELECT c.* FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" WHERE c.id=${resultId} AND g."userId"=${userId} AND g."projectId"=${projectId}`;
  if (!rows[0]) throw new WritingHttpError("任务不存在", 404);
  const replay = await prisma.$queryRaw<
    Array<{ attemptNumber: number }>
  >`SELECT "attemptNumber" FROM "VideoBoardRetry" WHERE "candidateId"=${resultId} AND "operationId"=${operationId}`;
  if (replay.length) return listVideoBoardGenerations(userId, projectId);
  if (rows[0].status !== "FAILED")
    throw new WritingHttpError(
      "仅明确失败的候选可以重试，未知任务须查询原任务",
      409
    );
  if (switchAccount && !museAccountBlocked(rows[0].error))
    throw new WritingHttpError("这个片段不需要换账号，请直接重试。", 409);
  if (rows[0].charged)
    await refundCredits({
      userId,
      amount: rows[0].cost,
      source: "video-board",
      sourceId: `${resultId}:attempt:${rows[0].attemptNumber}`,
    });
  await prisma.$transaction(async (db) => {
    await lockVideoBoard(db, projectId);
    const prior = await db.$queryRaw<
      Array<{ attemptNumber: number }>
    >`SELECT "attemptNumber" FROM "VideoBoardRetry" WHERE "candidateId"=${resultId} AND "operationId"=${operationId}`;
    if (prior.length) return;
    const current = await db.$queryRaw<
      BoardCandidateRow[]
    >`SELECT * FROM "VideoBoardCandidate" WHERE id=${resultId} FOR UPDATE`;
    if (
      current[0].status !== "FAILED" ||
      current[0].attemptNumber !== rows[0].attemptNumber
    )
      throw new WritingHttpError("候选任务状态已更新，请刷新", 409);
    const group = await db.$queryRaw<
      BoardGenerationRow[]
    >`SELECT * FROM "VideoBoardGeneration" WHERE id=${current[0].groupId}`;
    if (
      group[0].snapshot.startFrame?.check &&
      group[0].snapshot.startFrame.check !== "passed"
    )
      throw new WritingHttpError(
        "原起画图未通过核对，请先调整参考图后重新报价。",
        409
      );
    const issue =
      (await frozenContinuityIssues(db, userId, projectId, group)).get(
        group[0].id
      ) ?? snapshotInputIssue(group[0].snapshot);
    if (issue) throw new WritingHttpError(`原候选无法重试。${issue}`, 409);
    await db.$executeRaw`INSERT INTO "VideoBoardAttempt" ("candidateId","attemptNumber",snapshot) VALUES (${resultId},${current[0].attemptNumber},${JSON.stringify(current[0])}::jsonb) ON CONFLICT DO NOTHING`;
    const nextStatus = group[0].snapshot.waitingForCardId
      ? "WAITING"
      : "QUEUED";
    const next = current[0].attemptNumber + 1;
    await chargeCredits(db, {
      userId,
      amount: current[0].cost,
      type: "GENERATE_VIDEO",
      source: "video-board",
      sourceId: `${resultId}:attempt:${next}`,
    });
    await db.$executeRaw`UPDATE "VideoBoardCandidate" SET status=${nextStatus},"attemptNumber"=${next},charged=true,"upstreamTaskId"=NULL,error=NULL,"updatedAt"=now() WHERE id=${resultId}`;
    if (switchAccount)
      await db.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=jsonb_set(snapshot,'{accountSwitch}',COALESCE(snapshot->'accountSwitch','{}'::jsonb)||${JSON.stringify({ [resultId]: next })}::jsonb) WHERE id=${group[0].id}`;
    await db.$executeRaw`INSERT INTO "VideoBoardRetry" ("candidateId","operationId","attemptNumber") VALUES (${resultId},${operationId},${next})`;
  });
  return listVideoBoardGenerations(userId, projectId);
}
