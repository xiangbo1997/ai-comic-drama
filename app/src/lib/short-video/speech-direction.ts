import type { SvScript } from "./contracts";
import { SvError } from "./errors";

// 只使用兼容语音接口已有的六种经典声线；按角色顺序分配，不推断性别或表演风格。
export const SHORT_VIDEO_OPENAI_VOICES = [
  "nova",
  "onyx",
  "fable",
  "echo",
  "shimmer",
  "alloy",
] as const;
const supportedVoices = new Set<string>(SHORT_VIDEO_OPENAI_VOICES);

export type ResolvedShotSpeech = {
  text: string;
  voiceId?: string;
  speed?: number;
};

/** 将明确说话人绑定到可执行的配音参数；旧脚本不根据画面角色猜测说话人。 */
export function resolveShotSpeech(
  script: SvScript,
  shot: SvScript["shots"][number],
  protocol: string
): ResolvedShotSpeech {
  const text = [shot.dialogue, shot.narration].filter(Boolean).join("\n");
  if (!shot.speakerKey) return { text };
  const speakerIndex = script.characters.findIndex(
    (character) => character.key === shot.speakerKey
  );
  if (speakerIndex < 0 || !shot.dialogue.trim() || shot.narration.trim())
    throw new SvError(
      422,
      "SCRIPT_SPEAKER_INVALID",
      "说话人必须对应现有角色且本镜只能包含该角色对白，请拆开旁白和对白"
    );

  const voice = script.characters[speakerIndex].voice;
  if (!voice)
    return protocol === "openai"
      ? {
          text,
          voiceId:
            SHORT_VIDEO_OPENAI_VOICES[
              speakerIndex % SHORT_VIDEO_OPENAI_VOICES.length
            ],
        }
      : { text };
  if (
    protocol !== "openai" ||
    !supportedVoices.has(voice.voiceId) ||
    (voice.speed !== undefined &&
      (!Number.isFinite(voice.speed) || voice.speed < 0.7 || voice.speed > 1.3))
  )
    throw new SvError(
      422,
      "TTS_VOICE_UNSUPPORTED",
      "角色声线与所选语音服务不匹配或语速无效，请修改角色配音或选择兼容语音服务"
    );
  return {
    text,
    voiceId: voice.voiceId,
    ...(voice.speed !== undefined ? { speed: voice.speed } : {}),
  };
}
