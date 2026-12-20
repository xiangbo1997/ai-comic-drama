import { z } from "zod";
import type { CreationReceipt } from "@/lib/creation-conversation";

const version = z.number().int().positive();
const seriesId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
export const ScreenplaySeriesActionZ = z.discriminatedUnion("action", [
  z.object({ action: z.literal("plan"), expectedVersion: version }).strict(),
  z
    .object({ action: z.literal("resume"), expectedVersion: version, seriesId })
    .strict(),
  z.object({ action: z.literal("reextract"), seriesId }).strict(),
  z.object({ action: z.literal("stop"), seriesId }).strict(),
  z
    .object({
      action: z.literal("confirm"),
      seriesId,
      budget: z.number().int().nonnegative(),
    })
    .strict(),
]);
export type ScreenplaySeriesAction = z.infer<typeof ScreenplaySeriesActionZ>;
export type ScreenplaySeries = {
  title: string;
  version: number;
  episodeCount: number;
  thread?: string;
  runId?: string;
  receipt?: CreationReceipt;
};
