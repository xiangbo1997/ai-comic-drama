import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import {
  maxMuseBytes,
  maxMuseTotal,
  type MuseBoard,
  type MuseMedia,
  type MuseTransport,
} from "@/lib/video-board-muse";
import {
  privateDerivedFilePath,
  savePrivateDerivedFile,
} from "@/services/assets/derived-media";
import { readPrivateAssetImage } from "@/services/assets/private-media";

import { WritingHttpError } from "./screenplay/errors";

const execute = promisify(execFile);
const documents: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
const formats: Record<string, [string, string]> = {
  mp4: ["video/mp4", "mov"],
  mov: ["video/quicktime", "mov"],
  webm: ["video/webm", "matroska"],
  "3gp": ["video/3gpp", "mov"],
  mp3: ["audio/mpeg", "mp3"],
  wav: ["audio/wav", "wav"],
  m4a: ["audio/mp4", "mov"],
  ogg: ["audio/ogg", "ogg"],
  flac: ["audio/flac", "flac"],
  aac: ["audio/aac", "aac"],
  opus: ["audio/opus", "ogg"],
};
async function inspectReference(path: string, ext: string) {
  const fail = new WritingHttpError(
    "参考文件格式或时长无效，请检查后重新上传。",
    422
  );
  const opts = { timeout: 15000, maxBuffer: 65536 };
  if (Object.hasOwn(documents, ext)) {
    const { stdout } = await execute(
      "file",
      ["--brief", "--mime-type", path],
      opts
    );
    if (stdout.trim() !== documents[ext]) throw fail;
    return documents[ext];
  }
  if (!Object.hasOwn(formats, ext)) throw fail;
  const [mime, container] = formats[ext];
  // 只允许本地普通媒体容器，拒绝播放列表及外部协议，校验真实轨道和成片时长。
  const { stdout } = await execute(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,ogg,flac,aac",
      "-show_entries",
      "format=duration,format_name:stream=codec_type,duration:stream_disposition=attached_pic",
      "-of",
      "json",
      path,
    ],
    opts
  );
  const data = JSON.parse(stdout) as {
    streams: {
      codec_type: string;
      duration?: string;
      disposition?: { attached_pic?: number };
    }[];
    format: { duration: string; format_name: string };
  };
  const video = data.streams.some(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic
  );
  const duration = Math.max(
    Number(data.format.duration),
    ...data.streams.map((s) => Number(s.duration) || 0)
  );
  if (
    !data.format.format_name.split(",").includes(container) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    video !== mime.startsWith("video/") ||
    (!video && !data.streams.some((s) => s.codec_type === "audio"))
  )
    throw fail;
  if (video && duration > 120)
    throw new WritingHttpError("参考视频最长 120 秒，请截短后上传。", 422);
  return mime;
}
const mediaKind = (mime: string): MuseMedia["kind"] =>
  mime.startsWith("video/")
    ? "video"
    : mime.startsWith("audio/")
      ? "audio"
      : "file";

export async function uploadMuseReference(
  userId: string,
  projectId: string,
  file: File
) {
  if (
    !(await prisma.project.findFirst({
      where: { id: projectId, userId },
      select: { id: true },
    }))
  )
    throw new WritingHttpError("作品不存在", 404);
  if (!file.size || file.size > maxMuseBytes)
    throw new WritingHttpError("单个参考素材须在 40 MiB 以内。", 413);
  const dir = await mkdtemp(join(tmpdir(), "board-ref-"));
  try {
    const path = join(dir, "reference");
    await writeFile(path, Buffer.from(await file.arrayBuffer()), {
      mode: 0o600,
    });
    const mimeType = await inspectReference(
      path,
      file.name.split(".").at(-1)?.toLowerCase() ?? ""
    ).catch((error) => {
      if (error instanceof WritingHttpError) throw error;
      throw new WritingHttpError(
        "无法读取素材格式或时长，请检查文件后重试。",
        422
      );
    });
    const media = await savePrivateDerivedFile(
      userId,
      path,
      "application/x-muse-reference"
    );
    const id = randomUUID();
    const name =
      file.name
        .replace(/[@＠\r\n]/gu, " ")
        .trim()
        .slice(0, 120) || "参考附件";
    await prisma.$executeRaw`INSERT INTO "VideoBoardUpload" (id,"userId","projectId",name,"objectKey","contentHash","mimeType") VALUES (${id},${userId},${projectId},${name},${media.objectKey},${media.contentHash},${mimeType})`;
    return {
      media: {
        id,
        kind: mediaKind(mimeType),
        name,
        contentHash: media.contentHash,
      },
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function ownedMuseMedia(
  db: Prisma.TransactionClient,
  userId: string,
  projectId: string,
  ref: MuseMedia
) {
  const [row] = await db.$queryRaw<
    { objectKey: string; mimeType: string; contentHash: string; name: string }[]
  >`SELECT "objectKey","mimeType","contentHash",name FROM "VideoBoardUpload" WHERE id=${ref.id} AND "projectId"=${projectId} AND "userId"=${userId}`;
  if (
    !row ||
    !row.objectKey.endsWith(".ref") ||
    row.contentHash !== ref.contentHash ||
    row.name !== ref.name ||
    mediaKind(row.mimeType) !== ref.kind
  )
    throw new WritingHttpError(
      "参考附件已变化或无权使用，请在当前作品重新上传。",
      409
    );
  return row;
}

// 核价和执行之间只保存私有文件标识和摘要。发送给模型时才组装数据，不接受浏览器传入的外部地址。
export async function loadMuseMedia(
  userId: string,
  projectId: string,
  muse: MuseBoard,
  images: { outputKey: string; outputHash: string }[],
  sending: boolean
) {
  const result: MuseTransport = {
    audios: [],
    videos: [],
    files: [],
    mode: muse.mode,
    endHint: !!muse.endImageId,
  };
  let total = 0;
  const add = (bytes: number) => {
    total += bytes;
    if (total > maxMuseTotal)
      throw new WritingHttpError(
        "参考素材合计超过 100 MiB，请压缩或移除部分附件。",
        422
      );
  };
  if (!sending)
    for (const image of images)
      add(
        (await readPrivateAssetImage(userId, image.outputKey, image.outputHash))
          .length
      );
  for (const ref of muse.media) {
    const row = await ownedMuseMedia(prisma, userId, projectId, ref);
    const { file, size } = await privateDerivedFilePath(
      userId,
      row.objectKey,
      row.contentHash
    );
    if (size > maxMuseBytes)
      throw new WritingHttpError("单个附件超过 40 MiB。", 422);
    add(size);
    if (sending)
      result[
        ref.kind === "video"
          ? "videos"
          : ref.kind === "audio"
            ? "audios"
            : "files"
      ].push(
        "data:" +
          row.mimeType +
          ";base64," +
          (await readFile(file)).toString("base64")
      );
  }
  return result;
}
