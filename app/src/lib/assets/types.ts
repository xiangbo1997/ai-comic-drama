import type { AssetImageRatio } from "./image-options";
import type { AssetVoice } from "./voice";

export type AssetKind = "character" | "location" | "prop";
export type AssetJson = Record<string, unknown>;
export type AssetScope = {
  view?: string;
  state?: string;
  style?: string;
  purpose: string;
};
export interface AssetReferenceEntry {
  assetId: string;
  instanceId?: string;
  revisionId: string;
  variantId: string;
  mediaId: string;
  contentHash: string;
  role: AssetKind;
  purpose: string;
  required: boolean;
  order: number;
  omittedReason?: string;
  inputRole?: "user_reference";
}
export interface AssetCapability {
  maxReferences: number;
  supportsReference: boolean;
  model: string;
  provider: string;
  version: string;
}
export interface AssetPlanRequest {
  configId: string;
  modelId: string;
  count: number;
  aspectRatio: AssetImageRatio;
  prompt: string;
  capability: AssetCapability;
  planned: AssetReferenceEntry[];
  compiled: AssetReferenceEntry[];
  compilerVersion: string;
  [key: string]: unknown;
}
export interface AssetMediaSnapshot {
  id: string;
  /** 作者起的名字。空着时用 assetImageName 自动起。 */
  name?: string;
  variantId: string;
  contentHash: string;
  width: number;
  height: number;
  byteSize: number;
  mimeType: string;
  technicalStatus: string;
  lateCandidate?: boolean;
  requestedSize?: string;
  source: string;
  contentUrl: string;
  createdAt: string;
  reviews: AssetReviewSnapshot[];
}
export interface AssetReviewSnapshot {
  id: string;
  mediaId: string;
  contentHash: string;
  scope: AssetScope;
  status: string;
  aiStatus: string;
  note: string;
  revokedAt: string | null;
  createdAt: string;
}
export interface AssetVariantSnapshot {
  role?: "base" | "derived";
  id: string;
  revisionId: string;
  name: string;
  axes: AssetJson;
  parentMediaIds: string[];
  selectedMediaId: string | null;
  selectionVersion: number;
  media: AssetMediaSnapshot[];
}
export interface AssetRevisionSnapshot {
  id: string;
  number: number;
  definition: AssetJson;
  source: AssetJson;
  contentHash: string;
  createdAt: string;
  variants: AssetVariantSnapshot[];
}
export interface AssetSnapshot {
  id: string;
  projectId?: string;
  voice?: AssetVoice;
  kind: AssetKind;
  name: string;
  version: number;
  currentRevisionId: string;
  createdAt: string;
  updatedAt: string;
  revision: AssetRevisionSnapshot;
  revisions: AssetRevisionSnapshot[];
  instances: AssetInstanceSnapshot[];
  plans: AssetPlanSnapshot[];
}
export interface AssetInstanceSnapshot {
  id: string;
  projectId: string;
  assetId: string;
  revisionId: string;
  name: string;
  version: number;
  states: AssetStateSnapshot[];
}
export interface AssetStateSnapshot {
  id: string;
  instanceId: string;
  scriptRevisionId: string;
  occurrenceId: string;
  storyBranchId: string;
  storyTime: string;
  data: AssetJson;
  contentHash: string;
  parentStateId: string | null;
}
export interface AssetBindingItem {
  instanceId: string;
  revisionId: string;
  variantId: string;
  mediaId: string;
  contentHash: string;
  startStateRevisionId: string;
  endStateRevisionId: string;
  required: boolean;
  scope: AssetScope;
  relation?: {
    type: "held_by" | "worn_by" | "attached_to" | "embedded_in";
    targetInstanceId: string;
    placement: string;
    disposition?: "retain" | "remove" | "add";
  };
}
export interface AssetBindingSnapshot {
  id: string;
  sceneId: string;
  projectId: string;
  version: number;
  scriptRevisionId: string;
  occurrenceId: string;
  storyBranchId: string;
  storyTime: string;
  items: AssetBindingItem[];
  contentHash: string;
  createdAt: string;
}
export interface AssetPlanSnapshot {
  id: string;
  assetId: string;
  variantId: string;
  status: string;
  version: number;
  planHash: string;
  request: AssetPlanRequest;
  maxCalls: number;
  usedCalls: number;
  runEpoch: number;
  error: string | null;
  jobs: AssetJobSnapshot[];
  createdAt: string;
  updatedAt: string;
}
export interface AssetJobSnapshot {
  id: string;
  ordinal: number;
  status: string;
  error: string | null;
  attempts: {
    id: string;
    status: string;
    errorCode: string | null;
    outputMediaId: string | null;
  }[];
}
