import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { promisify } from "node:util";
import { assetHash } from "@/lib/assets/contracts";
import {
  JIMENG_CANVAS_MODEL,
  planJimengCanvas,
  type JimengCanvasCheck,
  type JimengCanvasClip,
  type JimengVideoState,
} from "@/lib/jimeng-canvas-plan";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { videoBoardDocumentSchema } from "@/lib/video-board";
import { JimengCliError } from "@/services/ai/providers/jimeng-cli-command";
import { savePrivateDerivedFile } from "@/services/assets/derived-media";
import { WritingHttpError } from "@/services/screenplay/errors";
import type { Snapshot } from "@/services/video-board-generation";
import { resolveVideoBoardImage } from "@/services/video-board-media";
import {
  lockVideoBoard,
  requireVideoBoardProject,
} from "@/services/video-board-store";
import {
  clipHash,
  jimengCommand,
  LEASE_MS,
  load,
  readJimengCanvas,
  record,
  requireOwner,
  savedOf,
  sourceOf,
  text,
} from "./import";

const log = createLogger("services:jimeng-collect");
const execute = promisify(execFile);

/** 找到导入时的那一版卡片。画板后来改过时，视频仍归到当时的版本。 */
async function importedClip(
  projectId: string,
  loaded: Awaited<ReturnType<typeof load>>,
  clip: JimengCanvasClip,
  source: { version: number; hash: string }
) {
  const cards = loaded.board.document.cards;
  if (clipHash(clip) === source.hash)
    return { clip, card: cards.find((card) => card.id === clip.cardId)! };
  const [row] = await prisma.$queryRaw<Array<{ document: unknown }>>`
    SELECT document FROM "VideoBoardRevision"
    WHERE "boardId"=${loaded.board.id} AND version=${source.version}`;
  const document = videoBoardDocumentSchema.safeParse(row?.document);
  if (!document.success)
    throw new WritingHttpError(
      "找不到导入时的分镜版本，请重新导入后生成。",
      409
    );
  const card = document.data.cards.find((item) => item.id === clip.cardId)!;
  const old = planJimengCanvas(document.data, loaded.episode).clips.find(
    (item) => item.cardId === clip.cardId
  )!;
  return { clip: old, card };
}

/** 核对下载的文件能播放，返回整秒时长。 */
async function videoSeconds(file: string) {
  try {
    const { stdout } = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_type:format=duration",
        "-of",
        "json",
        file,
      ],
      { timeout: 15_000 }
    );
    const probe = JSON.parse(stdout);
    const seconds = Number(probe.format?.duration);
    if (probe.streams?.length && seconds > 0)
      return Math.max(1, Math.round(seconds));
  } catch {
    // 统一按下载不完整处理。
  }
  throw new WritingHttpError("下载的视频不完整，请再取一次。", 502);
}

function stateOf(status: string, selected?: string): JimengVideoState {
  if (/fail|error|cancel|expire|reject/iu.test(status))
    return selected ? "done" : "failed";
  if (selected && /success|succeed|complete|done|ready/iu.test(status))
    return "done";
  if (!status || /^(?:empty|ready|idle)$/iu.test(status))
    return selected ? "done" : "idle";
  // 官方没有列出全部状态。不认识的按还在生成处理，下次再查。
  return "generating";
}

async function collect(
  userId: string,
  projectId: string,
  cardId: string,
  loaded: Awaited<ReturnType<typeof load>>
): Promise<JimengVideoState> {
  const jimengProjectId = loaded.link!.jimengProjectId!;
  const current = loaded.clips.find((clip) => clip.cardId === cardId)!;
  const source = sourceOf(savedOf(loaded.link), current.key)!;
  const target = ["--project-id", jimengProjectId, "--key", current.key];
  // node get 会顺带查询一次正在生成的任务，不会重新提交。
  const { data } = await jimengCommand(["node", "get", ...target, "--full"]);
  const node = record(data.state);
  const selected = text(node.selectedAssetId);
  const state = stateOf(text(node.status) ?? "", selected);
  if (!selected) return state;
  if (selected === source.stale)
    return state === "generating" ? state : "outdated";
  const collected = async (assetId: string) =>
    (
      await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "VideoBoardGeneration"
        WHERE "userId"=${userId} AND "projectId"=${projectId}
          AND "operationId"=${`jimeng:${assetId}`} AND "cardId"=${cardId}`
    ).length > 0;
  if (await collected(selected)) return state;

  const { clip, card } = await importedClip(projectId, loaded, current, source);
  const used = new Set(clip.references.map((ref) => ref.referenceId));
  const attachments = card.references.filter((ref) => used.has(ref.id));
  const resolved = [];
  for (const ref of attachments)
    resolved.push(await resolveVideoBoardImage(userId, projectId, ref));
  const directory = await realpath(
    await mkdtemp(join(tmpdir(), "jimeng-video-"))
  );
  try {
    const { data: saved } = await jimengCommand(
      ["node", "download", ...target, "--out", join(directory, "clip.mp4")],
      { timeoutMs: 240_000 }
    );
    const file = await realpath(
      text(saved.localPath) ?? join(directory, "clip.mp4")
    );
    if (!file.startsWith(directory + sep))
      throw new JimengCliError("CLI_INVALID_RESPONSE");
    // 下载期间作者可能换选了另一条，以实际下载的那条为准。
    const assetId = text(saved.assetId) ?? selected;
    if (await collected(assetId)) return state;
    const duration = await videoSeconds(file);
    const media = await savePrivateDerivedFile(userId, file, "video/mp4");
    const generation = record(record(data.config).generation);
    const prompt = text(generation.prompt) ?? clip.prompt;
    const model = text(generation.modelId) ?? JIMENG_CANVAS_MODEL;
    const snapshot: Snapshot = {
      qualityPolicy: "v1",
      queueVersion: 2,
      card,
      sourcePrompt: card.prompt,
      compiledPrompt: prompt,
      submissionPrompt: prompt,
      compilerVersion: "jimeng-canvas-v1",
      attachments,
      occurrences: [],
      resolved,
      model,
      protocol: "jimeng-canvas",
      configIdentity: "jimeng-canvas",
      boardVersion: source.version,
      inputHash: assetHash({ card, prompt, resolved, model, assetId }),
      soundStrategy: "native",
    };
    await prisma.$transaction(async (db) => {
      await lockVideoBoard(db, projectId);
      await requireVideoBoardProject(userId, projectId, db);
      const id = randomUUID();
      const added = await db.$executeRaw`
        INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot,status)
        VALUES (${id},${userId},${projectId},${`jimeng:${assetId}`},${assetHash(["jimeng", assetId])},${cardId},${card.version ?? source.version},${JSON.stringify(snapshot)}::jsonb,'COMPLETED')
        ON CONFLICT DO NOTHING`;
      if (!added) return;
      await db.$executeRaw`
        INSERT INTO "VideoBoardCandidate" (id,"groupId",ordinal,status,"upstreamTaskId","outputKey","contentHash","mimeType",duration,cost,charged)
        VALUES (${randomUUID()},${id},0,'COMPLETED',${assetId},${media.objectKey},${media.contentHash},${media.mimeType},${duration},0,false)`;
    });
    return state;
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

function issueOf(error: unknown) {
  if (error instanceof JimengCliError) {
    if (error.code === "AUTH_REQUIRED")
      return {
        login: true,
        message: "即梦登录已失效，重新授权后会从这一段继续取回。",
      };
    return {
      login: false,
      message:
        error.reason === "TARGET_NOT_FOUND"
          ? "即梦画布上找不到这一段，可能已被删除。"
          : `即梦没有返回这一段（${error.reason ?? error.code}），可以再取一次。取回不会重新生成。`,
    };
  }
  if (error instanceof WritingHttpError)
    return { login: false, message: error.message };
  log.error("取回即梦视频失败", {
    type: error instanceof Error ? error.name : typeof error,
  });
  return { login: false, message: "这一段没有取回，可以再取一次。" };
}

/** 查询一段并取回选中的视频。只读取和下载，不提交生成，不扣站内积分。 */
export async function collectJimengVideo(
  userId: string,
  projectId: string,
  cardId: string
): Promise<JimengCanvasCheck> {
  requireOwner(userId);
  const loaded = await load(userId, projectId);
  const clip = loaded.clips.find((item) => item.cardId === cardId);
  if (
    !clip ||
    !loaded.link?.jimengProjectId ||
    !sourceOf(savedOf(loaded.link), clip.key)
  )
    throw new WritingHttpError("这一段还没有导入即梦画布。", 409);
  const claimed = await prisma.jimengCanvasLink.updateMany({
    where: {
      id: loaded.link.id,
      status: { not: "running" },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
    },
    data: { leaseUntil: new Date(Date.now() + LEASE_MS) },
  });
  if (!claimed.count)
    throw new WritingHttpError("正在导入或取回，请等它完成后再试。", 409);
  let collectIssue: ReturnType<typeof issueOf> | undefined;
  try {
    const state = await collect(userId, projectId, cardId, loaded);
    // 只改这一段，避免覆盖同时写入的导入进度。
    await prisma.$executeRaw`
      UPDATE "JimengCanvasLink"
      SET steps=jsonb_set(steps,'{videos}',COALESCE(steps->'videos','{}'::jsonb)||jsonb_build_object(${cardId}::text,${state}::text))
      WHERE id=${loaded.link.id}`;
  } catch (error) {
    collectIssue = issueOf(error);
  } finally {
    await prisma.jimengCanvasLink.updateMany({
      where: { id: loaded.link.id },
      data: { leaseUntil: null },
    });
  }
  const check = await readJimengCanvas(userId, projectId);
  return check.available && collectIssue ? { ...check, collectIssue } : check;
}
