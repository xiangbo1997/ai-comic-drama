import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import { getUserVideoConfig } from "@/lib/ai-config";
import { chargeCredits, refundCredits } from "@/lib/credits";
import { contentSafetyMiddleware } from "@/lib/content-safety";
import { getVideoTierCosts } from "@/lib/system-config";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";
import {
  videoBoardFailureStatus,
  videoBoardGenerationIssue,
} from "@/lib/video-board-generation";
import {
  videoBoardDocumentSchema,
  type VideoBoardCard,
} from "@/lib/video-board";
import {
  compileVideoBoardPrompt,
  type VideoBoardReference,
} from "@/lib/video-board-references";
import {
  generatePrivateShotVideo,
  resolveAssetVideoModel,
} from "@/services/assets/shot-video";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import { estimateVideoCost } from "@/services/generation/video-segmenter";
import { WritingHttpError } from "@/services/screenplay/errors";
import {
  privateDerivedFilePath,
  savePrivateDerivedFile,
} from "@/services/assets/derived-media";
import {
  lockVideoBoard,
  readVideoBoardRow,
  requireVideoBoardProject,
  validateVideoBoardReferences,
} from "./video-board-store";
import {
  resolveVideoBoardImage,
  uploadVideoBoardImage,
} from "./video-board-media";
import {
  inspectReshootVideo,
  mergeVideoBoardReshoot,
  readReshootFrame,
} from "./video-board-reshoot";

const reshootSchema = z
  .object({
    sourceResultId: z.string().min(1).max(160),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive().max(3_600_000),
    prompt: z.string().trim().min(1).max(4_000),
  })
  .strict();

export const videoBoardGenerateSchema = z
  .object({
    operationId: z.string().min(1).max(160),
    expectedVersion: z.number().int().nonnegative(),
    cardIds: z.array(z.string().min(1).max(160)).min(1).max(100),
    reshoot: reshootSchema.optional(),
  })
  .strict();
type GenerateRequest = z.infer<typeof videoBoardGenerateSchema>;
type ResolvedImage = Awaited<ReturnType<typeof resolveVideoBoardImage>>;
type Snapshot = {
  card: VideoBoardCard;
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
  reshoot?: Pick<z.infer<typeof reshootSchema>, "startMs" | "endMs">;
  configIdentity: string;
  waitingForCardId?: string;
  predecessorHash?: string;
  boardVersion: number;
  inputHash: string;
  soundStrategy: "picture-only" | "post-production";
  voiceManifest?: { references: VideoBoardReference[] };
};

function assertFrozenCompilation(snapshot: Snapshot) {
  // 旧任务按原编译版本续查，新任务须保证用途、槽位、附件与已确认正文同源。
  if (snapshot.compilerVersion === "video-board-mentions-v1") return;
  if (
    (snapshot.compilerVersion !== "video-board-mentions-v2" &&
      snapshot.compilerVersion !== "video-board-mentions-v3") ||
    !snapshot.submissionPrompt ||
    !Array.isArray(snapshot.referenceManifest)
  )
    throw new WritingHttpError(
      "生成输入的图片用途快照缺失，请重新核对后生成",
      409
    );
  const expected = compileVideoBoardPrompt(
    snapshot.card.prompt,
    snapshot.card.references,
    {
      startImageReferenceId: snapshot.card.startImageReferenceId,
      slotOffset: snapshot.card.predecessorCardId ? 1 : 0,
      compilerVersion: snapshot.compilerVersion,
    }
  );
  if (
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
      cardId: group.cardId,
      operationId: group.operationId,
      cardVersion: group.cardVersion,
      ...(group.snapshot.reshoot && {
        reshoot: {
          ...group.snapshot.reshoot,
          sourceResultId: group.snapshot.parentResultId,
        },
      }),
      status,
      error: group.error,
      createdAt: group.createdAt.toISOString(),
      sourcePrompt: group.snapshot.sourcePrompt,
      references: group.snapshot.card.references,
      compiledPrompt:
        group.snapshot.submissionPrompt ?? group.snapshot.compiledPrompt,
      attachments: group.snapshot.attachments,
      soundStrategy: group.snapshot.soundStrategy,
      results: results.map((r) => ({
        id: r.id,
        status: r.status,
        duration: r.duration,
        cost: r.cost,
        error: r.error,
        ...(group.snapshot.reshoot && r.outputKey && r.status !== "COMPLETED"
          ? { phase: "merge" as const }
          : {}),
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
  request: GenerateRequest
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
  const row = await readVideoBoardRow(projectId);
  if (!row || row.version !== request.expectedVersion)
    throw new WritingHttpError("画板已更新，请先保存当前提示词并重新读取", 409);
  const document = videoBoardDocumentSchema.parse(row.document);
  let cards = request.cardIds.map((id) =>
    document.cards.find((c) => c.id === id)
  );
  if (cards.some((c) => !c) || new Set(request.cardIds).size !== cards.length)
    throw new WritingHttpError("所选卡片已变化，请重新选择", 409);
  const reshoot = request.reshoot;
  const source = reshoot
    ? await readVideoBoardResult(userId, reshoot.sourceResultId)
    : undefined;
  if (
    source &&
    (source.projectId !== projectId ||
      cards.length !== 1 ||
      source.cardId !== cards[0]?.id)
  )
    throw new WritingHttpError("原片不属于当前画板卡片", 409);
  if (reshoot && source) {
    const { file } = await privateDerivedFilePath(
      userId,
      source.outputKey!,
      source.contentHash!
    );
    const { durationMs, fps } = await inspectReshootVideo(file);
    const length = reshoot.endMs - reshoot.startMs;
    if (
      reshoot.endMs > durationMs ||
      length < Math.max(100, Math.ceil(1000 / fps)) ||
      length > 15_000
    )
      throw new WritingHttpError("请在原片范围内选择 0.1–15 秒的区间", 422);
    const current = cards[0]!;
    const configId = current.videoConfigId ?? document.defaults.videoConfigId;
    const config = await getUserVideoConfig(
      userId,
      configId,
      configId ? { db: prisma, exact: true } : undefined
    );
    if (!config) throw new WritingHttpError("请先配置视频模型", 409);
    const capability = getVideoModelCapability(
      config.protocol ?? "",
      config.model
    );
    const hasStart = config.protocol !== "jimeng-cli";
    const target = Math.ceil(length / 1000);
    const durations = capability.acceptsDurationParam
      ? capability.requestableDurations
      : Array.from(
          { length: capability.nativeClipSeconds },
          (_, index) => index + 1
        );
    const duration = durations.find(
      (seconds) =>
        seconds >= target &&
        !videoBoardGenerationIssue({
          protocol: config.protocol ?? "",
          model: config.model,
          duration: seconds,
          images: 1,
          hasStart,
        })
    );
    if (!duration)
      throw new WritingHttpError(
        "当前模型无法一次重拍此区间，请缩短区间或更换视频模型",
        409
      );
    resolveAssetVideoModel(
      config,
      source.snapshot.card.aspectRatio,
      {
        mode: hasStart ? "image-to-video" : "asset-references",
        references: [],
      },
      "video-board"
    );
    const frame = await readReshootFrame(file, reshoot.startMs);
    const { reference } = await uploadVideoBoardImage(
      userId,
      projectId,
      new File([Uint8Array.from(frame)], "区间起始画面.png", {
        type: "image/png",
      })
    );
    cards = [
      {
        ...current,
        aspectRatio: source.snapshot.card.aspectRatio,
        sourceSceneIds: source.snapshot.card.sourceSceneIds,
        duration,
        prompt: `重拍原片选区的画面，动作发生在开头 ${length / 1000} 秒内。保留参考画面的角色、构图和空间关系。\n${reshoot.prompt}`,
        references: [
          { ...reference, kind: undefined, purpose: "原片选区起点" },
        ],
        candidateCount: 1,
        predecessorCardId: undefined,
        startImageReferenceId: hasStart ? reference.id : undefined,
      },
    ];
  }
  const prepared: Array<{
    card: VideoBoardCard;
    snapshot: Snapshot;
    cost: number;
  }> = [];
  for (const card of cards as VideoBoardCard[]) {
    if (!card.prompt.trim())
      throw new WritingHttpError(`${card.title}：请先填写完整提示词`, 409);
    await validateVideoBoardReferences(
      userId,
      projectId,
      { ...document, cards: [card] },
      prisma,
      true
    );
    let compiled = compileVideoBoardPrompt(card.prompt, card.references, {
      startImageReferenceId: card.startImageReferenceId,
    });
    if (compiled.unresolved.length)
      throw new WritingHttpError(
        `${card.title}：${compiled.unresolved.map((r) => r.alias).join("、")} 尚未关联具体素材，请选图或解除标记`,
        409
      );
    const configId = card.videoConfigId ?? document.defaults.videoConfigId;
    const config = await getUserVideoConfig(
      userId,
      configId,
      configId ? { db: prisma, exact: true } : undefined
    );
    if (!config)
      throw new WritingHttpError(`${card.title}：请先配置视频模型`, 409);
    let parentResultId: string | undefined;
    let waitingForCardId: string | undefined;
    let predecessorHash: string | undefined;
    if (card.predecessorCardId) {
      const predecessors = await prisma.$queryRaw<
        Array<{ id: string; snapshot: Snapshot }>
      >`SELECT c.id,g.snapshot FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON c."groupId"=g.id WHERE g."userId"=${userId} AND g."projectId"=${projectId} AND g."cardId"=${card.predecessorCardId} AND c.status='COMPLETED' AND NOT (g.snapshot ? 'reshoot') ORDER BY c."createdAt" DESC LIMIT 1`;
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
          assetHash({ ...predecessors[0].snapshot.card, version: undefined })
      )
        parentResultId = predecessors[0].id;
      else
        throw new WritingHttpError(
          `${card.title}：请先生成前驱卡片，或在本批次一并选择前驱`,
          409
        );
      if (card.startImageReferenceId)
        throw new WritingHttpError("前卡尾帧和起画图只能选择一个", 409);
    }
    if (parentResultId || waitingForCardId)
      compiled = compileVideoBoardPrompt(card.prompt, card.references, {
        slotOffset: 1,
      });
    const resolved = await Promise.all(
      compiled.attachments.map((ref) =>
        resolveVideoBoardImage(userId, projectId, ref)
      )
    );
    const hasStart = Boolean(
      card.startImageReferenceId || parentResultId || waitingForCardId
    );
    const issue = videoBoardGenerationIssue({
      protocol: config.protocol ?? "",
      model: config.model,
      duration: card.duration,
      images: resolved.length + (parentResultId || waitingForCardId ? 1 : 0),
      hasStart,
      hasCharacterSheet: compiled.attachments.some(
        (reference) => reference.imageLayout === CHARACTER_SHEET_INTENT
      ),
      promptLength: compiled.submissionPrompt.length,
    });
    if (issue) throw new WritingHttpError(`${card.title}：${issue}`, 409);
    resolveAssetVideoModel(
      config,
      card.aspectRatio,
      {
        mode: hasStart ? "image-to-video" : "asset-references",
        references: [],
      },
      "video-board"
    );
    const safety = await contentSafetyMiddleware(
      compiled.submissionPrompt,
      "video"
    );
    if (!safety.safe)
      throw new WritingHttpError(`${card.title}：提示词未通过内容检查`, 400);
    const cost = estimateVideoCost(
      card.duration,
      getVideoModelCapability(config.protocol ?? "", config.model),
      await getVideoTierCosts()
    );
    const snapshot: Snapshot = {
      ...compiled,
      card,
      resolved,
      configId,
      model: config.model,
      protocol: config.protocol ?? "",
      parentResultId: source?.id ?? parentResultId,
      ...(reshoot && {
        reshoot: { startMs: reshoot.startMs, endMs: reshoot.endMs },
      }),
      waitingForCardId,
      predecessorHash,
      configIdentity: assetHash({
        baseUrl: config.baseUrl ?? "",
        apiKey: config.apiKey,
        authType: config.authType,
        extraConfig: config.extraConfig,
        protocol: config.protocol,
        model: config.model,
      }),
      boardVersion: row.version,
      inputHash: assetHash({
        card,
        compiled,
        resolved,
        model: config.model,
        protocol: config.protocol,
        parentResultId: source?.id ?? parentResultId,
        reshoot,
      }),
      soundStrategy: "picture-only",
    };
    prepared.push({ card, snapshot, cost });
  }
  await prisma.$transaction(
    async (db) => {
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
      if (source) await readVideoBoardResult(userId, source.id, db);
      for (const { card, snapshot, cost } of prepared) {
        const active = await db.$queryRaw<
          Array<{ id: string }>
        >`SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" WHERE g."projectId"=${projectId} AND g."cardId"=${card.id} AND c.status IN ('QUEUED','PROCESSING','UNKNOWN','WAITING') LIMIT 1`;
        if (active.length)
          throw new WritingHttpError(
            `${card.title} 已有执行中或待核对的任务，请先查看原任务`,
            409
          );
        const id = randomUUID();
        await db.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot) VALUES (${id},${userId},${projectId},${request.operationId},${requestHash},${card.id},${card.version ?? row.version},${JSON.stringify(snapshot)}::jsonb)`;
        for (let ordinal = 0; ordinal < (card.candidateCount ?? 1); ordinal++) {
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
        >`UPDATE "VideoBoardCandidate" SET status=CASE WHEN "outputKey" IS NULL THEN 'UNKNOWN' ELSE 'MERGE_FAILED' END,error=CASE WHEN "outputKey" IS NULL THEN '后台执行中断，原通道任务待核对；请继续查询原任务。' ELSE '视频拼接已中断，已保留重拍片段，可以重试拼接。' END,"leaseToken"=NULL WHERE status='PROCESSING' AND "leaseUntil"<now() RETURNING id`
      : await prisma.$queryRaw<
          Array<{ id: string }>
        >`UPDATE "VideoBoardCandidate" SET status=CASE WHEN "outputKey" IS NULL THEN 'UNKNOWN' ELSE 'MERGE_FAILED' END,error=CASE WHEN "outputKey" IS NULL THEN '后台执行中断，原通道任务待核对；请继续查询原任务。' ELSE '视频拼接已中断，已保留重拍片段，可以重试拼接。' END,"leaseToken"=NULL WHERE status='PROCESSING' AND "leaseUntil"<now() AND "groupId" IN (SELECT id FROM "VideoBoardGeneration" WHERE "projectId"=${options.projectId}) RETURNING id`;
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
        assetHash({ ...parentGroups[0].snapshot.card, version: undefined })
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
      await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='FAILED',error='前驱生成失败，请先重试前驱后再生成本卡',"updatedAt"=now() WHERE "groupId"=${child.id} AND status='WAITING'`;
    }
  }
  const token = randomUUID();
  // 定向执行只领取该项目候选；仅锁候选行，避免 JOIN 后锁住同组其他卡片。
  const claimed =
    options.projectId === undefined
      ? await prisma.$queryRaw<
          BoardCandidateRow[]
        >`UPDATE "VideoBoardCandidate" SET status='PROCESSING',"leaseToken"=${token},"leaseUntil"=now()+interval '90 seconds',"updatedAt"=now() WHERE id=(SELECT id FROM "VideoBoardCandidate" WHERE status='QUEUED' ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 1) AND status='QUEUED' RETURNING *`
      : await prisma.$queryRaw<
          BoardCandidateRow[]
        >`UPDATE "VideoBoardCandidate" SET status='PROCESSING',"leaseToken"=${token},"leaseUntil"=now()+interval '90 seconds',"updatedAt"=now() WHERE id=(SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" WHERE c.status='QUEUED' AND g."projectId"=${options.projectId} ORDER BY c."createdAt" FOR UPDATE OF c SKIP LOCKED LIMIT 1) AND status='QUEUED' RETURNING *`;
  const candidate = claimed[0];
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
  let merge = Boolean(snapshot.reshoot && candidate.outputKey);
  try {
    assertFrozenCompilation(snapshot);
    await requireVideoBoardProject(group.userId, group.projectId);
    const parent = snapshot.parentResultId
      ? await readVideoBoardResult(group.userId, snapshot.parentResultId)
      : undefined;
    if (parent && parent.projectId !== group.projectId)
      throw new WritingHttpError("前驱结果不属于当前作品", 403);
    let video;
    if (snapshot.reshoot && candidate.outputKey && candidate.contentHash) {
      video = await assemble(candidate.outputKey, candidate.contentHash);
    } else {
      video = await generate();
      if (snapshot.reshoot) {
        const saved =
          await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "outputKey"=${video.media.objectKey},"contentHash"=${video.media.contentHash},"mimeType"=${video.media.mimeType},"updatedAt"=now() WHERE id=${candidate.id} AND "leaseToken"=${token} AND status='PROCESSING'`;
        if (saved !== 1) throw new Error("重拍任务执行权已变化");
        merge = true;
        video = await assemble(video.media.objectKey, video.media.contentHash);
      }
    }
    async function assemble(outputKey: string, contentHash: string) {
      if (!snapshot.reshoot || !parent)
        throw new WritingHttpError("重拍原片不存在", 409);
      const [source, patch] = await Promise.all([
        privateDerivedFilePath(
          group.userId,
          parent.outputKey!,
          parent.contentHash!
        ),
        privateDerivedFilePath(group.userId, outputKey, contentHash),
      ]);
      const directory = await mkdtemp(join(tmpdir(), "board-reshoot-"));
      try {
        const output = join(directory, "reshoot.mp4");
        const duration = await mergeVideoBoardReshoot({
          source: source.file,
          replacement: patch.file,
          output,
          ...snapshot.reshoot,
        });
        const media = await savePrivateDerivedFile(
          group.userId,
          output,
          "video/mp4"
        );
        return { media, duration };
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
    async function generate() {
      const config = await getUserVideoConfig(
        group.userId,
        snapshot.configId,
        snapshot.configId ? { db: prisma, exact: true } : undefined
      );
      if (
        !config ||
        config.model !== snapshot.model ||
        config.protocol !== snapshot.protocol ||
        assetHash({
          baseUrl: config.baseUrl ?? "",
          apiKey: config.apiKey,
          authType: config.authType,
          extraConfig: config.extraConfig,
          protocol: config.protocol,
          model: config.model,
        }) !== snapshot.configIdentity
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
      const start = snapshot.card.startImageReferenceId
        ? resolved[0]
        : undefined;
      const references = start ? resolved.slice(1) : resolved;
      return generatePrivateShotVideo({
        workflow: "video-board",
        userId: group.userId,
        config,
        prompt: snapshot.submissionPrompt ?? snapshot.compiledPrompt,
        referencePromptCompiled: Boolean(snapshot.submissionPrompt),
        duration: snapshot.card.duration,
        aspectRatio: snapshot.card.aspectRatio,
        trim: false,
        image: start,
        references: references as Parameters<
          typeof generatePrivateShotVideo
        >[0]["references"],
        previousVideo:
          parent && !snapshot.reshoot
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
          await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "upstreamTaskId"=${taskId},"updatedAt"=now() WHERE id=${candidate.id} AND "leaseToken"=${token}`;
        },
      });
    }
    await prisma.$transaction(
      async (db) => {
        await requireVideoBoardProject(group.userId, group.projectId, db);
        if (parent) await readVideoBoardResult(group.userId, parent.id, db);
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
    const status = merge
      ? "MERGE_FAILED"
      : videoBoardFailureStatus(message, submitted);
    const safeError =
      status === "MERGE_FAILED"
        ? "已保留重拍片段。拼接未完成，可单独重试拼接。"
        : status === "UNKNOWN"
          ? "视频通道原任务待核对。请继续查询原任务，不能直接重复下单。"
          : /积分不足|图片|参考|配置|权限|用途|审核|请选择/u.test(message)
            ? message.slice(0, 240)
            : "视频生成失败，请检查模型通道后重试；本次积分将自动退回。";
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status=${status},error=${safeError},"leaseUntil"=NULL,"leaseToken"=NULL,"updatedAt"=now() WHERE id=${candidate.id} AND "leaseToken"=${token}`;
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
  operationId: string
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
  if (rows[0].status === "MERGE_FAILED") {
    await prisma.$transaction(async (db) => {
      await lockVideoBoard(db, projectId);
      const repeated = await db.$queryRaw<
        Array<{ attemptNumber: number }>
      >`SELECT "attemptNumber" FROM "VideoBoardRetry" WHERE "candidateId"=${resultId} AND "operationId"=${operationId}`;
      if (repeated.length) return;
      const updated =
        await db.$executeRaw`UPDATE "VideoBoardCandidate" SET status='QUEUED',error=NULL,"updatedAt"=now() WHERE id=${resultId} AND status='MERGE_FAILED' AND "outputKey" IS NOT NULL`;
      if (!updated)
        throw new WritingHttpError("拼接任务状态已更新，请刷新", 409);
      await db.$executeRaw`INSERT INTO "VideoBoardRetry" ("candidateId","operationId","attemptNumber") VALUES (${resultId},${operationId},${rows[0].attemptNumber})`;
    });
    return listVideoBoardGenerations(userId, projectId);
  }
  if (rows[0].status !== "FAILED")
    throw new WritingHttpError(
      "仅明确失败的候选可以重试，未知任务须查询原任务",
      409
    );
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
    await db.$executeRaw`INSERT INTO "VideoBoardAttempt" ("candidateId","attemptNumber",snapshot) VALUES (${resultId},${current[0].attemptNumber},${JSON.stringify(current[0])}::jsonb) ON CONFLICT DO NOTHING`;
    const group = await db.$queryRaw<
      BoardGenerationRow[]
    >`SELECT * FROM "VideoBoardGeneration" WHERE id=${current[0].groupId}`;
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
    await db.$executeRaw`INSERT INTO "VideoBoardRetry" ("candidateId","operationId","attemptNumber") VALUES (${resultId},${operationId},${next})`;
  });
  return listVideoBoardGenerations(userId, projectId);
}
