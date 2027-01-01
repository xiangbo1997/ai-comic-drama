"use client";

import { useQuery } from "@tanstack/react-query";
import { ExportVerificationSummary } from "@/components/export-verification-summary";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import type { FilmExport } from "@/lib/edit-page";
import type { ExportVerification } from "@/lib/export-verification";
import type { PublishPreflightResult } from "@/lib/publish-preflight";
import { editRequest, projectApi } from "./edit-api";

/** 存在别处的文件要从服务端转一手，浏览器才会直接下载。 */
export const downloadHref = (url: string) =>
  url.startsWith("/") ? url : `/api/download?url=${encodeURIComponent(url)}`;
export const exportedAt = (at: string) =>
  new Date(at).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** 合成好的成片：看一遍，再下载。 */
export function FinishedFilm({
  projectId,
  film,
}: {
  projectId: string;
  film: FilmExport;
}) {
  const report = useQuery({
    queryKey: ["film-report", film.id],
    queryFn: () =>
      editRequest<{
        verification?: ExportVerification | null;
        publishPreflight?: PublishPreflightResult | null;
      }>(
        `${projectApi(projectId)}/export?taskId=${encodeURIComponent(film.id)}`
      ),
    staleTime: Infinity,
    retry: false,
  });
  const notes =
    report.data?.publishPreflight?.status !== "ok"
      ? (report.data?.publishPreflight?.lines ?? [])
      : [];
  return (
    <section
      aria-label="成片"
      className="border-border bg-card space-y-3 rounded-xl border p-4"
    >
      <h2 className="font-semibold">
        成片
        <span className="text-muted-foreground ml-2 text-xs font-normal">
          {exportedAt(film.createdAt)} 合成
          {film.quality && `，${film.quality}`}
          {!film.current && "，之后又改过，要重新导出才是新的"}
        </span>
      </h2>
      {film.videoUrl && (
        <>
          <video
            src={film.videoUrl}
            aria-label="成片"
            controls
            playsInline
            preload="metadata"
            className="max-h-[60dvh] w-full rounded-lg bg-black object-contain"
          />
          <a
            className={`${button} inline-flex min-h-11 items-center`}
            href={downloadHref(film.videoUrl)}
            download
          >
            下载这个成片
          </a>
        </>
      )}
      {!!notes.length && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm">
          <p>发布前再看一眼，平台可能会管这几处：</p>
          <ul className="list-disc space-y-1 pl-5">
            {notes.slice(0, 4).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      {report.data?.verification && (
        <details className="text-sm">
          <summary className="cursor-pointer py-1">
            {report.data.verification.technicalStatus === "passed"
              ? "文件检查过了，没问题"
              : report.data.verification.technicalStatus === "failed"
                ? "文件检查发现问题"
                : "文件没检查完"}
            <span className="text-muted-foreground ml-2 text-xs">
              时长、声音大小这些
            </span>
          </summary>
          <ExportVerificationSummary verification={report.data.verification} />
        </details>
      )}
    </section>
  );
}
