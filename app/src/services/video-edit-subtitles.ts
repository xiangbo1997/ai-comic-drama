import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getUserLLMConfig } from "@/lib/ai-config";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { MAX_SUBTITLE_TEXT_LENGTH } from "@/lib/subtitle-overrides";
import {
  videoEditDuration,
  type VideoEditClip,
  type VideoEditTimelineData,
} from "@/lib/video-edit";
import {
  createAssetMediaDownloader,
  snapshotAssetDownstream,
} from "@/services/assets/downstream";
import { WritingHttpError } from "@/services/screenplay/errors";
import { transcribeBytes } from "@/services/transcribe";
import { readVideoEditWorkspace, videoEditTimelineData } from "./video-edit";
import { createVideoEditDownloader } from "./video-edit-import";

const execute = promisify(execFile);
const log = createLogger("services:video-edit-subtitles");
// 识别接口单个文件上限通常为 25 MB，16 kHz 单声道 WAV 约每分钟 1.9 MB。
const MAX_SECONDS = 600;

/** 独立配音从自己的开头播放，视频原声从裁剪起点播放。 */
export function clipSpeechWindow(clip: VideoEditClip) {
  const sourceMs = clip.endMs - clip.startMs;
  return clip.audioUrl
    ? {
        url: clip.audioUrl,
        startMs: 0,
        durationMs: Math.round(
          (videoEditDuration(clip) * 1000 - (clip.speechStartMs ?? 0)) *
            clip.speed
        ),
      }
    : { url: clip.videoUrl, startMs: clip.startMs, durationMs: sourceMs };
}

const sameSource = (left: VideoEditClip, right: VideoEditClip) =>
  left.videoUrl === right.videoUrl &&
  left.audioUrl === right.audioUrl &&
  left.startMs === right.startMs &&
  left.endMs === right.endMs &&
  left.speed === right.speed &&
  left.speechStartMs === right.speechStartMs;

async function extractSpeech(
  userId: string,
  projectId: string,
  clip: VideoEditClip
) {
  const window = clipSpeechWindow(clip);
  const snapshot = await snapshotAssetDownstream(
    userId,
    projectId,
    { sceneId: clip.sceneId },
    [window.url]
  );
  const directory = await mkdtemp(path.join(tmpdir(), "ai-comic-subtitles-"));
  try {
    const source = await createVideoEditDownloader(
      userId,
      [clip],
      createAssetMediaDownloader(userId, snapshot)
    )(window.url, "source.media", directory);
    const speech = path.join(directory, "speech.wav");
    await execute(
      "ffmpeg",
      [
        "-v",
        "error",
        "-ss",
        String(window.startMs / 1000),
        "-t",
        String(window.durationMs / 1000),
        "-i",
        source,
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-ar",
        "16000",
        speech,
      ],
      { timeout: 60_000, maxBuffer: 64 * 1024 }
    );
    return new Uint8Array(await readFile(speech));
  } catch (error) {
    log.warn("Could not extract clip speech", {
      type: error instanceof Error ? error.name : typeof error,
    });
    throw new WritingHttpError("无法读取本片段的声音，请核对视频后重试", 422);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function recognizeVideoEditSubtitles(
  userId: string,
  projectId: string,
  request: { sceneId: string; expectedVersion: number }
): Promise<VideoEditTimelineData> {
  const { timeline } = await readVideoEditWorkspace(userId, projectId, false);
  if (timeline.version !== request.expectedVersion)
    throw new WritingHttpError("剪辑已在其他页面更新，请重新读取后识别", 409);
  const clip = timeline.clips.find(
    ({ sceneId }) => sceneId === request.sceneId
  );
  if (!clip) throw new WritingHttpError("片段已移出时间线", 404);
  if (!clip.audioUrl && !clip.hasEmbeddedAudio)
    throw new WritingHttpError("本片段没有声音，无法识别字幕", 422);
  if (clipSpeechWindow(clip).durationMs > MAX_SECONDS * 1000)
    throw new WritingHttpError("单次最多识别 10 分钟，请先裁剪片段", 422);
  const config = await getUserLLMConfig(userId);
  if (!config?.baseUrl || !config.apiKey)
    throw new WritingHttpError("请先在设置里配置文字模型", 422);

  const speech = await extractSpeech(userId, projectId, clip);
  let heard: Awaited<ReturnType<typeof transcribeBytes>>;
  try {
    heard = await transcribeBytes(speech, config, "whisper-1");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    log.warn("Clip transcription failed", {
      type: error instanceof Error ? error.name : typeof error,
    });
    // 上游正文可能带账号信息，只区分“接口不支持”和“调用失败”。
    throw new WritingHttpError(
      message.includes("/audio/transcriptions")
        ? "当前默认文字模型的服务地址不支持语音识别，请换用支持 Whisper 的配置"
        : "语音识别没有完成，原字幕没有改动。请稍后重试",
      422
    );
  }
  const text = (
    heard.segments?.length
      ? heard.segments.map((segment) => String(segment.text ?? "").trim())
      : [String(heard.text ?? "").trim()]
  )
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_SUBTITLE_TEXT_LENGTH);
  if (!text) throw new WritingHttpError("未识别到人声，原字幕没有改动", 422);

  return prisma.$transaction(async (tx) => {
    const owners = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Project" WHERE id = ${projectId} AND "userId" = ${userId} FOR UPDATE
    `;
    if (!owners.length) throw new WritingHttpError("作品不存在", 404);
    const state = videoEditTimelineData(
      await tx.videoEditTimeline.findUnique({ where: { projectId } })
    );
    const index = state.clips.findIndex(
      ({ sceneId }) => sceneId === request.sceneId
    );
    // 识别期间只关心本片段的声音有没有变，其他片段的剪辑可以照常进行。
    if (index < 0 || !sameSource(state.clips[index], clip))
      throw new WritingHttpError(
        "识别期间本片段已修改，结果没有写入，请重新识别",
        409
      );
    if (state.clips[index].subtitleText !== clip.subtitleText)
      throw new WritingHttpError(
        "识别期间本片段字幕已修改，已保留你的修改",
        409
      );
    const clips = [...state.clips];
    clips[index] = { ...clips[index], subtitleText: text };
    const next = { version: state.version + 1, clips };
    await tx.videoEditTimeline.update({ where: { projectId }, data: next });
    return next;
  });
}
