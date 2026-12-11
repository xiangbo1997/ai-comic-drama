import { z } from "zod";

export const ScriptImportInputZ = z.object({
  sourceText: z
    .string()
    .min(1)
    .max(20000)
    .refine(
      (text) => !!text.trim() && !text.includes("\0"),
      "请提供有效纯文本脚本"
    ),
  style: z.string().trim().min(1).max(50),
  aspectRatio: z.string().min(1).max(20),
  durationSec: z.number().int().min(10).max(600),
  genre: z.string().trim().max(100).optional(),
  reuseProducerTask: z.literal(true).optional(),
});
export type ScriptImportInput = z.infer<typeof ScriptImportInputZ>;

/** 只记录字段、类型与长度，诊断不包含原稿或模型字段值。 */
export class ScriptImportAnalysisError extends Error {
  constructor(
    message: string,
    public readonly diagnostics: {
      version: 1;
      stage: "json" | "schema";
      issues: Array<{
        path: string;
        code: string;
        receivedType?: string;
        stringLength?: number;
        minimum?: number;
        maximum?: number;
      }>;
    }
  ) {
    super(message);
    this.name = "ScriptImportAnalysisError";
  }
}
