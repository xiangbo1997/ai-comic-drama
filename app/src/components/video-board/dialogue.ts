import type { VideoBoardReference } from "@/lib/video-board-references";
export interface VoiceLineDraft {
  id: string;
  start: number;
  end: number;
  speaker: string;
  text: string;
  startMs: number;
  referenceId: string;
  enabled: boolean;
}
export function boardDialogueLines(
  prompt: string,
  references: VideoBoardReference[]
): VoiceLineDraft[] {
  const lines: VoiceLineDraft[] = [];
  const pattern =
    /(?:^|\n)(?:台词|对白|旁白)(?:[（(]([^\n）)]*)[）)])?[：:]([^\n]+)/gu;
  for (const match of prompt.matchAll(pattern)) {
    const text = match[2];
    const start = match.index! + match[0].length - text.length;
    const header = match[1] ?? "旁白";
    const voices = references.filter(
      (reference) =>
        reference.type === "voice" && header.includes(reference.alias)
    );
    const ref = voices.length === 1 ? voices[0] : undefined;
    const speaker =
      header
        .split(/[@＠·]/u)[0]
        .replace(/的声音$/u, "")
        .trim() || "待确认角色";
    lines.push({
      id: `line-${start}`,
      start,
      end: start + text.length,
      speaker,
      text,
      startMs: 0,
      referenceId: ref?.id ?? "",
      enabled: true,
    });
  }
  return lines;
}
