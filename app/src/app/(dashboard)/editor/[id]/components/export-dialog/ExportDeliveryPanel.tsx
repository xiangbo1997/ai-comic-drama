"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, RefreshCw } from "lucide-react";
import type { VideoExportManifest } from "@/lib/video-export-manifest";

type ManifestResponse = { manifest: VideoExportManifest };

const STATUS_LABELS: Record<VideoExportManifest["status"], string> = {
  ready_for_review: "可以下载",
  processing: "正在合成",
  failed: "导出失败",
  blocked: "还不能下载",
  stale: "剪辑改过了",
  unbound: "要重新导出",
};

function shortHash(value: string | null) {
  return value ? `${value.slice(0, 12)}…${value.slice(-8)}` : "还没有";
}

function technicalLabel(
  status:
    | NonNullable<VideoExportManifest["verification"]>["technicalStatus"]
    | undefined
) {
  if (status === "passed") return "没问题";
  if (status === "failed") return "有问题";
  return "待检查";
}

export function ExportDeliveryPanel({ projectId }: { projectId: string }) {
  const [manifest, setManifest] = useState<VideoExportManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [proof, setProof] = useState<{
    url: string;
    duration: number;
    notes: string[];
  } | null>(null);
  const [proofDuration, setProofDuration] = useState(60);
  const [proofBusy, setProofBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadManifest = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/export/manifest?videoEdit=1`,
        { cache: "no-store" }
      );
      const data = (await response.json().catch(() => null)) as
        | ManifestResponse
        | { error?: string }
        | null;
      if (!response.ok || !data || !("manifest" in data)) {
        throw new Error(
          data && "error" in data && data.error ? data.error : "没读到资料"
        );
      }
      setManifest(data.manifest);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "没读到资料");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [projectId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadManifest(), 0);
    return () => window.clearTimeout(timer);
  }, [loadManifest]);

  const downloadPackage = async () => {
    if (!manifest?.exportTaskId || manifest.status !== "ready_for_review")
      return;
    setDownloading(true);
    setError(null);
    try {
      const query = new URLSearchParams({
        taskId: manifest.exportTaskId,
        hash: manifest.deliveryHash,
      });
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/export/package?${query}`
      );
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(data?.error || "没下载成，刷新后再试");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `episode-v${manifest.timelineVersion ?? "current"}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "没下载成");
    } finally {
      setDownloading(false);
    }
  };

  const createProof = async () => {
    setProofBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/production-proof`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ durationSec: proofDuration }),
        }
      );
      const data = (await response.json().catch(() => null)) as {
        url?: string;
        duration?: number;
        includedClips?: number;
        unavailableClips?: number;
        omittedShots?: number;
        error?: string;
      } | null;
      if (!response.ok || !data?.url)
        throw new Error(data?.error || "制作证明生成失败");
      setProof({
        url: data.url,
        duration: data.duration ?? proofDuration,
        notes: [
          `已放入 ${data.includedClips ?? 0} 个片段`,
          ...(data.unavailableClips
            ? [`${data.unavailableClips} 个片段暂时无法读取`]
            : []),
          ...(data.omittedShots
            ? [`${data.omittedShots} 个镜头的文字记录放不下，可选更长时长`]
            : []),
        ],
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "制作证明生成失败");
    } finally {
      setProofBusy(false);
    }
  };

  return (
    <section className="border-border bg-secondary/30 mt-5 rounded-xl border p-4 text-left">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">交付资料</h3>
          <p className="text-muted-foreground mt-1 text-xs">
            成片、片段清单和检查结果打成一包，给平台或合作方看。剪辑改过要重新导出再下载。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadManifest()}
          disabled={loading || refreshing}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs disabled:opacity-50"
        >
          {refreshing ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <RefreshCw size={13} />
          )}
          刷新
        </button>
      </div>

      {loading ? (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 size={15} className="animate-spin" /> 正在读取…
        </p>
      ) : error && !manifest ? (
        <div className="space-y-2 text-sm">
          <p className="text-red-400">{error}</p>
          <button
            type="button"
            onClick={() => void loadManifest()}
            className="bg-secondary hover:bg-secondary/80 rounded-md px-3 py-1.5 text-xs"
          >
            重试读取
          </button>
        </div>
      ) : manifest ? (
        <>
          <div className="border-border mb-3 rounded-md border p-3 text-xs">
            <p className="font-medium">AI 制作证明视频</p>
            <p className="text-muted-foreground mt-1">
              用保存下来的素材、分镜和拍摄时写的话，做一条说明片，证明是你用 AI
              做的。缺的地方会写明，不会编。
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="text-muted-foreground inline-flex items-center gap-1">
                时长
                <select
                  value={proofDuration}
                  onChange={(event) =>
                    setProofDuration(Number(event.target.value))
                  }
                  disabled={proofBusy}
                  className="bg-secondary text-foreground rounded-md px-2 py-1 disabled:opacity-50"
                >
                  <option value={60}>1 分钟</option>
                  <option value={90}>1 分 30 秒</option>
                  <option value={120}>2 分钟</option>
                  <option value={180}>3 分钟</option>
                </select>
              </label>
              <button
                type="button"
                onClick={() => void createProof()}
                disabled={proofBusy}
                className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {proofBusy ? "正在生成制作证明…" : "生成制作证明视频"}
              </button>
              {proof && (
                <a
                  href={proof.url}
                  download
                  className="border-border rounded-md border px-3 py-1.5"
                >
                  下载证明视频（{proof.duration} 秒）
                </a>
              )}
            </div>
            {proof && (
              <p role="status" className="text-muted-foreground mt-2">
                {proof.notes.join("，")}。
              </p>
            )}
          </div>
          {manifest.blockers.length > 0 && (
            <ul className="space-y-1 text-sm text-amber-700 dark:text-amber-300">
              {[
                ...new Set(
                  manifest.blockers.map(({ message }) =>
                    /重新导出/u.test(message)
                      ? "导出以后又改过。重新导出成片，就能下载资料包。"
                      : message
                  )
                ),
              ]
                .slice(0, 3)
                .map((message) => (
                  <li key={message}>{message}</li>
                ))}
            </ul>
          )}
          <details className="mt-3 text-xs">
            <summary className="text-muted-foreground cursor-pointer py-1">
              资料里的检查结果和版本
            </summary>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-5">
              <div>
                <dt className="text-muted-foreground">资料</dt>
                <dd className="mt-1 font-medium">
                  {STATUS_LABELS[manifest.status]}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">第几版剪辑</dt>
                <dd className="mt-1 font-medium">
                  {manifest.timelineVersion ?? "还没有"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">第几版清单</dt>
                <dd className="mt-1 font-medium">
                  {manifest.manifestRevision ?? "还没有"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">文件检查</dt>
                <dd className="mt-1 font-medium">
                  {technicalLabel(manifest.verification?.technicalStatus)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">剪辑 / 成片时长</dt>
                <dd className="mt-1 font-medium">
                  {manifest.output.plannedDurationSec ?? "没记录"} /{" "}
                  {manifest.verification?.observed.durationSec ?? "待检查"} 秒
                </dd>
              </div>
            </dl>

            <div className="text-muted-foreground mt-3 space-y-1 text-xs">
              <p className="break-all">
                核对码：{shortHash(manifest.manifestHash)}
              </p>
              <p>
                片段检查：{manifest.quality.approvedCount}/
                {manifest.quality.reviewCount} 通过
                {manifest.quality.blockingCount > 0
                  ? `，${manifest.quality.blockingCount} 项有问题`
                  : ""}
              </p>
              {manifest.coverage && (
                <p>
                  镜头：{manifest.coverage.adopted}/{manifest.coverage.planned}
                  {manifest.coverage.complete ? "，完整" : "，有缺失"}
                </p>
              )}
            </div>
          </details>

          {error && <p className="mt-3 text-xs text-red-400">{error}</p>}

          <button
            type="button"
            onClick={() => void downloadPackage()}
            disabled={
              downloading ||
              manifest.status !== "ready_for_review" ||
              !manifest.exportTaskId
            }
            className="bg-primary text-primary-foreground hover:bg-primary/90 mt-4 inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
          >
            {downloading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Download size={14} />
            )}
            下载资料包
          </button>
        </>
      ) : null}
    </section>
  );
}
