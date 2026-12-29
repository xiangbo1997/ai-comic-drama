import sharp from "sharp";
import { z } from "zod";
import type { VideoBoardCard } from "@/lib/video-board";
import { museShotLines, museSpeaker } from "@/lib/muse-task-planner";
import type { MouthEvidence } from "@/lib/director-audit";

const coord = z.number().int().min(0).max(1000);
const mouthBox = z
  .object({
    atMs: z.number().int().nonnegative(),
    name: z.string().trim().min(1).max(200),
    x: coord,
    y: coord,
    w: coord,
    h: coord,
  })
  .strict();
const response = z.object({ mouths: z.array(mouthBox).max(24) }).strict();
const width = 256;

export function speakerWindows(card: VideoBoardCard) {
  let start = 0;
  const windows = [];
  for (const shot of card.direction?.shots ?? []) {
    for (const line of museShotLines(shot, "")) {
      windows.push({
        atMs: start + Math.floor((line.startMs + line.endMs) / 2),
        offset: Math.min(120, Math.floor((line.endMs - line.startMs) / 3)),
        expected: line.delivery === "onscreen" ? museSpeaker(shot, line) : null,
        visible: shot.continuityPlan?.visible ?? [],
      });
    }
    if (!shot.seconds) break;
    start += Math.round(shot.seconds * 1000);
  }
  return windows;
}

async function plane(image: Buffer) {
  return sharp(image, { limitInputPixels: 1024 * 1024 })
    .resize(width, width, { fit: "fill" })
    .greyscale()
    .raw()
    .toBuffer();
}

// 嘴部亮度变化需显著高于周边，镜头运动、宽远景、脸太小或定位冲突一律保留不确定。
// 这是稀疏采样的活动证据，不能替代逐字口型核对。
export function measureMouth(box: z.infer<typeof mouthBox>, frames: Buffer[]) {
  const x = Math.floor((box.x * width) / 1000),
    y = Math.floor((box.y * width) / 1000);
  const w = Math.round((box.w * width) / 1000),
    h = Math.round((box.h * width) / 1000);
  if (
    w < 6 ||
    h < 3 ||
    w > width / 3 ||
    h > w ||
    x < 3 ||
    y < 3 ||
    x + w + 3 > width ||
    y + h + 3 > width ||
    frames.length !== 3 ||
    frames.some((f) => f.length !== width * width)
  )
    return;
  let center = 0,
    border = 0;
  for (let row = y - 3; row < y + h + 3; row++) {
    for (let col = x - 3; col < x + w + 3; col++) {
      const i = row * width + col;
      const change =
        (Math.abs(frames[0][i] - frames[1][i]) +
          Math.abs(frames[2][i] - frames[1][i])) /
        2;
      if (row >= y && row < y + h && col >= x && col < x + w) center += change;
      else border += change;
    }
  }
  center = Math.round(center / (w * h));
  border = Math.round(border / ((w + 6) * (h + 6) - w * h));
  const moving =
    border > 12
      ? null
      : center >= 12 && center > border * 2 + 5
        ? true
        : center <= 4
          ? false
          : null;
  return { name: box.name, center, border, moving };
}

export async function checkSpeakers(
  raw: string,
  windows: ReturnType<typeof speakerWindows>,
  sample: (atMs: number) => Promise<Buffer>
): Promise<MouthEvidence[]> {
  const evidence: MouthEvidence[] = [];
  if (!windows.length || windows.length > 3) return evidence;
  const boxes = response.parse(
    JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/giu, ""))
  ).mouths;
  for (const w of windows) {
    const item: MouthEvidence = {
      atMs: w.atMs,
      expected: w.expected,
      observed: [],
      status: "uncertain",
    };
    evidence.push(item);
    const visible = boxes.filter((b) => b.atMs === w.atMs);
    if (
      !w.visible.length ||
      w.offset < 50 ||
      visible.length !== w.visible.length ||
      new Set(visible.map((b) => b.name)).size !== w.visible.length ||
      visible.some(
        (b, i) =>
          !w.visible.includes(b.name) ||
          visible.some(
            (other, j) =>
              i !== j &&
              b.x < other.x + other.w &&
              b.x + b.w > other.x &&
              b.y < other.y + other.h &&
              b.y + b.h > other.y
          )
      )
    )
      continue;
    const frames = await Promise.all(
      [-w.offset, 0, w.offset].map(async (delta) =>
        plane(await sample(w.atMs + delta))
      )
    );
    item.observed = visible.flatMap((b) => measureMouth(b, frames) ?? []);
    if (
      item.observed.length !== visible.length ||
      item.observed.some((o) => o.moving === null)
    )
      continue;
    const active = item.observed.filter((o) => o.moving);
    if (active.length > 1) continue;
    if (w.expected === null)
      item.status = active.length ? "mismatch" : "matched";
    else if (w.visible.includes(w.expected) && active.length === 1)
      item.status = active[0].name === w.expected ? "matched" : "mismatch";
  }
  return evidence;
}
