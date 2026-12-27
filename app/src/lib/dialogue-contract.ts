import { z } from "zod";
import {
  identitySchema,
  resolveIdentity,
  type EpisodeIdentity,
} from "./episode-identity";

const id = z.string().trim().min(1).max(160);
const text = z.string().trim().min(1).max(4000);

export const dialogueDeliverySchema = z.enum([
  "onscreen",
  "offscreen",
  "narration",
]);
export type DialogueDelivery = z.infer<typeof dialogueDeliverySchema>;

/** 单句原始对白，与兼容旧稿的整镜 dialogue 字段分开保存。 */
export const dialogueLineSchema = z
  .object({
    id,
    sourceLine: z.number().int().positive(),
    originalLabel: z.string().trim().min(1).max(160),
    text,
    // Optional while a draft is being repaired. Server review reports PENDING.
    speakerId: identitySchema.shape.id.optional(),
    delivery: dialogueDeliverySchema,
    lipSync: z.boolean(),
    listenerIds: z.array(id).max(50),
    voiceRefId: id.nullable().optional(),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
  })
  .strict()
  .superRefine((line, ctx) => {
    if (line.endMs <= line.startMs)
      ctx.addIssue({
        code: "custom",
        path: ["endMs"],
        message: "对白结束时间必须晚于开始时间",
      });
  });
export type DialogueLine = z.infer<typeof dialogueLineSchema>;

export const characterReferenceSchema = z
  .object({
    characterId: id,
    // Drafts may omit one side. Continuity review reports PENDING instead of
    // making the whole version unreadable.
    identityReferenceIds: z.array(id).max(20).optional(),
    costumeReferenceIds: z.array(id).max(20).optional(),
    costumeId: id.optional(),
    appearanceState: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type CharacterReferenceContract = z.infer<
  typeof characterReferenceSchema
>;

export type DialogueIssue = {
  status: "PENDING" | "FAIL";
  field: string;
  message: string;
};

/** Muse 当前单段通道只对单一说话人提供稳定约束。 */
export function splitDialogueTasks(
  lines: readonly DialogueLine[],
  protocol: string
): DialogueLine[][] {
  const speakers = new Set(lines.map((line) => line.speakerId).filter(Boolean));
  if (protocol === "muse2api" && speakers.size > 1)
    return lines.map((line) => [line]);
  return [lines.slice() as DialogueLine[]];
}

export function multiSpeakerTaskIssue(
  lines: readonly unknown[],
  protocol: string
) {
  const parsed = lines
    .map((line) => dialogueLineSchema.safeParse(line))
    .filter(
      (result): result is { success: true; data: DialogueLine } =>
        result.success
    )
    .map((result) => result.data);
  if (protocol !== "muse2api" || parsed.length < 2) return null;
  const speakers = new Set(
    parsed.map((line) => line.speakerId).filter(Boolean)
  );
  return speakers.size > 1
    ? "Muse 当前通道不能稳定执行多人轮流对白，请按 dialogueLine 拆成多个生成任务，每个任务保留唯一 speaker_id。"
    : null;
}

/** Validate line-level identity, time and delivery without changing source text. */
export function inspectDialogueLines(
  lines: readonly unknown[],
  options: {
    durationMs: number;
    cast: readonly EpisodeIdentity[];
    visible: readonly string[];
  }
): DialogueIssue[] {
  const issues: DialogueIssue[] = [];
  const ids = new Set<string>();
  const castIds = new Set(options.cast.map((entry) => entry.id));
  const visibleIds = new Set(
    options.visible
      .map((entry) => resolveIdentity(entry, options.cast)?.id)
      .filter((entry): entry is string => Boolean(entry))
  );
  for (const [index, value] of lines.entries()) {
    const parsed = dialogueLineSchema.safeParse(value);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      issues.push({
        status: "FAIL",
        field: `dialogueLines[${index}]`,
        message: first?.message ?? "对白行结构无效。",
      });
      continue;
    }
    const line = parsed.data;
    if (ids.has(line.id))
      issues.push({
        status: "FAIL",
        field: "dialogueLine.id",
        message: `对白行 ID ${line.id} 重复。`,
      });
    ids.add(line.id);
    if (!line.speakerId)
      issues.push({
        status: "PENDING",
        field: "speakerId",
        message: `对白行「${line.originalLabel}：${line.text}」缺少唯一 speaker_id，不能按静默处理。`,
      });
    else if (!castIds.has(line.speakerId))
      issues.push({
        status: "FAIL",
        field: "speakerId",
        message: `对白行 ${line.id} 的 speaker_id 不在本集人物档案中。`,
      });
    const identity = resolveIdentity(line.originalLabel, options.cast);
    if (!identity)
      issues.push({
        status: "PENDING",
        field: "originalLabel",
        message: `对白行 ${line.id} 的原署名「${line.originalLabel}」没有唯一人物档案。`,
      });
    else if (line.speakerId && identity.id !== line.speakerId)
      issues.push({
        status: "FAIL",
        field: "speakerId",
        message: `对白行 ${line.id} 的原署名与 speaker_id 不一致。`,
      });
    if (
      line.delivery === "onscreen" &&
      line.speakerId &&
      !visibleIds.has(line.speakerId)
    )
      issues.push({
        status: "PENDING",
        field: "delivery",
        message: `对白行 ${line.id} 标为画内对白，但说话人没有出现在本镜。`,
      });
    if (line.endMs > options.durationMs)
      issues.push({
        status: "FAIL",
        field: "dialogueLine.time",
        message: `对白行 ${line.id} 的时间窗超出镜长。`,
      });
    for (const listener of line.listenerIds)
      if (!castIds.has(listener))
        issues.push({
          status: "FAIL",
          field: "listenerIds",
          message: `对白行 ${line.id} 的听者 ${listener} 不在本集人物档案中。`,
        });
  }
  return issues;
}
