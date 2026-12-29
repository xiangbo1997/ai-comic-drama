import { z } from "zod";
import { CREDENTIAL_MAX_LEN, type TitleCardsConfig } from "./title-cards";

const field = z
  .string()
  .trim()
  .max(CREDENTIAL_MAX_LEN)
  .regex(/^[^{}\\\p{Cc}\p{Cf}]*$/u);
const number = field.refine((s) => !s || /\p{N}/u.test(s));
export const filmOpening = z
  .object({
    title: field.min(1),
    licenseNo: number.optional(),
    approvalNo: number.optional(),
    programNo: number.min(1),
  })
  .strict()
  .refine((v) => !!(v.licenseNo || v.approvalNo));
export type FilmOpening = z.infer<typeof filmOpening>;
export type OpeningForm = FilmOpening & { version: string };
export function openingValues(title: string, params: unknown): FilmOpening {
  const saved = (params as { titleCards?: TitleCardsConfig } | null)?.titleCards
    ?.credentials;
  const text = (s: unknown) => (typeof s === "string" ? s.trim() : "");
  return {
    title: text(title),
    licenseNo: text(saved?.licenseNo),
    approvalNo: text(saved?.approvalNo),
    programNo: text(saved?.programNo),
  };
}
export const missingOpening =
  "请填写本集剧名、节目编号，以及许可证号或批准文件编号。编号须含数字，已保留原剪辑。";

export type FilmReview = {
  status: "passed" | "failed" | "uncertain" | "not_run";
  story?: string;
  weakest: string;
  atMs?: number;
  times?: number[];
};
export function filmSampleTimes(durationSec: number) {
  if (!Number.isFinite(durationSec) || durationSec < 2) return [];
  const end = Math.round(durationSec * 1000) - 200;
  const n = Math.min(16, Math.max(4, Math.ceil(durationSec / 3) + 1));
  return Array.from({ length: n }, (_, i) => Math.round((i * end) / (n - 1)));
}

const observed = z
  .object({
    story: z.string().trim().min(1).max(300),
    weakest: z.string().trim().min(1).max(300),
    clear: z.boolean().nullable(),
    pace: z.boolean().nullable(),
    atMs: z.number().int().nonnegative(),
  })
  .strict();
export function parseFilmReview(answer: string, times: number[]): FilmReview {
  try {
    const item = observed.parse(
      JSON.parse(
        answer.replace(/^\s*\x60{3}(?:json)?\s*|\s*\x60{3}\s*$/giu, "")
      )
    );
    const { story, weakest, atMs, pace, clear } = item;
    if (times.includes(atMs))
      return {
        story,
        weakest,
        atMs,
        times,
        status:
          pace === false || clear === false
            ? "failed"
            : pace && clear
              ? "passed"
              : "uncertain",
      };
  } catch {
    // 缺字段或伪造时间点不能签发通过结论。
  }
  return {
    status: "uncertain",
    weakest: "未取得可定位的审片意见，请完整观看后决定。",
    times,
  };
}
