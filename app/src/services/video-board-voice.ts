import {
  readReviewStorage,
  requireReviewStorage,
} from "./director/reviewers/storage";
import { randomUUID, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import { getUserTTSConfig } from "@/lib/ai-config";
import { getSystemConfig } from "@/lib/system-config";
import { chargeCredits, refundCredits } from "@/lib/credits";
import { normalizeVoiceFamily } from "@/lib/tts-voice";
import { synthesizeSpeech } from "@/services/ai";
import {
  privateDerivedFilePath,
  savePrivateDerivedFile,
} from "@/services/assets/derived-media";
import { unknownResultNotice } from "@/lib/billing";
import { WritingHttpError } from "@/services/screenplay/errors";
import { readVideoBoardResult } from "./video-board-generation";
import {
  lockVideoBoard,
  requireVideoBoardProject,
  validateVideoBoardReferences,
} from "./video-board-store";
import {
  resolveVideoBoardVoiceLines,
  videoBoardVoiceRequestSchema,
  directorVoiceSource,
  voiceJobFailureStatus,
  type VideoBoardVoiceRequest,
  type VideoBoardResolvedVoiceLine,
} from "@/lib/video-board-voice";
import type { AIServiceConfig } from "@/types";
import type { VideoBoardReference } from "@/lib/video-board-references";

const execute = promisify(execFile);
type VoiceInput = {
  request: VideoBoardVoiceRequest;
  lines: VideoBoardResolvedVoiceLine[];
  configIdentity: string;
  references: VideoBoardReference[];
};
type VoiceJob = {
  id: string;
  userId: string;
  projectId: string;
  sourceResultId: string;
  status: string;
  input: VoiceInput;
  cost: number;
  error: string | null;
  resultId: string | null;
  leaseToken: string | null;
  updatedAt: Date;
};
const jobView = (job: VoiceJob) => ({
  id: job.id,
  sourceResultId: job.sourceResultId,
  status: job.status,
  error:
    job.status === "UNKNOWN"
      ? `${job.error ?? "配音结果不明。"}${unknownResultNotice(job.updatedAt)}`
      : (job.error ?? undefined),
  resultId: job.resultId ?? undefined,
});
const identity = (config: AIServiceConfig) =>
  assetHash({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    model: config.model,
    protocol: config.protocol,
    authType: config.authType,
    extraConfig: config.extraConfig,
  });

async function voiceConfig(userId: string, configId?: string) {
  if (
    configId &&
    !(await prisma.userAIConfig.findFirst({
      where: {
        id: configId,
        userId,
        isEnabled: true,
        provider: { category: "TTS", isActive: true },
      },
      select: { id: true },
    }))
  )
    throw new WritingHttpError(
      "所选配音通道已失效，请重新选择，不能自动改用其他通道",
      409
    );
  const config = await getUserTTSConfig(userId, configId);
  if (!config)
    throw new WritingHttpError("请先配置并选择角色对应的配音通道", 409);
  return config;
}
async function probe(file: string) {
  const { stdout } = await execute(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type,duration",
      "-of",
      "json",
      file,
    ],
    { timeout: 15_000, maxBuffer: 100_000 }
  );
  return JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type: string; duration?: string }>;
  };
}
const audioHash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

export async function listVideoBoardVoiceJobs(
  userId: string,
  projectId: string
) {
  await requireVideoBoardProject(userId, projectId);
  await requireReviewStorage("voice");
  const jobs = await prisma.$queryRaw<
    VoiceJob[]
  >`SELECT * FROM "VideoBoardVoiceJob" WHERE "userId"=${userId} AND "projectId"=${projectId} ORDER BY "createdAt" DESC LIMIT 100`;
  return { jobs: jobs.map(jobView) };
}

export async function submitVideoBoardVoice(
  userId: string,
  projectId: string,
  input: VideoBoardVoiceRequest
) {
  const request = videoBoardVoiceRequestSchema.parse(input),
    requestHash = assetHash(request);
  await requireVideoBoardProject(userId, projectId);
  await requireReviewStorage("voice");
  const previous = await prisma.$queryRaw<
    Array<VoiceJob & { requestHash: string }>
  >`SELECT * FROM "VideoBoardVoiceJob" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=${request.operationId}`;
  if (previous[0]) {
    if (previous[0].requestHash !== requestHash)
      throw new WritingHttpError("相同配音操作不能用于不同内容", 409);
    return { job: jobView(previous[0]) };
  }
  const result = await readVideoBoardResult(userId, request.resultId);
  if (result.projectId !== projectId)
    throw new WritingHttpError("视频结果不属于当前作品", 403);
  const media = await privateDerivedFilePath(
    userId,
    result.outputKey!,
    result.contentHash!
  );
  const metadata = await probe(media.file);
  const duration =
    Number(
      metadata.streams?.find((stream) => stream.codec_type === "video")
        ?.duration
    ) || Number(metadata.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0)
    throw new WritingHttpError("原视频时长待核对", 422);
  let lines: VideoBoardResolvedVoiceLine[];
  try {
    const source = directorVoiceSource(
      result.snapshot.card,
      result.snapshot.sourcePrompt
    );
    lines = resolveVideoBoardVoiceLines(
      source.prompt,
      result.snapshot.card.references,
      request.lines,
      duration
    );
    if (source.rows.length) {
      const positions = [
        ...source.prompt.matchAll(/(?:^|\n)对白（[^）]+）：([^\n]+)/gu),
      ].map((m) => m.index! + m[0].length - m[1].length);
      for (const line of lines) {
        const row = source.rows[positions.indexOf(line.start)];
        const voice = result.snapshot.card.references.find(
          (r) => r.id === line.referenceId
        );
        if (
          !row?.speakerId ||
          row.text !== line.text ||
          row.speakerId !== voice?.assetId ||
          (row.voiceRefId &&
            ![voice.id, voice.voiceId].includes(row.voiceRefId))
        )
          throw Error("配音角色或指定音色与原镜不一致，请核对本人音色。");
      }
    }
  } catch (error) {
    throw new WritingHttpError((error as Error).message, 409);
  }
  if (lines.some((line) => line.text.length > 5000))
    throw new WritingHttpError("每句配音最多5000字，请拆分卡片", 400);
  const references = result.snapshot.card.references.filter((ref) =>
    lines.some((line) => line.referenceId === ref.id)
  );
  await validateVideoBoardReferences(
    userId,
    projectId,
    {
      name: "配音",
      defaults: { duration: 8, aspectRatio: "9:16" },
      cards: [{ ...result.snapshot.card, prompt: "", references }],
    },
    prisma,
    true
  );
  const config = await voiceConfig(userId, request.ttsConfigId),
    family = normalizeVoiceFamily(config.protocol || config.baseUrl);
  if (
    !family ||
    lines.some((line) => normalizeVoiceFamily(line.provider) !== family)
  )
    throw new WritingHttpError(
      "配音通道与所选角色音色不兼容，请选择相同厂商通道",
      409
    );
  const rate = await getSystemConfig("COST_TTS_PER_100_CHARS");
  const cost = Math.max(
    1,
    Math.ceil(
      lines.reduce((total, line) => total + line.text.length, 0) / 100
    ) * rate
  );
  const frozen: VoiceInput = {
    request,
    lines,
    references,
    configIdentity: identity(config),
  };
  const job = await prisma.$transaction(
    async (db) => {
      await lockVideoBoard(db, projectId);
      await requireVideoBoardProject(userId, projectId, db);
      const replay = await db.$queryRaw<
        Array<VoiceJob & { requestHash: string }>
      >`SELECT * FROM "VideoBoardVoiceJob" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=${request.operationId}`;
      if (replay[0]) {
        if (replay[0].requestHash !== requestHash)
          throw new WritingHttpError("相同配音操作不能用于不同内容", 409);
        return replay[0];
      }
      const active = await db.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM "VideoBoardVoiceJob" WHERE "userId"=${userId} AND "sourceResultId"=${request.resultId} AND status IN ('QUEUED','PROCESSING','UNKNOWN') LIMIT 1`;
      if (active.length)
        throw new WritingHttpError(
          "这个视频已有配音任务在处理或待核对，请先读取原任务状态",
          409
        );
      await readVideoBoardResult(userId, request.resultId, db);
      const id = randomUUID();
      await chargeCredits(db, {
        userId,
        amount: cost,
        type: "GENERATE_TTS",
        source: "video-board-voice",
        sourceId: id,
      });
      const rows = await db.$queryRaw<
        VoiceJob[]
      >`INSERT INTO "VideoBoardVoiceJob" (id,"userId","projectId","operationId","requestHash","sourceResultId",input,cost) VALUES (${id},${userId},${projectId},${request.operationId},${requestHash},${request.resultId},${JSON.stringify(frozen)}::jsonb,${cost}) RETURNING *`;
      for (let ordinal = 0; ordinal < lines.length; ordinal++)
        await db.$executeRaw`INSERT INTO "VideoBoardVoiceLine" ("jobId",ordinal) VALUES (${id},${ordinal})`;
      return rows[0];
    },
    { timeout: 30_000 }
  );
  return { job: jobView(job) };
}

export async function mixVideoBoardVoice(input: {
  source: string;
  output: string;
  lines: Array<{ file: string; startMs: number }>;
  mixOriginalAudio: boolean;
}) {
  const metadata = await probe(input.source);
  const duration =
    Number(
      metadata.streams?.find((stream) => stream.codec_type === "video")
        ?.duration
    ) || Number(metadata.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0)
    throw new WritingHttpError("原视频无法读取", 422);
  const args = ["-v", "error", "-xerror", "-threads", "1", "-i", input.source];
  const filters: string[] = [],
    labels: string[] = [];
  if (
    input.mixOriginalAudio &&
    metadata.streams?.some((stream) => stream.codec_type === "audio")
  ) {
    filters.push("[0:a]aresample=48000,volume=0.35[original]");
    labels.push("[original]");
  }
  for (const [index, line] of input.lines.entries()) {
    const info = await probe(line.file),
      audio = info.streams?.find((stream) => stream.codec_type === "audio");
    const seconds = Number(audio?.duration) || Number(info.format?.duration);
    if (
      !audio ||
      !Number.isFinite(seconds) ||
      seconds <= 0 ||
      line.startMs + seconds * 1000 > duration * 1000 + 10
    )
      throw new WritingHttpError(
        `第${index + 1}句音轨超出视频时长，请调整台词或开始时间后重试`,
        422
      );
    args.push("-i", line.file);
    filters.push(
      `[${index + 1}:a]aresample=48000,adelay=${line.startMs}:all=1[v${index}]`
    );
    labels.push(`[v${index}]`);
  }
  if (!labels.length) throw new WritingHttpError("没有可合成的配音", 422);
  filters.push(
    `${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0,apad,atrim=duration=${duration}[mixed]`
  );
  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    "0:v:0",
    "-map",
    "[mixed]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-t",
    String(duration),
    "-movflags",
    "+faststart",
    "-y",
    input.output
  );
  await execute("ffmpeg", args, { timeout: 120_000, maxBuffer: 500_000 });
  const mixed = await probe(input.output);
  if (
    !mixed.streams?.some((stream) => stream.codec_type === "video") ||
    !mixed.streams.some((stream) => stream.codec_type === "audio")
  )
    throw new WritingHttpError("合成结果缺少视频或音轨", 422);
  return duration;
}

export async function runOneVideoBoardVoice() {
  if (!(await readReviewStorage()).voice) return false;
  // 仅未提交任何外部调用的过期任务可重排；已可能提交的任务保留UNKNOWN。
  await prisma.$executeRaw`UPDATE "VideoBoardVoiceJob" j SET status=CASE WHEN EXISTS (SELECT 1 FROM "VideoBoardVoiceLine" l WHERE l."jobId"=j.id AND l.status='SUBMITTING') THEN 'UNKNOWN' ELSE 'QUEUED' END,"leaseToken"=NULL,"leaseUntil"=NULL,error='配音执行中断，已保存输入；外部提交未知时请核对原通道。' WHERE j.status='PROCESSING' AND j."leaseUntil"<now()`;
  const refunds = await prisma.$queryRaw<
    VoiceJob[]
  >`SELECT * FROM "VideoBoardVoiceJob" WHERE status='FAILED' AND refunded=false LIMIT 1`;
  if (refunds[0]) {
    await refundCredits({
      userId: refunds[0].userId,
      amount: refunds[0].cost,
      source: "video-board-voice",
      sourceId: refunds[0].id,
    });
    await prisma.$executeRaw`UPDATE "VideoBoardVoiceJob" SET refunded=true WHERE id=${refunds[0].id} AND status='FAILED'`;
    return true;
  }
  const token = randomUUID();
  const claimed = await prisma.$queryRaw<
    VoiceJob[]
  >`UPDATE "VideoBoardVoiceJob" SET status='PROCESSING',"leaseToken"=${token},"leaseUntil"=now()+interval '120 seconds',"updatedAt"=now(),error=NULL WHERE id=(SELECT id FROM "VideoBoardVoiceJob" WHERE status='QUEUED' ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 1) AND status='QUEUED' RETURNING *`;
  const job = claimed[0];
  if (!job) return false;
  let submitting = false;
  const directory = await mkdtemp(join(tmpdir(), "video-board-voice-"));
  const heartbeat = setInterval(() => {
    void prisma.$executeRaw`UPDATE "VideoBoardVoiceJob" SET "leaseUntil"=now()+interval '120 seconds',"updatedAt"=now() WHERE id=${job.id} AND "leaseToken"=${token}`.catch(
      () => {}
    );
  }, 25_000);
  heartbeat.unref();
  try {
    const result = await readVideoBoardResult(job.userId, job.sourceResultId);
    if (result.projectId !== job.projectId)
      throw new WritingHttpError("视频所属作品已变化", 409);
    const config = await voiceConfig(job.userId, job.input.request.ttsConfigId);
    if (identity(config) !== job.input.configIdentity)
      throw new WritingHttpError("配音通道账号或端点已变化，请核对原任务", 409);
    await validateVideoBoardReferences(
      job.userId,
      job.projectId,
      {
        name: "配音",
        defaults: { duration: 8, aspectRatio: "9:16" },
        cards: [
          {
            ...result.snapshot.card,
            prompt: "",
            references: job.input.references,
          },
        ],
      },
      prisma,
      true
    );
    const audioFiles: Array<{ file: string; startMs: number }> = [];
    for (const [ordinal, line] of job.input.lines.entries()) {
      const stored = await prisma.$queryRaw<
        Array<{
          status: string;
          audio: Uint8Array | null;
          contentHash: string | null;
        }>
      >`SELECT status,audio,"contentHash" FROM "VideoBoardVoiceLine" WHERE "jobId"=${job.id} AND ordinal=${ordinal}`;
      if (stored[0]?.status === "SUBMITTING") {
        submitting = true;
        throw new Error("原语音提交结果未知，不能重复提交");
      }
      let bytes: Buffer;
      if (stored[0]?.audio) {
        bytes = Buffer.from(stored[0].audio);
        if (audioHash(bytes) !== stored[0].contentHash)
          throw new Error("已保存的配音校验失败");
      } else {
        const locked =
          await prisma.$executeRaw`UPDATE "VideoBoardVoiceLine" SET status='SUBMITTING' WHERE "jobId"=${job.id} AND ordinal=${ordinal} AND status='QUEUED' AND EXISTS (SELECT 1 FROM "VideoBoardVoiceJob" WHERE id=${job.id} AND "leaseToken"=${token} AND status='PROCESSING')`;
        if (!locked) throw new Error("配音任务执行权已变化");
        submitting = true;
        bytes = await synthesizeSpeech({
          text: line.text,
          voiceId: line.voiceId,
          config,
          speed: 1,
        });
        if (!bytes.length || bytes.length > 10 * 1024 * 1024) {
          submitting = false;
          throw new Error("语音输出为空或超过大小上限");
        }
        await prisma.$executeRaw`UPDATE "VideoBoardVoiceLine" SET status='COMPLETED',audio=${bytes},"contentHash"=${audioHash(bytes)} WHERE "jobId"=${job.id} AND ordinal=${ordinal}`;
        submitting = false;
      }
      const file = join(directory, `voice-${ordinal}.audio`);
      await writeFile(file, bytes, { mode: 0o600 });
      audioFiles.push({ file, startMs: line.startMs });
    }
    const original = await privateDerivedFilePath(
        job.userId,
        result.outputKey!,
        result.contentHash!
      ),
      output = join(directory, "mixed.mp4");
    const duration = await mixVideoBoardVoice({
      source: original.file,
      output,
      lines: audioFiles,
      mixOriginalAudio: job.input.request.mixOriginalAudio,
    });
    const media = await savePrivateDerivedFile(job.userId, output, "video/mp4");
    await prisma.$transaction(
      async (db) => {
        await lockVideoBoard(db, job.projectId);
        await readVideoBoardResult(job.userId, job.sourceResultId, db);
        const active = await db.$queryRaw<
          Array<{ id: string }>
        >`SELECT id FROM "VideoBoardVoiceJob" WHERE id=${job.id} AND "leaseToken"=${token} AND status='PROCESSING' FOR UPDATE`;
        if (!active.length) throw new Error("配音任务租约已变化");
        const groupId = randomUUID(),
          resultId = randomUUID();
        const snapshot = {
          ...result.snapshot,
          parentResultId: result.id,
          soundStrategy: "post-production",
          voiceManifest: {
            lines: job.input.lines,
            references: job.input.references,
            mixOriginalAudio: job.input.request.mixOriginalAudio,
            configIdentity: job.input.configIdentity,
          },
          inputHash: assetHash({
            parent: result.id,
            request: job.input.request,
          }),
        };
        await db.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot,status) VALUES (${groupId},${job.userId},${job.projectId},${`voice:${job.id}`},${assetHash(job.input)},${result.cardId},${result.snapshot.card.version ?? 1},${JSON.stringify(snapshot)}::jsonb,'COMPLETED')`;
        await db.$executeRaw`INSERT INTO "VideoBoardCandidate" (id,"groupId",ordinal,status,"outputKey","contentHash","mimeType",duration,cost,charged) VALUES (${resultId},${groupId},0,'COMPLETED',${media.objectKey},${media.contentHash},${media.mimeType},${Math.round(duration)},0,false)`;
        await db.$executeRaw`UPDATE "VideoBoardVoiceJob" SET status='COMPLETED',"resultId"=${resultId},"leaseToken"=NULL,"leaseUntil"=NULL,"updatedAt"=now() WHERE id=${job.id} AND "leaseToken"=${token}`;
      },
      { timeout: 30_000 }
    );
  } catch (error) {
    const status = voiceJobFailureStatus((error as Error).message, submitting);
    const message =
      status === "UNKNOWN"
        ? "语音通道提交结果待核对，已保留原输入，请核对原通道，勿重复下单。"
        : error instanceof WritingHttpError
          ? error.message
          : "配音合成未完成，输入已保留，请检查通道或音轨时长后重试。";
    await prisma.$executeRaw`UPDATE "VideoBoardVoiceJob" SET status=${status},error=${message},"leaseToken"=NULL,"leaseUntil"=NULL,"updatedAt"=now() WHERE id=${job.id} AND "leaseToken"=${token}`;
  } finally {
    clearInterval(heartbeat);
    await rm(directory, { recursive: true, force: true });
  }
  return true;
}
