import type { AIServiceConfig } from "@/types";

/** 固定用途的小任务上限，不超过模型登记值。推理模型的思考也占这个额度，不要设得过紧。 */
export const capTokens = (
  config: Pick<AIServiceConfig, "maxOutputTokens">,
  tokens: number
) => Math.min(tokens, config.maxOutputTokens ?? tokens);
