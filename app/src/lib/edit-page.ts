import { buildSubtitleSourceText, textVisualWidth } from "./subtitle-segments";
import { videoEditDuration, type VideoEditClip } from "./video-edit";

export const editPageHref = (
  projectId: string,
  at?: { clip?: number; tool?: string }
) => {
  const query = new URLSearchParams({
    ...(at?.clip && { clip: String(at.clip) }),
    ...(at?.tool && { tool: at.tool }),
  }).toString();
  return `/video-edit/${encodeURIComponent(projectId)}${query && `?${query}`}`;
};

export const editHomeHref = (target?: { work: string; episode?: number }) =>
  target
    ? `/video-edit?${new URLSearchParams({
        work: target.work,
        ...(target.episode && { episode: String(target.episode) }),
      })}`
    : "/video-edit";

/** 剪辑页一次读全：拍好的放进来没有、有没有问题、导出过没有。 */
export type EditPage = {
  work?: { id: string; title: string; episode: number };
  /** 去哪里拍。独立剪辑没有。 */
  shootHref?: string;
  /** 视频页一共几段，拍好几段，正在拍几段。 */
  planned: number;
  shot: number;
  shooting: number;
  /** 拍好了，还没放进来过。 */
  ready: number[];
  /** 放进来过，后来去掉了。 */
  removed: { number: number; resultId: string }[];
  /** 剪辑里用的是改内容之前拍的，现在有新的。 */
  newer: { clipId: string; number: number; resultId: string }[];
  /** 剪辑里每一段是视频页的第几段。 */
  numbers: Record<string, number>;
  checks: EditCheck[];
  exports: FilmExport[];
};
export type EditCheck = {
  /** 第几段，从 1 数。整集的问题没有。 */
  clip?: number;
  text: string;
  /** 不处理就导不出来。 */
  stop?: true;
};
export type FilmExport = {
  id: string;
  status: "processing" | "completed" | "failed";
  progress: number;
  error?: string;
  videoUrl?: string;
  quality?: string;
  createdAt: string;
  /** 导出以后没再改过。 */
  current: boolean;
};

/** 每秒最多读这么多个字，再多就来不及看。 */
const READABLE = 9;

/** 导出前自动检查。只说有问题的，说清在第几段、怎么办。 */
export function checkEdit({
  clips,
  missing = [],
  subtitles = true,
}: {
  clips: VideoEditClip[];
  /** 文件已经不在的片段。 */
  missing?: string[];
  subtitles?: boolean;
}): EditCheck[] {
  const checks: EditCheck[] = [];
  clips.forEach((clip, index) => {
    const at = index + 1;
    const seconds = videoEditDuration(clip);
    const words = buildSubtitleSourceText({
      dialogue: clip.dialogue,
      narration: clip.narration,
      ...(clip.subtitleText !== undefined && {
        subtitleText: clip.subtitleText,
      }),
    });
    if (missing.includes(clip.sceneId))
      checks.push({
        clip: at,
        stop: true,
        text: "视频文件打不开了，去掉这一段，或者重新拍、重新传。",
      });
    if (words && !clip.audioUrl && !clip.hasEmbeddedAudio)
      checks.push({
        clip: at,
        text: "有台词但没有声音。要有声音就去视频页配音或重拍，不要声音可以直接导出。",
      });
    const needed = Math.ceil(textVisualWidth(words) / READABLE);
    if (subtitles && needed > seconds + 0.5)
      checks.push({
        clip: at,
        text: `字幕太长，${seconds.toFixed(1)} 秒看不完，大约要 ${needed} 秒。把字幕改短，或者放慢、少掐一点。`,
      });
    if (seconds < 0.5)
      checks.push({
        clip: at,
        text: "剩下不到半秒，一闪就过去了。",
      });
  });
  return checks;
}
