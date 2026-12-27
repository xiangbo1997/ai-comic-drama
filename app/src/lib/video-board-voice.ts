import type { VideoBoardCard } from "./video-board";
import { museShotLines, museSpeaker } from "./muse-task-planner";
import { z } from "zod";
import type { VideoBoardReference } from "@/lib/video-board-references";
import { parseVideoBoardMentions } from "@/lib/video-board-references";

export const videoBoardVoiceRequestSchema = z
  .object({
    operationId: z.string().min(1).max(160),
    resultId: z.string().min(1).max(160),
    ttsConfigId: z.string().min(1).max(160).optional(),
    lines: z
      .array(
        z
          .object({
            start: z.number().int().nonnegative(),
            end: z.number().int().positive(),
            startMs: z.number().int().min(0).max(3_600_000),
            referenceId: z.string().min(1).max(160),
          })
          .strict()
      )
      .min(1)
      .max(100),
    mixOriginalAudio: z.boolean(),
  })
  .strict();
export type VideoBoardVoiceRequest = z.infer<
  typeof videoBoardVoiceRequestSchema
>;
export interface VideoBoardResolvedVoiceLine {
  start: number;
  end: number;
  startMs: number;
  referenceId: string;
  text: string;
  speaker: string;
  voiceId: string;
  provider: string;
}
export function resolveVideoBoardVoiceLines(
  prompt: string,
  references: VideoBoardReference[],
  lines: VideoBoardVoiceRequest["lines"],
  durationSeconds: number
): VideoBoardResolvedVoiceLine[] {
  const source: Array<{ start: number; end: number; header: string }> = [];
  const pattern =
    /(?:^|\n)(?:台词|对白|旁白)(?:[（(]([^\n）)]*)[）)])?[：:]([^\n]+)/gu;
  for (const match of prompt.matchAll(pattern)) {
    const start = match.index! + match[0].length - match[2].length;
    source.push({
      start,
      end: start + match[2].length,
      header: match[1] ?? "旁白",
    });
  }
  const seen = new Set<number>();
  return lines.map((line) => {
    const original = source.find(
      (item) => item.start === line.start && item.end === line.end
    );
    if (!original)
      throw new Error("台词范围与结果原文不一致，请重新读取后选择完整对白");
    if (seen.has(line.start)) throw new Error("同一句台词不能重复提交");
    seen.add(line.start);
    if (line.startMs >= durationSeconds * 1000)
      throw new Error("台词开始时间必须位于视频内");
    const voice = references.find(
      (ref) => ref.id === line.referenceId && ref.type === "voice"
    );
    if (!voice?.voiceId || !voice.provider || !voice.assetId)
      throw new Error("请选择已关联角色的具体音色");
    const speaker = original.header
      .split(/[@＠·]/u)[0]
      .replace(/的声音$/u, "")
      .trim();
    if (!speaker || speaker.normalize("NFKC") !== voice.name.normalize("NFKC"))
      throw new Error("所选音色不属于这句台词的说话人，请为该角色关联音色");
    const parsedHeader = parseVideoBoardMentions(original.header, references);
    const marked = references.filter(
      (ref) =>
        ref.type === "voice" &&
        parsedHeader.occurrences.some(
          (mention) => mention.referenceId === ref.id
        )
    );
    if (marked.length && !marked.some((ref) => ref.id === voice.id))
      throw new Error("台词原文已指定其他音色，请核对说话人引用");
    if (
      !marked.length &&
      references.some(
        (ref) =>
          ref.type === "voice" &&
          ref.name === voice.name &&
          ref.assetId !== voice.assetId
      )
    )
      throw new Error("同名说话人有多个角色资产，请在台词头部明确关联音色");
    return {
      ...line,
      text: prompt.slice(line.start, line.end),
      speaker,
      voiceId: voice.voiceId,
      provider: voice.provider,
    };
  });
}
export function voiceJobFailureStatus(
  message: string,
  submitting: boolean
): "FAILED" | "UNKNOWN" {
  if (submitting) return "UNKNOWN";
  return "FAILED";
}

// 旧正文仅在没有结构化台词时使用。画板和服务端都从同一个候选快照还原台词范围。
export function directorVoiceSource(
  card: VideoBoardCard,
  fallback = card.prompt
) {
  let cursor = 0;
  const rows =
    card.direction?.shots.flatMap((shot, i) => {
      const lines = museShotLines(
        shot,
        card.shotSources?.[i]?.shotId ?? String(i)
      );
      const result = lines.map((line) => ({
        speakerId: line.speakerId,
        text: line.text,
        name: museSpeaker(shot, line),
        startMs: cursor + line.startMs,
        voiceRefId: line.voiceRefId,
      }));
      cursor += Math.round((shot.seconds ?? 0) * 1000);
      return result;
    }) ?? [];
  if (!rows.length) return { prompt: fallback, rows: [] };
  const prompt = rows
    .map((l) => "对白（" + l.name + "）：" + l.text)
    .join("\n");
  return { prompt, rows };
}
