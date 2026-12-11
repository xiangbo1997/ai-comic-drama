import { z } from "zod";
export const MarketGuidanceZ = z.object({
  version: z.literal(1),
  observedAt: z.iso.datetime(),
  status: z.enum(["PARTIAL", "UNKNOWN", "STALE"]),
  summary: z.string(),
  observations: z
    .array(
      z.object({
        category: z.enum(["genre", "medium"]),
        label: z.string(),
        quote: z.string(),
        sourceTitle: z.string(),
        sourceUrl: z.url(),
        publishedAt: z.string().nullable(),
        contentHash: z.string().length(64),
      })
    )
    .max(12),
  limitations: z.array(z.string()),
});
export type MarketGuidance = z.infer<typeof MarketGuidanceZ>;

export function markGuidanceAge(
  report: MarketGuidance,
  now = Date.now()
): MarketGuidance {
  const age = now - Date.parse(report.observedAt);
  return age > 36 * 3600000 || age < -60000
    ? { ...report, status: "STALE" }
    : report;
}
