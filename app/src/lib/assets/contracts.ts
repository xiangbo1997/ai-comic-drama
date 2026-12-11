import { scopeCovers } from "./authoring";
export { scopeCovers } from "./authoring";
import { z } from "zod";
import { ASSET_IMAGE_RATIOS } from "./image-options";
import { stableHash } from "@/lib/short-video/hash";
import type {
  AssetBindingItem,
  AssetCapability,
  AssetReferenceEntry,
  AssetScope,
} from "./types";

const IdZ = z.string().trim().min(1).max(160);
const JsonObjectZ = z
  .record(z.string(), z.unknown())
  .refine((v) => JSON.stringify(v).length <= 50_000, "设定过长");
export const AssetKindZ = z.enum(["character", "location", "prop"]);
export const AssetScopeZ = z
  .object({
    purpose: z.string().trim().min(1).max(120),
    view: z.string().max(120).optional(),
    state: z.string().max(120).optional(),
    style: z.string().max(120).optional(),
  })
  .strict();
export const CreateAssetZ = z
  .object({
    kind: AssetKindZ,
    name: z.string().trim().min(1).max(120),
    definition: JsonObjectZ,
    source: JsonObjectZ.default({}),
    operationId: IdZ,
    projectId: IdZ.optional(),
  })
  .strict();
export const ReviseAssetZ = z
  .object({
    expectedVersion: z.number().int().positive(),
    name: z.string().trim().min(1).max(120),
    definition: JsonObjectZ,
    source: JsonObjectZ.default({}),
  })
  .strict();
export const CreateAssetVariantZ = z
  .object({
    expectedVersion: z.number().int().positive(),
    revisionId: IdZ,
    name: z.string().trim().min(1).max(120),
    axes: JsonObjectZ,
    parentMediaIds: z.array(IdZ).max(8).default([]),
    operationId: IdZ.optional(),
  })
  .strict();
export const SelectAssetMediaZ = z
  .object({
    variantId: IdZ,
    mediaId: IdZ,
    expectedSelectionVersion: z.number().int().nonnegative(),
  })
  .strict();
export const ReviewAssetMediaZ = z
  .object({
    mediaId: IdZ,
    scope: AssetScopeZ,
    status: z.enum(["approved", "rejected"]),
    note: z.string().trim().min(1).max(2000),
    viewed: z.literal(true),
  })
  .strict();
export const AdoptAssetZ = z
  .object({
    projectId: IdZ,
    revisionId: IdZ,
    name: z.string().trim().min(1).max(120),
    operationId: IdZ,
  })
  .strict();
export const AssetStateZ = z
  .object({
    scriptRevisionId: IdZ,
    occurrenceId: IdZ,
    storyBranchId: IdZ,
    storyTime: z.string().min(1).max(120),
    data: JsonObjectZ,
    parentStateId: IdZ.nullable().default(null),
    operationId: IdZ,
  })
  .strict();
export const AssetBindingItemZ = z
  .object({
    instanceId: IdZ,
    revisionId: IdZ,
    variantId: IdZ,
    mediaId: IdZ,
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    startStateRevisionId: IdZ,
    endStateRevisionId: IdZ,
    required: z.boolean(),
    scope: AssetScopeZ,
    relation: z
      .object({
        type: z.enum(["held_by", "worn_by", "attached_to", "embedded_in"]),
        targetInstanceId: IdZ,
        placement: z.string().max(200),
        disposition: z.enum(["retain", "remove", "add"]).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export const BindSceneAssetsZ = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    scriptRevisionId: IdZ,
    occurrenceId: IdZ,
    storyBranchId: IdZ,
    storyTime: z.string().min(1).max(120),
    items: z.array(AssetBindingItemZ).max(30),
  })
  .strict();
export const ConfirmAssetPlanZ = z
  .object({
    expectedVersion: z.number().int().positive(),
    planHash: z.string().regex(/^[a-f0-9]{64}$/),
    idempotencyKey: IdZ,
  })
  .strict();
export const ResolveAssetAttemptZ = z
  .object({
    outcome: z.enum(["confirmed_failed", "keep_unknown"]),
    note: z.string().trim().min(1).max(1000),
  })
  .strict();
export const AssetGenerationInputZ = z
  .object({
    variantId: IdZ,
    expectedVersion: z.number().int().positive(),
    configId: IdZ,
    modelId: IdZ,
    count: z.number().int().min(1).max(4).default(1),
    aspectRatio: z.enum(ASSET_IMAGE_RATIOS).default("1:1"),
    framing: z.string().trim().min(1).max(50).optional(),
    additionalPrompt: z.string().trim().max(2000).optional(),
    referenceMediaId: IdZ.optional(),
  })
  .strict();
export function assetApprovedForScope(
  media: {
    contentHash: string;
    technicalStatus: string;
    reviews: {
      contentHash: string;
      status: string;
      scope: AssetScope;
      revokedAt?: unknown;
    }[];
  },
  scope: AssetScope
): boolean {
  return (
    media.technicalStatus === "valid" &&
    media.reviews.some(
      (r) =>
        !r.revokedAt &&
        r.status === "approved" &&
        r.contentHash === media.contentHash &&
        scopeCovers(r.scope, scope)
    )
  );
}
export function assertReferenceCoverage(
  planned: AssetReferenceEntry[],
  actual: AssetReferenceEntry[],
  capability: AssetCapability
) {
  if (
    actual.length > capability.maxReferences ||
    (actual.length && !capability.supportsReference)
  )
    throw new Error("模型参考能力不足，请修改生成计划");
  const required = planned.filter((r) => r.required);
  if (
    required.some((r) => !actual.some((s) => stableHash(s) === stableHash(r)))
  )
    throw new Error("必需资产参考未完整送入模型");
  if (actual.some((s, i) => s.order !== i)) throw new Error("参考顺序不连续");
}
export function assertAssetDependencyDAG(
  edges: { from: string; to: string }[]
) {
  const graph = new Map<string, string[]>();
  for (const { from, to } of edges)
    graph.set(from, [...(graph.get(from) ?? []), to]);
  const visiting = new Set<string>(),
    done = new Set<string>();
  function visit(id: string) {
    if (visiting.has(id)) throw new Error("资产生成依赖存在循环");
    if (done.has(id)) return;
    visiting.add(id);
    for (const to of graph.get(id) ?? []) visit(to);
    visiting.delete(id);
    done.add(id);
  }
  for (const id of graph.keys()) visit(id);
}
export function shotInputsReady(
  items: AssetBindingItem[],
  refs: AssetReferenceEntry[],
  cap: AssetCapability
) {
  const required = items.filter((i) => i.required);
  if (
    required.some(
      (i) =>
        !refs.some(
          (r) =>
            r.instanceId === i.instanceId &&
            r.mediaId === i.mediaId &&
            r.contentHash === i.contentHash
        )
    )
  )
    return false;
  if (new Set(items.map((i) => i.instanceId)).size !== items.length)
    return false;
  try {
    assertReferenceCoverage(refs, refs, cap);
    return true;
  } catch {
    return false;
  }
}
export { stableHash as assetHash };
export const AdoptAssetRevisionZ = z
  .object({
    revisionId: IdZ,
    expectedVersion: z.number().int().positive(),
    operationId: IdZ,
  })
  .strict();
export const CopyAssetZ = z
  .object({ name: z.string().trim().min(1).max(120), operationId: IdZ })
  .strict();
