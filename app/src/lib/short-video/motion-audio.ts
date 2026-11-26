import { BGM_TRACKS } from "@/lib/bgm-library";
import { SFX_LIBRARY } from "@/lib/sfx-library";
import type { BackgroundMusic, SceneSfx } from "@/types/export-style";
import { SvError } from "./errors";

const groove = BGM_TRACKS.find((track) => track.id === "upbeat-tibet-groove");
const boing = SFX_LIBRARY.find((entry) => entry.id === "comedy-boing");
const rimshot = SFX_LIBRARY.find((entry) => entry.id === "comedy-rimshot");
if (!groove || !boing || !rimshot)
  throw new Error("图片动态漫内置音频清单缺失");

const selectedGroove = groove;
const audioAssets = new Set([groove.url, boing.file, rimshot.file]);

/** 只接受固定清单的原始pathname，不解码、不拼接用户URL或目录。 */
export function trustedMotionAudioAssetPathname(
  pathname: string
): string | null {
  return audioAssets.has(pathname) ? pathname : null;
}

type MotionAudioScene = {
  sceneId: string;
  beat?: string | null;
  duration?: number;
  sfxOffsetSec?: number;
};
export type MotionAudioOptions = {
  backgroundMusic: BackgroundMusic;
  sfx: SceneSfx[];
  autoTransitionSfx: false;
  autoBgmSegments: false;
};

export function buildMotionAudioOptions(
  sceneMap: readonly MotionAudioScene[]
): MotionAudioOptions {
  for (const shot of sceneMap) {
    if (
      shot.sfxOffsetSec !== undefined &&
      (!Number.isFinite(shot.sfxOffsetSec) ||
        shot.sfxOffsetSec < 0 ||
        !Number.isFinite(shot.duration) ||
        shot.sfxOffsetSec >= shot.duration!)
    )
      throw new SvError(422, "SFX_TIMING_INVALID", "音效时点须在镜头内");
  }
  const sfx: SceneSfx[] = [];
  const reversal = sceneMap
    .slice(0, -1)
    .find((shot) => shot.beat === "reversal");
  const last = sceneMap[sceneMap.length - 1];
  // 每片最多两个包袱音，默认关闭逐镜whoosh，避免音效替内容制造假热闹。
  if (reversal)
    sfx.push({
      sceneId: reversal.sceneId,
      sfxId: "comedy-boing",
      offsetSec: reversal.sfxOffsetSec ?? 0,
      volume: 0.28,
      mode: "oneshot",
    });
  if (last?.beat === "payoff" && last.sceneId !== reversal?.sceneId)
    sfx.push({
      sceneId: last.sceneId,
      sfxId: "comedy-rimshot",
      offsetSec: last.sfxOffsetSec ?? 0,
      volume: 0.24,
      mode: "oneshot",
    });
  return {
    backgroundMusic: {
      enabled: sceneMap.length > 0,
      trackId: selectedGroove.id,
      url: selectedGroove.url,
      volume: 0.13,
      fadeIn: 0.25,
      fadeOut: 0.6,
      loop: true,
      ducking: true,
    },
    sfx,
    autoTransitionSfx: false,
    autoBgmSegments: false,
  };
}
