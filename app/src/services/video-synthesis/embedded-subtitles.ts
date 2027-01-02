import { readFile, unlink } from "node:fs/promises";
import { splitSubtitleSegments } from "@/lib/subtitle-segments";
import { resolveDialogueDelivery } from "@/lib/dialogue-delivery";
import type { SceneMedia } from "@/services/video-synthesis";
import { runFFmpeg } from "./ffmpeg-run";

const frameMs = 20;
const rate = 8000;
const maxSeconds = 30;

/** 仅对实际采用原声、明确两句对白且无手工覆盖的片段尝试校时。 */
export function canAlignEmbeddedDialogue(scene: SceneMedia, duration: number) {
  if (
    !scene.videoUrl ||
    scene.card ||
    scene.audioUrl ||
    scene.narration?.trim() ||
    scene.subtitleText !== undefined ||
    scene.subtitleWindows ||
    scene.speechStartSec !== undefined ||
    !scene.dialogue?.trim() ||
    !(duration >= 2.4 && duration <= maxSeconds)
  )
    return false;
  const segments = splitSubtitleSegments(scene.dialogue);
  return (
    segments.length === 2 &&
    (/[。？！!?…]$/u.test(segments[0]) || scene.dialogue.includes("\n")) &&
    segments.every(
      (text) =>
        resolveDialogueDelivery(text) === "onscreen" &&
        !/^[^：:\n]{0,40}(?:电话|听筒|免提|画外|旁白|隔门|心声|独白|来电人)[^：:\n]{0,10}[：:]/u.test(
          text
        )
    )
  );
}

/** 20ms 单声道 RMS（dBFS）。只估计声能边界，不据此判断台词内容或说话人。 */
export function secondSpeechOnset(levels: number[]): number | undefined {
  if (!levels.length) return;
  const sorted = [...levels].sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.95)];
  if (loud < -28 || loud - sorted[Math.floor(sorted.length * 0.35)] < 16)
    return;
  const threshold = Math.max(-32, loud - 14);
  const groups: { start: number; end: number; active: number }[] = [];
  for (const [i, level] of levels.entries()) {
    if (level < threshold) continue;
    const last = groups.at(-1);
    if (last && (i - last.end) * frameMs <= 200) {
      last.end = i;
      last.active++;
    } else {
      groups.push({ start: i, end: i, active: 1 });
    }
  }
  // 丢弃瞬态尖峰。短促音或更多语段存在歧义，直接保留原时间轴。
  const spans = groups.filter((group) => group.active * frameMs >= 100);
  if (
    spans.length !== 2 ||
    spans.some(
      (g) => g.active * frameMs < 400 || g.active < (g.end - g.start + 1) / 2
    ) ||
    (spans[1].start - spans[0].end - 1) * frameMs < 700
  )
    return;
  return (spans[1].start * frameMs) / 1000;
}

/** 复用合成队列，只读取已完成裁切、变速的本地片段，单次最多 480KB PCM。 */
export async function probeSecondSpeechOnset(clip: string, duration: number) {
  const pcm = clip + ".subtitle.pcm";
  try {
    await runFFmpeg([
      "-v",
      "error",
      "-i",
      clip,
      "-map",
      "0:a:0",
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(rate),
      "-t",
      String(Math.min(maxSeconds, duration)),
      "-f",
      "s16le",
      "-y",
      pcm,
    ]);
    const samples = await readFile(pcm);
    const size = (rate * frameMs) / 1000;
    const levels: number[] = [];
    for (let i = 0; i + size * 2 <= samples.length; i += size * 2) {
      let power = 0;
      for (let j = 0; j < size; j++)
        power += (samples.readInt16LE(i + 2 * j) / 32768) ** 2;
      levels.push(10 * Math.log10(Math.max(1e-12, power / size)));
    }
    return secondSpeechOnset(levels);
  } catch {
    return undefined;
  } finally {
    await unlink(pcm).catch(() => undefined);
  }
}
