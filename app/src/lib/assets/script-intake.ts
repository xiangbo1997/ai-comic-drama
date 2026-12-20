import { z } from "zod";
import type { AssetKind } from "./types";
import type { AssetDecision } from "./importance";

export const SCRIPT_INTAKE_URL = "/api/assets/script-intake";
export const SCRIPT_INTAKE_MAX_CHARS = 80_000;
export const SCRIPT_INTAKE_MAX_BYTES = 320_000;
export const SCRIPT_INTAKE_MAX_UNITS = 10;
const id = z.string().min(1).max(160);
export const ScriptIntakeSourceZ = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("upload"),
      filename: z
        .string()
        .trim()
        .max(240)
        .regex(/^[^/\\\x00-\x1F]+\.(txt|md)$/i),
      text: z
        .string()
        .trim()
        .min(1)
        .max(SCRIPT_INTAKE_MAX_CHARS)
        .refine((text) => !/[\x00-\x08\x0B\x0C\x0E-\x1F]/u.test(text)),
    })
    .strict(),
  z.object({ kind: z.literal("project"), projectId: id }).strict(),
  z
    .object({
      kind: z.literal("writing"),
      workspaceId: id,
      revisionIds: z
        .array(id)
        .min(1)
        .max(SCRIPT_INTAKE_MAX_UNITS)
        .refine((values) => new Set(values).size === values.length),
    })
    .strict(),
]);
export const ScriptIntakeInputZ = z
  .object({
    llmConfigId: id,
    workspaceProjectId: id.optional(),
    source: ScriptIntakeSourceZ,
  })
  .strict();
export const ScriptIntakeSaveZ = z
  .object({
    taskId: z.string().regex(/^asset-intake-[a-f0-9]{64}$/),
    items: z
      .array(
        z.discriminatedUnion("action", [
          z
            .object({
              candidateId: id,
              action: z.literal("create"),
              name: z.string().trim().min(1).max(120),
              description: z.string().trim().min(1).max(3000),
            })
            .strict(),
          z
            .object({
              candidateId: id,
              action: z.literal("reuse"),
              assetId: id,
            })
            .strict(),
        ])
      )
      .min(1)
      .max(120)
      .refine(
        (items) =>
          new Set(items.map((item) => item.candidateId)).size === items.length
      ),
  })
  .strict();
export const ScriptIntakeAssetSearchZ = z.object({
  projectId: id.optional(),
  kind: z.enum(["character", "location", "prop"]),
  query: z.string().trim().min(1).max(120),
});

export interface ScriptIntakeEvidence {
  section: string;
  revisionId: string;
  start: number;
  end: number;
}
export interface ScriptIntakeAsset {
  id: string;
  name: string;
  kind: AssetKind;
}
export interface ScriptIntakeCandidate {
  id: string;
  kind: AssetKind;
  name: string;
  quote: string;
  evidence: ScriptIntakeEvidence[];
  change?: "added" | "changed" | "unchanged";
  matches?: ScriptIntakeAsset[];
}
export interface ScriptIntakeSaved extends ScriptIntakeAsset {
  candidateId: string;
  action: "create" | "reuse";
}
export interface ScriptIntakeResult {
  candidates: ScriptIntakeCandidate[];
  warnings: string[];
  decisions?: AssetDecision[];
  comparedWith?: string;
  removed?: Array<{ kind: AssetKind; name: string }>;
}
export interface ScriptIntakeTask {
  id: string;
  label: string;
  workspaceProjectId?: string;
  status: "PENDING" | "PROCESSING" | "FAILED" | "COMPLETED";
  createdAt: string;
  error?: string;
  result?: ScriptIntakeResult;
  saved: ScriptIntakeSaved[];
}
export interface ScriptIntakeWritingUnit {
  key: string;
  title: string;
  revisions: Array<{ id: string; number: number; current: boolean }>;
}
