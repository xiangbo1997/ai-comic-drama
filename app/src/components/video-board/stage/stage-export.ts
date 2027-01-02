import {
  stageAt,
  stageSeconds,
  type DirectorStage,
} from "@/lib/director-stage";
import { PREVIS_FPS, PREVIS_MAX_SECONDS } from "@/lib/stage-media";
import type { VideoBoardCard, VideoBoardReference } from "@/lib/video-board";
import type { MuseMedia } from "@/lib/video-board-muse";
import type { Figure, StageScene } from "./scene";

/** 长边固定，宽高取偶数。 */
function frameSize(aspect: number, longest: number) {
  const even = (value: number) => Math.round(value / 2) * 2;
  return aspect >= 1
    ? { w: longest, h: even(longest / aspect) }
    : { w: even(longest * aspect), h: longest };
}
const blobOf = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error("这张图没有画出来，请再试一次。")),
      type,
      quality
    )
  );

export async function stageImage(
  scene: StageScene,
  stage: DirectorStage,
  index: number,
  aspect: number
) {
  const { w, h } = frameSize(aspect, 1920);
  const frame = stageAt(stage, index, 0);
  scene.pose(stage, index, frame, 0.4);
  return blobOf(
    scene.draw("camera", w, h, frame.camera, undefined, true),
    "image/png"
  );
}

/** 逐帧画完再交给服务端合成，快慢不受电脑影响。 */
export async function stageVideo(
  scene: StageScene,
  card: VideoBoardCard,
  stage: DirectorStage,
  aspect: number,
  figure: Figure,
  onProgress: (done: number) => void,
  cancelled: () => boolean
) {
  const seconds = stageSeconds(card, stage.shots.length);
  const total = seconds.reduce((sum, item) => sum + item, 0);
  if (total > PREVIS_MAX_SECONDS)
    throw new Error(
      `白模视频最长 ${PREVIS_MAX_SECONDS} 秒，这一段有 ${Math.round(total)} 秒。`
    );
  const { w, h } = frameSize(aspect, 832);
  const frames = Math.max(1, Math.round(total * PREVIS_FPS));
  const images: Blob[] = [];
  let shot = 0;
  let began = 0;
  for (let i = 0; i < frames; i++) {
    if (cancelled()) return undefined;
    const at = i / PREVIS_FPS;
    while (shot < seconds.length - 1 && at >= began + seconds[shot])
      began += seconds[shot++];
    const frame = stageAt(stage, shot, (at - began) / seconds[shot]);
    scene.pose(stage, shot, frame, at, figure);
    images.push(
      await blobOf(
        scene.draw("camera", w, h, frame.camera, undefined, true),
        "image/jpeg",
        0.78
      )
    );
    if (i % 5 === 0) onProgress(i / frames);
  }
  onProgress(1);
  return new Blob(images, { type: "video/x-motion-jpeg" });
}

async function post<T>(
  endpoint: string,
  file: Blob,
  name: string,
  use?: string
) {
  const body = new FormData();
  body.set("file", new File([file], name, { type: file.type }));
  if (use) body.set("use", use);
  const response = await fetch(endpoint + "/media", {
    method: "POST",
    body,
    signal: AbortSignal.timeout(120_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "没有传上去，请再试一次。");
  return data as T;
}
export const uploadStageImage = (endpoint: string, image: Blob, name: string) =>
  post<{ reference: VideoBoardReference }>(endpoint, image, `${name}.png`);
export const uploadStageVideo = (endpoint: string, frames: Blob) =>
  post<{ media: MuseMedia }>(endpoint, frames, "previs.mjpeg", "previs");

export function download(source: Blob | string, name: string) {
  const url = typeof source === "string" ? source : URL.createObjectURL(source);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  if (typeof source !== "string")
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
