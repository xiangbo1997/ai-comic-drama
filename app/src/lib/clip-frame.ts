import type { VideoEditClip } from "./video-edit";

/**
 * 剪辑里某一段的一帧画面，给片头、片尾和封面当底图。
 * 拍出来的片段没有单独的图，用到时再从视频里取，不另外存。
 */
const PREFIX = "clip-frame:";
export const isClipFrame = (url: string) => url.startsWith(PREFIX);
type Clip = Pick<VideoEditClip, "sceneId" | "startMs" | "endMs">;

/** 开头和结尾各让开一点，常有黑场。at 是原片里的毫秒。 */
export function clipFrameUrl(
  clip: Clip | undefined,
  at: "first" | "last" | number
): string | null {
  if (!clip) return null;
  const edge = Math.min(300, Math.floor((clip.endMs - clip.startMs) / 2));
  const wanted =
    at === "first"
      ? clip.startMs + edge
      : at === "last"
        ? clip.endMs - edge
        : at;
  const ms = Math.round(
    Math.min(Math.max(wanted, clip.startMs), clip.endMs - 1)
  );
  return `${PREFIX}${ms}:${clip.sceneId}`;
}

/** 只认剪辑里还在的片段。 */
export function findClipFrame<T extends Clip>(url: string, clips: T[]) {
  const match = /^clip-frame:(\d{1,7}):([\s\S]+)$/u.exec(url);
  const clip = match && clips.find(({ sceneId }) => sceneId === match[2]);
  return clip ? { clip, atMs: Number(match[1]) } : undefined;
}
