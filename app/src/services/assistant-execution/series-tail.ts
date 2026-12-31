import {
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_LOCAL_STORAGE_DIR, getStorageEnv } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { safeDownload } from "@/lib/url-guard";
import { storageIdentityFromUrl, storageLocalPath } from "@/services/storage";
import { runFFmpeg } from "@/services/video-synthesis/ffmpeg-run";

const MAX_VIDEO_BYTES = 128 * 1024 * 1024;

async function readSource(userId: string, projectId: string, sceneId: string) {
  if (!userId || !projectId || !sceneId) throw Error("请核对当前项目和分镜。");
  // 单次查询固定编排快照。不可先过滤地点或视频状态，否则会跳过缺片的相邻镜头。
  const scenes = await prisma.scene.findMany({
    where: { projectId, project: { userId } },
    select: {
      id: true,
      order: true,
      locationKey: true,
      videoStatus: true,
      videoUrl: true,
    },
    orderBy: [{ order: "asc" }, { id: "asc" }],
  });
  const index = scenes.findIndex((row) => row.id === sceneId);
  if (index < 1) throw Error("没有可衔接的上一镜，请核对项目和镜头顺序。");
  const current = scenes[index];
  const previous = scenes[index - 1];
  const location = current.locationKey?.trim();
  if (
    !location ||
    /^(?:未知|暂无|待定|待核对|地点待核对|场景待核对|无|[-—/]+)$/u.test(
      location
    ) ||
    previous.locationKey?.trim() !== location
  )
    throw Error("相邻镜头地点不同或尚未确认，不能沿用上一镜尾帧。");
  if (previous.videoStatus !== "COMPLETED" || !previous.videoUrl)
    throw Error("上一镜视频尚未完成，请等待原任务完成后重试。");
  return {
    previousId: previous.id,
    previousOrder: previous.order,
    currentOrder: current.order,
    location,
    videoUrl: previous.videoUrl,
  };
}

async function readVideo(userId: string, projectId: string, url: string) {
  const { storageKey, storageBackend } = storageIdentityFromUrl(url);
  const [owner, project, type, filename, ...extra] = storageKey.split("/");
  if (
    owner !== userId ||
    project !== projectId ||
    type !== "videos" ||
    extra.length ||
    !filename ||
    !/^[\w-]+\.mp4$/i.test(filename)
  )
    throw Error("上一镜视频不属于当前项目的成片存储，请核对视频来源。");
  if (storageBackend === "R2") {
    const { buffer } = await safeDownload(url, { maxBytes: MAX_VIDEO_BYTES });
    return buffer;
  }
  const file = await storageLocalPath(storageKey);
  // 存储层限制了整个上传根目录，这里再拒绝根目录以内的跨项目软链接。
  const root = await realpath(
    getStorageEnv().LOCAL_STORAGE_DIR || DEFAULT_LOCAL_STORAGE_DIR
  );
  if (file !== join(root, storageKey))
    throw Error("上一镜视频路径与本项目不一致。");
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_VIDEO_BYTES)
    throw Error("上一镜视频不是普通文件或超过 128 MiB。");
  return readFile(file);
}

async function lastFrame(video: Buffer) {
  if (video.length < 12 || video.toString("ascii", 4, 8) !== "ftyp")
    throw Error("上一镜缺少有效的 MP4 视频，请检查源片。");
  const dir = await mkdtemp(join(tmpdir(), "series-tail-"));
  try {
    const input = join(dir, "source.mp4");
    const frame = join(dir, "tail.jpg");
    await writeFile(input, video);
    // 从末尾一秒顺序解码并覆盖输出，不能仅取定位后的第一帧，否则会丢掉最后的动作。
    const decode = (seek: boolean) =>
      runFFmpeg([
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "mov,mp4,m4a,3gp,3g2,mj2",
        ...(seek ? ["-sseof", "-1"] : []),
        "-i",
        input,
        "-map",
        "0:V:0",
        "-fps_mode",
        "passthrough",
        "-update",
        "1",
        "-q:v",
        "2",
        "-y",
        frame,
      ]);
    // 末秒没有画面时，FFmpeg 6 正常退出但不出图，FFmpeg 8 会报错退出。两种情况都改走完整解码。
    await decode(true).catch(() => rm(frame, { force: true }));
    // 容器末秒有可能只剩音轨。这时顺序读视频轨道，保留最后一个有效画面。
    const jpeg = await readFile(frame).catch(
      async (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        await decode(false);
        return readFile(frame);
      }
    );
    if (!jpeg.length) throw Error("上一镜尾帧为空。");
    return "data:image/jpeg;base64," + jpeg.toString("base64");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function seriesTailFrame(
  userId: string,
  projectId: string,
  sceneId: string
) {
  const source = await readSource(userId, projectId, sceneId);
  const verify = async () => {
    const latest = await readSource(userId, projectId, sceneId);
    if (stableHash(source) !== stableHash(latest))
      throw Error("上一镜视频、顺序或地点已变化，请重新提取尾帧。");
  };
  const video = await readVideo(userId, projectId, source.videoUrl).catch(
    () => {
      // 下载及文件系统错误可能含带签名的地址或本地路径，不能直接返回给用户。
      throw Error(
        "无法读取上一镜成片，请核对视频是否保存在本项目内，且不超过 128 MiB。"
      );
    }
  );
  const image = await lastFrame(video).catch(() => {
    throw Error("无法提取上一镜尾帧，请核对源视频后重试。");
  });
  await verify();
  return {
    image,
    previousId: source.previousId,
    videoHash: stableHash(source.videoUrl),
    verify,
  };
}
