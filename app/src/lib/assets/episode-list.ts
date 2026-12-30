import type { AssetDecision } from "./importance";
export const treatments = {
  image: "出设定图",
  reuse: "沿用已有图",
  track: "只跟踪状态",
  overlay: "后期叠字",
  voice: "固定声音",
  describe: "随镜头描述",
  check: "待核对",
} as const;
export type Treatment = keyof typeof treatments;
export type EvidenceRef = { shot: string; quote: string };
export type EpisodeItem = AssetDecision & {
  method: Treatment;
  appearances: EvidenceRef[];
  manual?: boolean;
  aliases?: string[];
  mediaId?: string;
  approved?: boolean;
  referenced?: string[];
};
export type Basis = {
  workspaceId: string;
  episode: number;
  revisionId: string;
  revisionNumber: number;
  boardId?: string;
  version?: number;
  basis: "分镜" | "正文";
  digest: string;
};
export type EpisodeList = {
  source: Basis;
  status: "pending" | "processing" | "ready" | "failed";
  items: EpisodeItem[];
  changes: string[];
  confirmed?: boolean;
  version: string;
  error?: string;
  notes?: string[];
  labels?: Record<string, string>;
  rejected?: number;
};
export const imageMethod = (method: Treatment) =>
  method === "image" || method === "reuse";
export const assetIdentity = (kind: string, name: string) =>
  kind + ":" + name.normalize("NFKC").trim().toLowerCase();
export const pendingSource =
  "分镜版本待核对，请刷新并核对正文和分镜的交接版本。";
