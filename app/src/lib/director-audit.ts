import { z } from "zod";

export function frameTimes(
  seconds: number,
  windows: readonly { startMs: number; endMs: number }[]
) {
  if (!Number.isFinite(seconds) || seconds <= 0) return [];
  const end = Math.round(seconds * 1000);
  const times = [0, Math.floor(end / 2), Math.max(0, end - 200)];
  for (const w of windows.slice(0, 3))
    times.push(w.startMs, Math.floor((w.startMs + w.endMs) / 2), w.endMs);
  return [
    ...new Set(times.filter((t) => Number.isInteger(t) && t >= 0 && t < end)),
  ].sort((a, b) => a - b);
}
const flag = z.boolean().nullable();
const schema = z
  .object({
    identity: flag,
    people: flag,
    room: flag,
    costume: flag,
    props: flag,
    action: flag,
    continuity: flag,
    lipSync: flag,
    intent: flag.optional(),
    atMs: z.number().int(),
    note: z.string().trim().min(1).max(240),
  })
  .strict();
export type MouthEvidence = {
  atMs: number;
  expected: string | null;
  status: "matched" | "mismatch" | "uncertain";
  observed: {
    name: string;
    center: number;
    border: number;
    moving: boolean | null;
  }[];
};
export type FrameReview = {
  speaker?: "matched" | "mismatch" | "uncertain" | "not_required";
  mouthEvidence?: MouthEvidence[];
  intent?: "passed" | "failed" | "uncertain";
  referenceHashes?: string[];
  status: "passed" | "failed" | "uncertain" | "not_run";
  note: string;
  atMs?: number;
  checks?: z.infer<typeof schema>;
  speech?: "matched" | "different" | "not_run" | "not_required";
};
export function parseFrameReview(text: string, times: number[]): FrameReview {
  try {
    const parsed = schema.parse(
      JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/giu, ""))
    );
    if (times.includes(parsed.atMs)) {
      const values = Object.values(parsed);
      return {
        status: values.includes(false)
          ? "failed"
          : values.includes(null)
            ? "uncertain"
            : "passed",
        atMs: parsed.atMs,
        note: parsed.note,
        checks: parsed,
      };
    }
  } catch {
    /* 无有效证据时保留人工复核入口 */
  }
  return {
    status: "uncertain",
    note: "未取得可定位的看片意见，请核对采样帧。",
  };
}
export function dialogueMatches(expected: string, heard: string) {
  const normalize = (s: string) =>
    s.normalize("NFKC").replace(/[\s\p{P}]/gu, "");
  return !!normalize(expected) && normalize(expected) === normalize(heard);
}
