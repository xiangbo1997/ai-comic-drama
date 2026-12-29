import { getUserLLMConfig } from "@/lib/ai-config";
import { supportsVisionChat } from "./ai/vision-chat";
import { stableHash } from "@/lib/stable-hash";
export async function auditConfig(userId: string) {
  const config = await getUserLLMConfig(userId);
  if (!config || !supportsVisionChat(config)) return;
  const speechModel = process.env.DIRECTOR_SPEECH_MODEL || "whisper-1";
  return {
    config,
    speechModel,
    hash: stableHash([
      "director-audit-v2",
      config.configId,
      config.model,
      config.baseUrl,
      config.protocol,
      speechModel,
    ]),
  };
}
