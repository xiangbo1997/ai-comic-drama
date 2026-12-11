import type {
  AssetKind,
  AssetMediaSnapshot,
  AssetVariantSnapshot,
  AssetPlanRequest,
  AssetScope,
} from "@/lib/assets/types";

export const ASSET_LABEL: Record<AssetKind, string> = {
  character: "人物",
  location: "场景",
  prop: "道具",
};
export const ASSET_INPUT =
  "border-border bg-background w-full min-w-0 rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50";
export const ASSET_PANEL = "border-border bg-card rounded-xl border p-4 sm:p-5";
export class AssetRequestError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
    this.name = "AssetRequestError";
  }
}
export async function assetRequest<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST"
): Promise<T> {
  const multipart = body instanceof FormData;
  const response = await fetch(path, {
    method,
    cache: "no-store",
    ...(body === undefined
      ? {}
      : {
          ...(multipart
            ? {}
            : { headers: { "Content-Type": "application/json" } }),
          body: multipart ? body : JSON.stringify(body),
        }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new AssetRequestError(
      typeof data?.error === "string"
        ? data.error
        : `请求未完成（${response.status}）`,
      response.status
    );
  return (
    data && typeof data === "object" && "data" in data ? data.data : data
  ) as T;
}
export const assetUrl = (id: string) => `/api/assets/${encodeURIComponent(id)}`;
export function selectedAssetMedia(
  variant?: AssetVariantSnapshot
): AssetMediaSnapshot | undefined {
  return variant?.media.find((m) => m.id === variant.selectedMediaId);
}
export function mediaIsReviewed(
  media?: AssetMediaSnapshot,
  matchesScope?: (scope: AssetScope) => boolean
) {
  return (
    media?.technicalStatus === "valid" &&
    media.reviews.some(
      (r) =>
        r.status === "approved" &&
        !r.revokedAt &&
        r.contentHash === media.contentHash &&
        (!matchesScope || matchesScope(r.scope))
    )
  );
}
export function assetStatus(status: string) {
  return (
    (
      {
        draft: "待确认",
        queued: "排队中",
        claimed: "准备中",
        submitting: "已提交供应商",
        response_saved: "结果已保存",
        completed: "生成完成，待审核",
        committed: "候选已归档",
        paused: "已暂停",
        unknown: "结果未知，先核对回执",
        failed: "失败",
        failed_safe: "未提交失败",
        cancelled: "已取消",
        late_candidate: "晚返回候选",
        needs_review: "待核对",
      } as Record<string, string>
    )[status.toLowerCase()] ?? status
  );
}
export function textField(value: unknown) {
  return typeof value === "string" ? value : "";
}

export function assetOutputSize(request: AssetPlanRequest): string {
  if (request.requestedSize === null)
    return "模型按方向生成，实际尺寸以返回图片为准";
  const compiled = request.compiledRequest;
  if (
    !compiled ||
    typeof compiled !== "object" ||
    !("size" in compiled) ||
    typeof compiled.size !== "string"
  )
    return "模型实际输出规格需在返回后核对";
  return `本次向模型提交规格 ${compiled.size.replace(/x/gi, " × ")}；实际尺寸以返回图片为准，成片按项目画幅处理`;
}

export interface AssetProject {
  id: string;
  title: string;
}
export async function fetchAssetProjects(): Promise<AssetProject[]> {
  const data = await assetRequest<AssetProject[] | { items: AssetProject[] }>(
    "/api/projects?limit=100"
  );
  return Array.isArray(data) ? data : data.items;
}
