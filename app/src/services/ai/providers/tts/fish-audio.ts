/** Fish Audio 语音合成。模型放在请求头，音色是平台上的声音编号。 */
import type { TTSProvider } from "../../types";
import { safeFetch } from "@/lib/url-guard";
import { fishVoiceReference } from "@/lib/tts-voice";
import { trimUrl } from "../base";

const DEFAULT_BASE_URL = "https://api.fish.audio";
const ERRORS: Record<number, string> = {
  401: "密钥无效，请在模型设置中核对",
  402: "账户余额不足，请充值后重试",
  429: "请求过快，请稍后重试",
};

export const fishAudioUrl = (baseUrl: string | undefined, path: string) =>
  `${trimUrl(baseUrl?.trim() || DEFAULT_BASE_URL).replace(/\/v1$/i, "")}${path}`;

export const fishAudioTTS: TTSProvider = {
  async synthesizeSpeech(options, config, requestOptions) {
    const reference =
      fishVoiceReference(options.voiceId) ||
      config.extraConfig?.referenceId?.trim();
    const speed = Math.min(2, Math.max(0.5, options.speed ?? 1));
    const response = await safeFetch(fishAudioUrl(config.baseUrl, "/v1/tts"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        model: config.model || "s2.1-pro",
      },
      body: JSON.stringify({
        text: options.text,
        format: "mp3",
        mp3_bitrate: 128,
        ...(reference && { reference_id: reference }),
        prosody: { speed },
      }),
      signal: requestOptions?.signal,
    });
    if (!response.ok) {
      const detail = ERRORS[response.status];
      const text = detail
        ? ""
        : (await response.text().catch(() => "")).slice(0, 200);
      throw new Error(
        `Fish Audio 语音合成失败（HTTP ${response.status}）：${detail ?? (text || "请稍后重试")}`
      );
    }
    const audio = Buffer.from(await response.arrayBuffer());
    if (
      !audio.length ||
      /json|text/.test(response.headers.get("content-type") ?? "")
    )
      throw new Error("Fish Audio 没有返回有效音频，请重试。");
    return audio;
  },
};
