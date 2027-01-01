import { NextRequest } from "next/server";
import { z } from "zod";
import * as store from "@/services/screenplay/store";
import {
  WRITING_SETTINGS_BODY_LIMIT,
  writingApi,
  writingBody,
  WritingHttpError,
} from "@/services/screenplay/http";
import {
  WritingSettingsZ,
  WritingRunScopeZ,
  WritingRepairSelectionZ,
  WritingScriptTextZ,
} from "@/lib/screenplay/contracts";
import { readEpisodeProduction } from "@/services/screenplay/storyboard";
import { exportWritingDocument } from "@/services/screenplay/export";
import { acceptWritingPlanDeviation } from "@/services/screenplay/plan-deviation";
import {
  writingRepairBatch,
  WritingRepairBatchZ,
} from "@/services/screenplay/repair-batch";
import {
  readWritingHistory,
  restoreWritingRevision,
  WritingHistoryQueryZ,
  WritingRestoreZ,
} from "@/services/screenplay/history";
import { openInAgent } from "@/services/director/script-thread";
export const maxDuration = 60;
type Context = { params: Promise<{ path: string[] }> };
const VersionZ = z.number().int().positive();
const ReferenceZ = z
  .object({
    title: z.string().trim().min(1).max(200),
    text: z.string().min(1).max(200000),
    purpose: z
      .enum(["source", "plot", "character", "style", "background", "other"])
      .optional(),
    notes: z.string().trim().max(500).optional(),
    replaceId: z.string().min(1).max(128).optional(),
    expectedVersion: VersionZ.optional(),
  })
  .refine((input) => !input.replaceId || input.expectedVersion !== undefined);
const UpdateZ = z.object({
  expectedVersion: VersionZ,
  title: z.string().trim().min(1).max(200).optional(),
  settings: WritingSettingsZ.optional(),
});
const EditZ = z.object({
  artifactId: z.string().min(1).max(128),
  expectedVersion: VersionZ,
  text: z.string().max(100000).optional(),
  content: z.record(z.string(), z.unknown()).optional(),
  locked: z.boolean().optional(),
  confirmed: z.boolean().optional(),
  applyCandidateRevisionId: z.string().max(128).optional(),
  planningEventId: z.string().min(1).max(120).optional(),
  planningMove: z
    .object({
      eventId: z.string().min(1).max(120),
      toUnitKey: z.string().min(1).max(120),
      exchangeId: z.string().min(1).max(120).optional(),
    })
    .strict()
    .optional(),
});
const StartZ = z.object({
  expectedVersion: VersionZ,
  revisionId: z.string().min(1).max(128),
  budgetLimit: z.number().int().min(1).max(2000).optional(),
  acceptAdvice: z.boolean().optional(),
});
const JobZ = z.object({
  action: z.enum([
    "analyze_requirements",
    "inspect_requirements",
    "skeleton",
    "plan",
    "outline",
    "beats",
    "script",
    "review",
    "revise",
    "polish",
    "parse",
    "final_review",
  ]),
  artifactKind: z.enum([
    "idea",
    "skeleton",
    "plan",
    "outline",
    "beats",
    "script",
  ]),
  unitKey: z.string().max(100),
  idempotencyKey: z.string().regex(/^[a-zA-Z0-9:_-]{1,200}$/),
  expectedVersion: VersionZ,
  auto: z.boolean().optional(),
  confirmRequirements: z.boolean().optional(),
  budgetLimit: z.number().int().min(1).max(2000).optional(),
  scope: WritingRunScopeZ.nullable().optional(),
  repairBaseReviewId: z.string().min(1).max(128).optional(),
  reviewCandidateRevisionId: z.string().min(1).max(128).optional(),
  repairSelection: WritingRepairSelectionZ.optional(),
  revisionIssueNumbers: z
    .array(z.number().int().positive())
    .min(1)
    .max(100)
    .optional(),
  skeletonOptionCount: z.number().int().min(1).max(3).optional(),
});
async function handle(request: NextRequest, context: Context) {
  return writingApi(request, async (user) => {
    const [id, resource, child, ...extra] = (await context.params).path;
    if (!id || extra.length) throw new WritingHttpError("页面不存在", 404);
    if (request.method === "GET") {
      if (!resource) return store.readWritingWorkspace(user, id);
      if (resource === "references" && child)
        return store.readWritingReference(user, id, child);
      if (resource === "history" && !child)
        return readWritingHistory(
          user,
          id,
          WritingHistoryQueryZ.parse(
            Object.fromEntries(request.nextUrl.searchParams)
          )
        );
      if (resource === "production" && !child)
        return readEpisodeProduction(
          user,
          id,
          z
            .object({
              unitKey: z.string().min(1).max(160),
              revisionId: z.string().min(1).max(128),
              expectedVersion: z.coerce.number().int().positive(),
            })
            .parse(Object.fromEntries(request.nextUrl.searchParams))
        );
      if (resource === "export" && !child)
        return exportWritingDocument(user, id, request.nextUrl.searchParams);
    }
    if (request.method === "DELETE" && resource === "references" && child)
      return store.deleteWritingReference(user, id, child);
    if (request.method === "DELETE" && !resource)
      return store.deleteWritingWorkspace(user, id);
    if (request.method === "PATCH") {
      if (!resource)
        return store.updateWritingWorkspace(
          user,
          id,
          UpdateZ.parse(await writingBody(request, WRITING_SETTINGS_BODY_LIMIT))
        );
      if (resource === "artifacts" && !child)
        return store.editWritingArtifact(
          user,
          id,
          EditZ.parse(await writingBody(request))
        );
    }
    if (request.method === "POST" && !child) {
      const body = await writingBody(request);
      if (resource === "start")
        return store.startWritingFromStory(user, id, StartZ.parse(body));
      if (resource === "agent") return openInAgent(user, id);
      if (resource === "jobs")
        return store.startWritingJob(user, id, JobZ.parse(body));
      if (resource === "initialize-episodes")
        return store.initializeWritingEpisodes(
          user,
          id,
          z.object({ expectedVersion: VersionZ }).parse(body).expectedVersion
        );
      if (resource === "artifact-draft")
        return store.saveWritingArtifactDraft(
          user,
          id,
          z
            .object({
              kind: z.enum(["skeleton", "plan", "outline", "beats"]),
              unitKey: z.string().min(1).max(100),
              expectedVersion: VersionZ,
              text: z
                .string()
                .min(1)
                .max(100000)
                .refine((value) => !!value.trim()),
            })
            .parse(body)
        );
      if (resource === "script-draft")
        return store.saveWritingScriptDraft(
          user,
          id,
          z
            .object({
              unitKey: z.string().min(1).max(100),
              expectedVersion: VersionZ,
              text: WritingScriptTextZ,
            })
            .parse(body)
        );
      if (resource === "requirements-baseline")
        return store.confirmWritingRequirements(
          user,
          id,
          z
            .object({
              expectedVersion: VersionZ,
              revisionId: z.string().min(1).max(128),
            })
            .parse(body)
        );
      if (resource === "requirements-suggestions")
        return store.applyWritingRequirementsSuggestions(
          user,
          id,
          z
            .object({
              expectedVersion: VersionZ,
              candidateRevisionId: z.string().min(1).max(128),
              suggestionIds: z.array(z.string().min(1).max(120)).min(1).max(18),
            })
            .parse(body)
        );
      if (resource === "restore")
        return restoreWritingRevision(user, id, WritingRestoreZ.parse(body));
      if (resource === "repair-batch")
        return writingRepairBatch(user, id, WritingRepairBatchZ.parse(body));
      if (resource === "accept-deviation")
        return acceptWritingPlanDeviation(
          user,
          id,
          z
            .object({
              unitKey: z.string().min(1).max(120),
              candidateRevisionId: z.string().min(1).max(128),
              eventId: z.string().min(1).max(120),
              expectedVersion: VersionZ,
            })
            .parse(body)
        );
      if (resource === "pause") return store.pauseWritingWorkspace(user, id);
      if (resource === "resolve-unknown")
        return store.acknowledgeWritingUnknown(
          user,
          id,
          z
            .object({
              jobId: z.string().min(1).max(128),
              expectedVersion: VersionZ,
              decision: z.enum(["retry", "stop"]),
            })
            .parse(body)
        );
      if (resource === "resume")
        return store.resumeWritingWorkspace(
          user,
          id,
          z
            .object({
              expectedVersion: VersionZ,
              budgetLimit: z.number().int().min(1).max(2000).optional(),
            })
            .parse(body)
        );
      if (resource === "references")
        return store.addWritingReference(user, id, ReferenceZ.parse(body));
    }
    throw new WritingHttpError("接口不存在", 404);
  });
}
export const GET = handle;
export const PATCH = handle;
export const POST = handle;
export const DELETE = handle;
