import { z } from "zod";
import { voiceDisplayName } from "@/lib/voice-casting";

export interface AssetVoice {
  voiceId: string;
  voiceProvider: string;
  voiceName: string;
  voiceDirection?: string;
}

export const ReviseAssetVoiceZ = z
  .object({
    expectedVersion: z.number().int().positive(),
    voiceId: z
      .string()
      .trim()
      .max(160)
      .refine((id) => !id || !!voiceDisplayName(id), "请选择存在的音色"),
    voiceDirection: z.string().trim().max(500).default(""),
  })
  .strict();

export function assetVoiceDefinition(
  definition: Record<string, unknown>,
  voice?: AssetVoice
) {
  return voice ? { ...definition, ...voice } : definition;
}

export function readAssetVoice(value: unknown): AssetVoice | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("voiceId" in value) ||
    typeof value.voiceId !== "string"
  )
    return;
  return {
    voiceId: value.voiceId,
    voiceProvider:
      "voiceProvider" in value && typeof value.voiceProvider === "string"
        ? value.voiceProvider
        : "",
    voiceName:
      "voiceName" in value && typeof value.voiceName === "string"
        ? value.voiceName
        : "",
    voiceDirection:
      "voiceDirection" in value && typeof value.voiceDirection === "string"
        ? value.voiceDirection
        : undefined,
  };
}
