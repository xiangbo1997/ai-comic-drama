import { ZipArchive } from "archiver";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { prisma } from "@/lib/prisma";
import { ScriptZ } from "@/lib/short-video/contracts";
import { AutomationConfigZ } from "@/lib/short-video/automation";
import { invariant } from "@/lib/short-video/errors";
import { uploadFileFromPath, storageIdentityFromUrl } from "@/services/storage";
import {
  materializeArtifact,
  probeMedia,
  registerArtifact,
  withMediaTemp,
} from "./artifacts";
import { ownedVideo, userLock } from "./store";

const key = (itemId: string) => `automation-package:${itemId}`;
async function digest(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function ownedItem(
  userId: string,
  itemId: string,
  automationId?: string
) {
  const item = await prisma.svAutomationItem.findFirst({
    where: {
      id: itemId,
      ...(automationId ? { automationId } : {}),
      automation: { userId },
    },
  });
  invariant(item, 404, "NOT_FOUND", "每日任务条目不存在");
  return item;
}

export async function ensureAutomationPackage(userId: string, itemId: string) {
  const item = await ownedItem(userId, itemId);
  invariant(
    item.videoId && item.renderRunId,
    409,
    "PACKAGE_NOT_READY",
    "成片尚未完成"
  );
  const run = await prisma.svRun.findFirst({
    where: {
      id: item.renderRunId,
      userId,
      videoId: item.videoId,
      status: "COMPLETED",
    },
    include: { scriptVersion: true },
  });
  invariant(
    run?.scriptVersion,
    409,
    "PACKAGE_NOT_READY",
    "缺少本次生成脚本与成片凭证"
  );
  const video = await ownedVideo(userId, item.videoId);
  const source = await prisma.svArtifact.findFirst({
    where: {
      userId,
      videoId: video.id,
      runId: run.id,
      kind: "VIDEO",
      verifiedAt: { not: null },
      archivedAt: null,
    },
    orderBy: { version: "desc" },
  });
  invariant(
    source &&
      !video.archivedAt &&
      video.currentArtifactId === source.id &&
      video.currentScriptVersionId === run.scriptVersionId,
    409,
    "ARTIFACT_CHANGED",
    "作品脚本或成片已变化，停止自动打包"
  );
  const old = await prisma.svArtifact.findUnique({
    where: { operationKey: key(itemId) },
  });
  if (old) {
    invariant(
      old.userId === userId &&
        old.videoId === video.id &&
        old.runId === run.id &&
        !old.archivedAt,
      409,
      "PACKAGE_CHANGED",
      "已有发布包凭证需要核对"
    );
    return old;
  }
  const script = ScriptZ.parse(run.scriptVersion.content);
  return withMediaTemp(async (dir) => {
    const file = path.join(dir, "video.mp4");
    await materializeArtifact(userId, source.id, file);
    const media = await probeMedia(file, "VIDEO");
    invariant(
      media.sha256 === source.sha256,
      409,
      "MEDIA_CHANGED",
      "成片文件摘要不一致，未生成发布包"
    );
    const cover = path.join(dir, "cover.jpg");
    await promisify(execFile)(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-threads",
        "1",
        "-i",
        file,
        "-frames:v",
        "1",
        "-threads",
        "1",
        cover,
      ],
      { timeout: 30000, maxBuffer: 1048576 }
    );
    const coverMedia = await probeMedia(cover, "COVER");
    const caption = `${script.title}\n\n${script.suggestedCaption}\n\n${script.hashtags.map((t) => `#${t}`).join(" ")}\n\nAI生成内容：请在发布平台主动勾选AI生成声明。\n`;
    const text = script.shots
      .map(
        (shot, i) =>
          `${i + 1}. ${shot.description}\n旁白：${shot.narration}\n对白：${shot.dialogue}\n字幕：${shot.subtitle}`
      )
      .join("\n\n");
    const manifest = {
      schemaVersion: 1,
      delivery: "DOWNLOAD_PACKAGE",
      automationId: item.automationId,
      itemId,
      videoId: video.id,
      renderRunId: run.id,
      scriptVersionId: run.scriptVersionId,
      videoSha256: media.sha256,
      coverSha256: coverMedia.sha256,
      durationMs: media.durationMs,
      aiGenerated: true,
      publiclyPublished: false,
    };
    const archive = new ZipArchive({ zlib: { level: 0 } });
    const zip = path.join(dir, "package.zip");
    // ZIP直接流式写盘；视频不重复压缩，避免整包驻留内存。
    const writing = pipeline(archive, createWriteStream(zip));
    archive.file(file, { name: "video.mp4" });
    archive.file(cover, { name: "cover.jpg" });
    for (const [name, content] of Object.entries({
      "caption.txt": caption,
      "script.json": JSON.stringify(script, null, 2),
      "script.txt": `${script.title}\n${script.hook}\n\n${text}\n\n${script.ending}\n`,
      "subtitles.txt": script.shots
        .map((shot, i) => `${i + 1}. ${shot.subtitle}`)
        .join("\n"),
      "sources.json": JSON.stringify(
        video.sources.map(({ source: s }) => ({
          title: s.title,
          url: s.canonicalUrl || s.originalUrl,
          platform: s.platform,
        })),
        null,
        2
      ),
      "manifest.json": JSON.stringify(manifest, null, 2),
      "README.txt":
        "完整发布包\nvideo.mp4：本次生成成片（含字幕，可选配音）。\ncover.jpg：从该成片首帧提取，可自行替换。\ncaption.txt：标题、简介和话题，可复制到抖音等平台。\nscript.json/script.txt：本次生成脚本。\nsubtitles.txt：脚本字幕文字参考，不含时间轴，不用于覆盖成片字幕。\nsources.json：灵感来源，仅供核对，不表示已取得第三方素材使用权。\nmanifest.json：生成凭证与文件摘要。\n\n请先观看成片，检查封面、字幕、声音和内容权利，再在平台官方入口手动上传，并勾选AI生成声明。\n此包不含账号凭据，也不表示已经发布。\n",
    }))
      archive.append(content, { name });
    await Promise.all([archive.finalize(), writing]);
    const sha256 = await digest(zip),
      bytes = BigInt((await stat(zip)).size);
    const stored = await uploadFileFromPath(zip, {
      fileName: `package-${itemId}.zip`,
      contentType: "application/zip",
      fileType: "video",
      userId,
    });
    return prisma.$transaction(async (tx) => {
      await userLock(tx, userId);
      const latest = await ownedVideo(userId, video.id, tx);
      invariant(
        !latest.archivedAt &&
          latest.currentArtifactId === source.id &&
          latest.currentScriptVersionId === run.scriptVersionId,
        409,
        "ARTIFACT_CHANGED",
        "打包期间作品已变化，请核对原成片"
      );
      return registerArtifact(tx, userId, video.id, {
        ...storageIdentityFromUrl(stored.url),
        kind: "PACKAGE",
        runId: run.id,
        operationKey: key(itemId),
        mimeType: "application/zip",
        sha256,
        bytes,
        width: null,
        height: null,
        durationMs: null,
      });
    });
  });
}

export async function automationPackageDownload(
  userId: string,
  automationId: string,
  itemId: string
) {
  const item = await ownedItem(userId, itemId, automationId);
  invariant(
    [
      "PACKAGE_READY",
      "AWAITING_REVIEW",
      "WAITING_CONNECTION",
      "PUBLISHED",
      "AWAITING_SCHEDULE",
      "SCHEDULED",
      "PUBLISHING",
      "AWAITING_MANUAL",
      "PUBLICATION_CANCELLED",
    ].includes(item.status),
    409,
    "PACKAGE_NOT_READY",
    "发布包尚未就绪，请查看任务记录"
  );
  const day = await prisma.svAutomationDay.findUniqueOrThrow({
    where: { id: item.dayId },
  });
  const science =
    AutomationConfigZ.parse(day.config).contentType === "LIFE_PHYSICS";
  const operationKey = science
    ? `science:${item.automationId}:${day.localDate}:${item.ideaId.slice("science:".length)}:package`
    : key(itemId);
  const artifact = await prisma.svArtifact.findFirst({
    where: {
      userId,
      videoId: item.videoId!,
      runId: item.renderRunId,
      operationKey,
      kind: "PACKAGE",
      archivedAt: null,
      verifiedAt: { not: null },
    },
  });
  invariant(artifact, 409, "PACKAGE_NOT_READY", "发布包文件尚未就绪");
  const dir = await mkdtemp(path.join(tmpdir(), "ai-comic-package-download-"));
  try {
    const file = path.join(dir, "package.zip");
    await materializeArtifact(userId, artifact.id, file);
    invariant(
      (await digest(file)) === artifact.sha256,
      409,
      "PACKAGE_CHANGED",
      "发布包文件摘要不一致，请核对存储"
    );
    const stream = createReadStream(file);
    stream.once("close", () => {
      void rm(dir, { recursive: true, force: true });
    });
    return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
