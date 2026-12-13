import { z } from "zod";
import { WritingEventZ, WritingPlanZ } from "./contracts";
import type {
  WritingArtifactSnapshot,
  WritingGenerationContext,
} from "./types";

export const WritingPlanDeviationZ = z.object({
  planRevisionId: z.string().min(1),
  eventId: z.string().min(1),
  unitKey: z.string().min(1),
  field: z.enum(["actorId", "object", "outcome"]),
  before: z.string(),
  after: z.string(),
  evidence: z.string().max(2000),
});

export type WritingPlanDeviation = z.infer<typeof WritingPlanDeviationZ>;

export function writingPlanDeviations(
  ctx: WritingGenerationContext,
  content: Record<string, unknown>
): WritingPlanDeviation[] {
  if (
    ctx.artifactKind !== "script" ||
    !["script", "revise", "polish"].includes(ctx.action)
  )
    return [];
  const plan = ctx.artifacts.find(
    (item) => item.kind === "plan" && item.unitKey === "global"
  );
  if (!plan?.confirmed || plan.stale) return [];
  const baseline = WritingPlanZ.safeParse(plan.content).data;
  if (!baseline || !Array.isArray(content.events)) return [];
  const byId = new Map(
    baseline.events
      .filter(({ unitKey }) => unitKey === ctx.unitKey)
      .map((event) => [event.id, event])
  );
  return content.events.flatMap((raw) => {
    const event = WritingEventZ.safeParse(raw).data;
    const previous = event && byId.get(event.id);
    if (!event || !previous) return [];
    return (["actorId", "object", "outcome"] as const).flatMap((field) =>
      event[field] === previous[field]
        ? []
        : [
            {
              planRevisionId: plan.revisionId,
              eventId: event.id,
              unitKey: event.unitKey,
              field,
              before: previous[field],
              after: event[field],
              evidence: event.evidence,
            },
          ]
    );
  });
}

export function readWritingPlanDeviations(
  candidate: WritingArtifactSnapshot["candidate"]
) {
  return (
    z
      .array(WritingPlanDeviationZ)
      .max(180)
      .safeParse(candidate?.content.planDeviations).data ?? []
  );
}
