import { timingLabel } from "@/lib/creation-duration";
import { VISUAL_STYLES } from "@/lib/screenplay/visual-styles";
import { ASPECT_LABELS } from "@/lib/timed-storyboard";
import { currentReview } from "@/lib/screenplay/contracts";
import type {
  WritingJobSnapshot,
  WritingSnapshot,
  WritingSettings,
} from "@/lib/screenplay/types";

export type WritingJobTarget = Pick<
  WritingJobSnapshot,
  | "action"
  | "artifactKind"
  | "unitKey"
  | "reviewCandidateRevisionId"
  | "directRepair"
  | "plannedRepair"
  | "repairSelection"
>;

export async function writingRequest<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  signal?: AbortSignal
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    cache: "no-store",
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  }).catch((cause: unknown) => {
    if (signal?.aborted) throw cause;
    throw new Error(
      body === undefined && method === "GET"
        ? "没连上网络，请检查后再试"
        : "没保存上，请检查网络后再试。你填的内容还在"
    );
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(data?.error || `请求未完成（${response.status}）`);
  return data as T;
}
export const writingUrl = (id: string) =>
  `/api/screenplays/${encodeURIComponent(id)}`;
export function specificationLabel(settings: WritingSettings): string {
  const spec = settings.specification;
  return spec.medium === "short_drama"
    ? `短剧 · ${spec.episodeCount} 集`
    : spec.medium === "film"
      ? `电影 · ${Math.round(spec.targetRuntimeSeconds / 60)} 分钟 · ${spec.sceneCount} 场`
      : `广告口播 · ${spec.targetSeconds} 秒 · ${spec.segmentCount} 段`;
}
/** 整部只定一次的：集数、每集时长、画风、画幅。 */
export function workLabel(settings: WritingSettings): string {
  const spec = settings.specification;
  return [
    specificationLabel(settings),
    spec.medium === "short_drama" && `每集${timingLabel(spec)}`,
    VISUAL_STYLES.find(({ value }) => value === settings.style)?.label ??
      settings.style,
    ASPECT_LABELS[settings.aspectRatio],
  ]
    .filter(Boolean)
    .join(" · ");
}
export function unitLabel(settings: WritingSettings): string {
  return settings.specification.medium === "short_drama"
    ? "集"
    : settings.specification.medium === "film"
      ? "场"
      : "段";
}
export function expectedUnits(settings: WritingSettings): number {
  const s = settings.specification;
  return s.medium === "short_drama"
    ? s.episodeCount
    : s.medium === "film"
      ? s.sceneCount
      : s.segmentCount;
}
export function snapshotProgress(snapshot: WritingSnapshot) {
  const count = (kind: string) =>
    snapshot.artifacts.filter((a) => a.kind === kind && !!a.text.trim()).length;
  return {
    total: expectedUnits(snapshot.settings),
    outlines: count("outline"),
    beats: count("beats"),
    scripts: count("script"),
    reviewed: snapshot.artifacts.filter(
      (a) => a.kind === "script" && currentReview(a)
    ).length,
    confirmed: snapshot.artifacts.filter(
      (a) => a.kind === "script" && a.confirmed && !a.stale
    ).length,
  };
}
export const WRITING_INPUT =
  "border-border bg-background w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60";
export const WRITING_BUTTON =
  "border-border hover:bg-secondary rounded-lg border px-3 py-2 text-sm transition disabled:cursor-not-allowed disabled:opacity-50";
export const WRITING_PRIMARY =
  "bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-medium transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";
