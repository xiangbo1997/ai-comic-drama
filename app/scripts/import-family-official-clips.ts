/**
 * 一次性外部成片导入；不生成、不计站内生成费、不改旧任务或尝试。
 * 先准备 manifest 与独立实际审片证据，再运行 --check；--apply 才写入。
 * 从 app 目录运行，数据库与私库环境须与原项目一致。详见同目录生产文档。
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import { videoBoardDocumentSchema } from "@/lib/video-board";
import {
  compileVideoBoardPrompt,
  VideoBoardReferenceZ,
} from "@/lib/video-board-references";
import {
  savePrivateDerivedFile,
  privateDerivedFilePath,
} from "@/services/assets/derived-media";
import {
  savePrivateAssetImage,
  readPrivateAssetImage,
} from "@/services/assets/private-media";
import { resolveVideoBoardImage } from "@/services/video-board-media";
import { readVideoBoardResult } from "@/services/video-board-generation";
import {
  lockVideoBoard,
  readVideoBoardRow,
  saveVideoBoardWorkspace,
  validateVideoBoardReferences,
} from "@/services/video-board-store";

const PROJECT = "cmxhrnnlb0000ya320a27qs5l";
const CANVAS = "18990270701580";
const CONFIG = "cmxgx5giw0001wb326jn8hs2x";
const MODEL = "seedance2.0_fast_vision";
const ROOT = path.resolve(
  process.cwd(),
  "../docs/productions/family-ethics-20261210"
);
const MANIFEST = "generation-receipts/official-native-import-manifest.json";
const fixed = {
  C05: { index: 4, key: "E01/R05", seconds: 10 },
  C07: { index: 6, key: "E01/R07", seconds: 6 },
  C10: { index: 9, key: "E01/R10", seconds: 9 },
} as const;
const sha = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const fileSchema = z
  .object({ path: z.string().min(1), sha256: hashSchema })
  .strict();
const reviewSchema = z
  .object({
    role: z.enum(["A", "B"]),
    reviewer: z.string().min(1),
    independent: z.literal(true),
    decision: z.enum(["pass", "pass_with_limits"]),
    blockingP1: z.array(z.string()).length(0),
    fullVideoWatched: z.boolean().nullable(),
    fullAudioListened: z.boolean().nullable(),
    encodedFramesChecked: z.literal(true),
    audioTracksChecked: z.literal(true),
    asrChecked: z.literal(true),
    asrEvidence: fileSchema,
    limitations: z.array(z.string()),
    mp4Sha256: hashSchema,
    evidence: fileSchema,
  })
  .strict();
const manifestSchema = z
  .object({
    schema: z.literal("family-official-native-import-v1"),
    projectId: z.literal(PROJECT),
    canvasId: z.literal(CANVAS),
    baselineBoardVersion: z.literal(12),
    baselineBoardSha256: hashSchema,
    clips: z
      .array(
        z
          .object({
            card: z.enum(["C05", "C07", "C10"]),
            cardId: z.string().min(1),
            receipt: fileSchema
              .extend({ runId: z.string().min(1), nodeId: z.string().min(1) })
              .strict(),
            promptFile: fileSchema,
            submittedPrompt: z.string().min(1),
            mp4: fileSchema
              .extend({
                durationMs: z.number().int().positive(),
                audioStreams: z.number().int().positive(),
              })
              .strict(),
            references: z
              .array(
                z
                  .object({
                    token: z.string().regex(/^\{\{[^{}]+\}\}$/u),
                    original: fileSchema,
                    reference: VideoBoardReferenceZ.strict(),
                    // 原 PNG 与站内私库 JPEG 可以不同；须逐项明确，不能声称后者送入 CLI。
                    nativeDifference: z.string().min(1),
                    registerActualTailUpload: z.boolean().optional(),
                  })
                  .strict()
              )
              .min(1),
            reviews: z.array(reviewSchema).length(2),
          })
          .strict()
      )
      .min(1)
      .max(3),
  })
  .strict();
type Manifest = z.infer<typeof manifestSchema>;
type Clip = Manifest["clips"][number];
type ReceiptItem = {
  key: string;
  runId: string;
  nodeId: string;
  state?: string;
  status?: string;
  credits?: { deducted?: number; settlementStatus?: number };
};
const execute = promisify(execFile);
function requireThat(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function verifiedFile(file: z.infer<typeof fileSchema>) {
  requireThat(!path.isAbsolute(file.path), "证据路径必须相对生产目录");
  const root = await realpath(ROOT);
  const absolute = await realpath(path.resolve(ROOT, file.path));
  requireThat(absolute.startsWith(root + path.sep), "证据路径超出本制作目录");
  const bytes = await readFile(absolute);
  requireThat(sha(bytes) === file.sha256, `文件哈希不一致：${file.path}`);
  return { absolute, bytes };
}
async function verifyClip(clip: Clip) {
  const target = fixed[clip.card];
  requireThat(
    clip.mp4.path === `out/E01/${clip.card}.official.mp4`,
    "只允许固定的三条官方补齐 MP4 路径"
  );
  requireThat(
    clip.promptFile.path === `shots/${clip.card}-official-fallback.md`,
    "提示词文件不属于固定补齐段落"
  );
  const prompt = await verifiedFile(clip.promptFile);
  requireThat(
    prompt.bytes.toString().trimEnd() === clip.submittedPrompt.trimEnd(),
    "实际提交提示词与来源稿件不一致"
  );
  const rawReceipt = await verifiedFile(clip.receipt);
  const receipt = JSON.parse(rawReceipt.bytes.toString()) as {
    context?: { projectId?: string };
    data?: { items?: ReceiptItem[] };
  };
  requireThat(
    receipt.context?.projectId === CANVAS,
    "CLI receipt 不属于指定画布"
  );
  const item = receipt.data?.items?.find(
    (entry) =>
      entry.key === target.key &&
      entry.runId === clip.receipt.runId &&
      entry.nodeId === clip.receipt.nodeId
  );
  requireThat(
    item && (item.state ?? item.status) === "succeeded",
    "CLI 结果尚未明确 succeeded；失败或未知均不可导入"
  );
  requireThat(
    typeof item.credits?.deducted === "number" &&
      item.credits.deducted >= 0 &&
      item.credits.settlementStatus === 1,
    "缺少明确的即梦实扣与结算凭据"
  );
  requireThat(
    new Set(clip.reviews.map((review) => review.role)).size === 2 &&
      new Set(clip.reviews.map((review) => review.reviewer)).size === 2,
    "必须由两名不同复核者独立实际审片"
  );
  for (const review of clip.reviews) {
    requireThat(review.mp4Sha256 === clip.mp4.sha256, "审片报告未绑定当前 MP4");
    const evidence = await verifiedFile(review.evidence);
    requireThat(
      evidence.bytes.toString().includes(clip.mp4.sha256),
      "审片证据正文没有当前 MP4 哈希"
    );
    const asr = await verifiedFile(review.asrEvidence);
    requireThat(
      asr.bytes.toString().includes(clip.mp4.sha256),
      "ASR证据未绑定当前MP4哈希"
    );
    if (review.fullVideoWatched !== true || review.fullAudioListened !== true) {
      requireThat(
        review.decision === "pass_with_limits" && review.limitations.length > 0,
        "完整观看或主观听审未知时，须保留限制并使用pass_with_limits"
      );
    }
  }
  let nativePrompt = clip.submittedPrompt;
  const tokens = [...new Set(nativePrompt.match(/\{\{[^{}]+\}\}/gu) ?? [])];
  requireThat(
    tokens.length === clip.references.length &&
      new Set(clip.references.map((r) => r.token)).size === tokens.length,
    "CLI 引用标记与原图清单不一一对应"
  );
  for (const ref of clip.references) {
    requireThat(
      tokens.includes(ref.token) && ref.reference.type === "image",
      "仅允许实际提交的普通图片引用"
    );
    requireThat(
      ref.original.path.startsWith("cast/") &&
        ref.original.path.endsWith(".png"),
      "CLI 原图须是本制作 cast 下的原始 PNG"
    );
    await verifiedFile(ref.original);
    nativePrompt = nativePrompt.split(ref.token).join(ref.reference.alias);
    if (ref.registerActualTailUpload) {
      requireThat(
        clip.card === "C10" && ref.original.path === "cast/C09-actual-tail.png",
        "仅可单独登记 C10 的实际尾帧普通参考图"
      );
      const uploadId = `family-official-C09-${ref.original.sha256.slice(0, 20)}`;
      requireThat(
        ref.reference.mediaId === `upload:${uploadId}` &&
          ref.reference.contentHash === ref.original.sha256,
        "实际尾帧上传引用须使用固定 ID 与原 PNG 哈希"
      );
      requireThat(
        !ref.reference.assetId &&
          !ref.reference.revisionId &&
          !ref.reference.variantId,
        "普通上传不可伪装成资产版本"
      );
    }
  }
  const mp4 = await verifiedFile(clip.mp4);
  const { stdout } = await execute(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type,codec_name,duration,width,height,sample_rate,channels",
      "-of",
      "json",
      mp4.absolute,
    ],
    { timeout: 30_000 }
  );
  const probe = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type: string;
      duration?: string;
      width?: number;
      height?: number;
    }>;
  };
  const video = probe.streams?.find((stream) => stream.codec_type === "video");
  const durationMs = Math.round(
    Number(video?.duration ?? probe.format?.duration) * 1000
  );
  requireThat(
    video &&
      Number.isFinite(durationMs) &&
      Math.abs(durationMs - clip.mp4.durationMs) <= 2,
    "实际编码时长与 manifest 不一致"
  );
  requireThat(
    Math.abs(durationMs - target.seconds * 1000) <= 1000,
    "实际时长偏离已授权段长"
  );
  requireThat(
    probe.streams?.filter((stream) => stream.codec_type === "audio").length ===
      clip.mp4.audioStreams,
    "实际音轨数与审片绑定不一致"
  );
  requireThat(
    video.width &&
      video.height &&
      Math.abs(video.width / video.height - 9 / 16) < 0.01,
    "实际画幅不是已确认竖屏9:16"
  );
  // 全片音视频解码只补充技术核验，不替代 A/B 实际观看及听审。
  await execute(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-threads",
      "1",
      "-i",
      mp4.absolute,
      "-map",
      "0:v:0",
      "-map",
      "0:a",
      "-f",
      "null",
      "-",
    ],
    { timeout: 120_000, maxBuffer: 1024 * 1024 }
  );
  requireThat(
    sha(await readFile(mp4.absolute)) === clip.mp4.sha256,
    "核验期间 MP4 已发生变化"
  );
  return { clip, nativePrompt, item, probe, durationMs, file: mp4.absolute };
}

async function main() {
  requireThat(
    process.argv.length === 3 &&
      ["--check", "--apply"].includes(process.argv[2]),
    "用法：pnpm exec tsx scripts/import-family-official-clips.ts --check|--apply（默认不写入）"
  );
  requireThat(path.basename(process.cwd()) === "app", "须从仓库 app 目录执行");
  const apply = process.argv[2] === "--apply";
  const manifestBytes = await readFile(path.join(ROOT, MANIFEST));
  const manifest = manifestSchema.parse(JSON.parse(manifestBytes.toString()));
  const manifestSha256 = sha(manifestBytes);
  const operationId = `external-cli-import:${manifestSha256}`;
  requireThat(
    new Set(manifest.clips.map((clip) => clip.card)).size ===
      manifest.clips.length,
    "导入段落重复"
  );
  const project = await prisma.project.findUnique({
    where: { id: PROJECT },
    select: { userId: true },
  });
  requireThat(project, "指定原项目不存在");
  const userId = project.userId;
  const config = await prisma.userAIConfig.findFirst({
    where: { id: CONFIG, userId },
    include: { provider: true },
  });
  requireThat(
    config?.selectedModel === MODEL &&
      (config.apiProtocol ?? config.provider.apiProtocol) === "jimeng-cli",
    "原生官方配置或所有者不一致"
  );
  const prepared: Array<Awaited<ReturnType<typeof verifyClip>>> = [];
  for (const clip of manifest.clips) prepared.push(await verifyClip(clip));
  const baseline = await readVideoBoardRow(PROJECT);
  requireThat(baseline, "原视频画板不存在");
  const document = videoBoardDocumentSchema.parse(baseline.document);
  requireThat(document.cards.length === 10, "画板卡片数已变化，停止导入");
  const desired = videoBoardDocumentSchema.parse(document);
  for (const item of prepared) {
    const old = desired.cards[fixed[item.clip.card].index];
    requireThat(old.id === item.clip.cardId, "当前卡 ID 与固定位置不一致");
    const {
      predecessorCardId: _predecessor,
      startImageReferenceId: _start,
      ...base
    } = old;
    desired.cards[fixed[item.clip.card].index] = {
      ...base,
      prompt: item.nativePrompt,
      references: item.clip.references.map((r) => r.reference),
      videoConfigId: CONFIG,
      duration: fixed[item.clip.card].seconds,
      aspectRatio: "9:16",
      candidateCount: 1,
    };
  }
  const withoutVersions = (value: typeof document) => ({
    ...value,
    cards: value.cards.map(({ version: _version, ...card }) => card),
  });
  const alreadySaved =
    assetHash(withoutVersions(document)) ===
    assetHash(withoutVersions(desired));
  const savedOperations = await prisma.$queryRaw<
    Array<{ receipt: { version: number; document: unknown } }>
  >`SELECT receipt FROM "VideoBoardOperation" WHERE "boardId"=${PROJECT} AND "userId"=${userId} AND action='save' AND "operationId"=${operationId}`;
  const previousSave = savedOperations[0]?.receipt;
  if (previousSave) {
    requireThat(
      alreadySaved &&
        baseline.version === previousSave.version &&
        assetHash(document) === assetHash(previousSave.document),
      "上次导入保存后画板又有编辑，停止重入以保留当前修改"
    );
  } else {
    requireThat(
      baseline.version === manifest.baselineBoardVersion &&
        assetHash(document) === manifest.baselineBoardSha256,
      "当前画板已变化；须重新比对基线，不能覆盖用户编辑"
    );
  }
  // 上传登记使用原 PNG，原资产 JPEG 不动；稳定 ID 允许失败后续跑。
  for (const { clip } of prepared)
    for (const ref of clip.references) {
      if (ref.registerActualTailUpload) {
        const id = ref.reference.mediaId!.slice(7);
        const prior = await prisma.$queryRaw<
          Array<{ userId: string; projectId: string; contentHash: string }>
        >`SELECT "userId","projectId","contentHash" FROM "VideoBoardUpload" WHERE id=${id}`;
        if (prior[0])
          requireThat(
            prior[0].userId === userId &&
              prior[0].projectId === PROJECT &&
              prior[0].contentHash === ref.original.sha256,
            "尾帧参考登记冲突"
          );
        else if (apply) {
          const source = await verifiedFile(ref.original);
          const media = await savePrivateAssetImage(
            userId,
            source.bytes,
            "image/png"
          );
          requireThat(
            media.contentHash === ref.reference.contentHash,
            "私库原图哈希不一致"
          );
          await prisma.$executeRaw`INSERT INTO "VideoBoardUpload" (id,"userId","projectId",name,"objectKey","contentHash","mimeType") VALUES (${id},${userId},${PROJECT},${ref.reference.name},${media.objectKey},${media.contentHash},${media.mimeType}) ON CONFLICT (id) DO NOTHING`;
        } else continue;
      }
      const resolved = await resolveVideoBoardImage(
        userId,
        PROJECT,
        ref.reference
      );
      await readPrivateAssetImage(
        userId,
        resolved.outputKey,
        resolved.outputHash
      );
    }
  if (!apply) {
    console.log(
      JSON.stringify(
        {
          mode: "check",
          projectId: PROJECT,
          manifestSha256,
          clips: prepared.map((p) => ({
            card: p.clip.card,
            runId: p.clip.receipt.runId,
            durationMs: p.durationMs,
          })),
          boardSaveRequired: !alreadySaved,
          note: "只读核验；待登记的C09普通参考图仅核对原PNG，无站内写入",
        },
        null,
        2
      )
    );
    return;
  }
  const saved = alreadySaved
    ? { version: baseline.version, document }
    : await saveVideoBoardWorkspace(userId, PROJECT, {
        action: "save",
        operationId,
        expectedVersion: baseline.version,
        document: desired,
      });
  const media: Array<Awaited<ReturnType<typeof savePrivateDerivedFile>>> = [];
  for (const item of prepared) {
    const file = await savePrivateDerivedFile(userId, item.file, "video/mp4");
    requireThat(
      file.contentHash === item.clip.mp4.sha256,
      "私库保存后的 MP4 哈希不一致"
    );
    media.push(file);
  }
  const results = await prisma.$transaction(
    async (db) => {
      await lockVideoBoard(db, PROJECT);
      const current = await readVideoBoardRow(PROJECT, db);
      requireThat(
        current?.version === saved.version &&
          assetHash(videoBoardDocumentSchema.parse(current.document)) ===
            assetHash(saved.document),
        "保存后画板已被其他操作修改，停止绑定"
      );
      await validateVideoBoardReferences(
        userId,
        PROJECT,
        saved.document,
        db,
        true
      );
      const output = [];
      for (const [index, item] of prepared.entries()) {
        const card = saved.document.cards[fixed[item.clip.card].index];
        const compiled = compileVideoBoardPrompt(card.prompt, card.references);
        requireThat(
          compiled.unresolved.length === 0,
          "原生别名转换后仍有未绑定引用"
        );
        const resolved = [];
        for (const ref of compiled.attachments)
          resolved.push(await resolveVideoBoardImage(userId, PROJECT, ref, db));
        const externalOrigin = {
          kind: "external-cli-generated-result",
          label: "外部CLI生成结果",
          provider: "jimeng official",
          canvasId: CANVAS,
          key: fixed[item.clip.card].key,
          runId: item.clip.receipt.runId,
          nodeId: item.clip.receipt.nodeId,
          receipt: item.clip.receipt,
          receiptItem: item.item,
          manifest: { path: MANIFEST, sha256: manifestSha256 },
          submittedPrompt: item.clip.submittedPrompt,
          promptFile: item.clip.promptFile,
          references: item.clip.references,
          mp4: {
            ...item.clip.mp4,
            actualDurationMs: item.durationMs,
            probe: item.probe,
          },
          reviews: item.clip.reviews,
          billing: {
            nativeImportCost: 0,
            nativeCreditsCharged: false,
            externalDeductedCredits: item.item.credits!.deducted,
            externalSettlementStatus: item.item.credits!.settlementStatus,
            note: "站内0仅指已有MP4导入，外部生成实扣以原CLI receipt为准",
          },
          nativeCompilationUse:
            "站内展示与版本绑定；CLI实际收到上述原文及原PNG，未收到私库替代JPEG或站内编译附文",
        };
        const inputHash = assetHash({
          domain: "external-cli-import-v1",
          card,
          externalOrigin,
        });
        const snapshot = {
          ...compiled,
          card,
          resolved,
          compilerVersion: "external-cli-import-v1",
          submissionPrompt: item.clip.submittedPrompt,
          configId: CONFIG,
          model: MODEL,
          protocol: "jimeng-cli",
          configIdentity: assetHash({
            domain: "external-cli-import-v1",
            configId: CONFIG,
            model: MODEL,
          }),
          boardVersion: saved.version,
          inputHash,
          soundStrategy: "picture-only",
          externalOrigin,
        };
        const groupId = `family-ext-${inputHash.slice(0, 40)}`;
        const candidateId = `${groupId}-1`;
        const prior = await db.$queryRaw<
          Array<{ requestHash: string; snapshot: unknown }>
        >`SELECT "requestHash",snapshot FROM "VideoBoardGeneration" WHERE id=${groupId}`;
        if (prior[0])
          requireThat(
            prior[0].requestHash === manifestSha256 &&
              assetHash(prior[0].snapshot) === assetHash(snapshot),
            "已有导入记录与本次证据冲突"
          );
        else {
          await db.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot,status) VALUES (${groupId},${userId},${PROJECT},${operationId},${manifestSha256},${card.id},${card.version!},${JSON.stringify(snapshot)}::jsonb,'COMPLETED')`;
          await db.$executeRaw`INSERT INTO "VideoBoardCandidate" (id,"groupId",ordinal,status,"upstreamTaskId","outputKey","contentHash","mimeType",duration,cost,charged,"attemptNumber") VALUES (${candidateId},${groupId},1,'COMPLETED',${item.clip.receipt.runId},${media[index].objectKey},${media[index].contentHash},'video/mp4',${Math.round(item.durationMs / 1000)},0,false,1)`;
        }
        const result = await readVideoBoardResult(userId, candidateId, db);
        requireThat(
          result.contentHash === item.clip.mp4.sha256 &&
            result.cost === 0 &&
            !result.charged &&
            result.upstreamTaskId === item.clip.receipt.runId,
          "导入候选状态或来源冲突"
        );
        await privateDerivedFilePath(
          userId,
          result.outputKey!,
          result.contentHash!
        );
        output.push({
          card: item.clip.card,
          groupId,
          candidateId,
          contentHash: result.contentHash,
          url: `/api/video-board-results/${candidateId}/content`,
        });
      }
      return output;
    },
    { timeout: 30_000 }
  );
  console.log(
    JSON.stringify(
      {
        mode: "applied",
        projectId: PROJECT,
        boardVersion: saved.version,
        manifestSha256,
        results,
        note: "导入完成；采用和导出仍走原生操作。旧任务及其UNKNOWN状态、原尝试完全保留。",
      },
      null,
      2
    )
  );
}
main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
