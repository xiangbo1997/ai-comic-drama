import { assetHash } from "./contracts";
import type { TimedShot } from "@/lib/timed-storyboard";

export function productionShotHash(location: string, shot: TimedShot) {
  return assetHash({
    location,
    visual: shot.visual,
    startMs: shot.startMs,
    endMs: shot.endMs,
    shotSize: shot.shotSize,
    lighting: shot.lighting,
    camera: shot.camera,
    speaker: shot.speaker,
    dialogue: shot.dialogue,
    action: shot.action,
    sound: shot.sound,
    continuity: shot.continuity,
    ...(shot.direction
      ? {
          direction: shot.direction,
          stateBefore: shot.stateBefore,
          stateAfter: shot.stateAfter,
          evidenceLayers: shot.evidenceLayers,
          generation: shot.generation,
          castReferences: shot.castReferences,
        }
      : {}),
  });
}
