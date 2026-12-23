"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { VideoCompositionPreflight } from "@/lib/video-composition-preflight";

const statusLabels: Record<string, string> = {
  ready: "可继续",
  ready_for_preview: "可预览",
  blocked: "需要处理",
  preflight_blocked: "需要处理",
  unknown: "待核对",
  stale: "已过期",
  processing: "处理中",
};

function statusLabel(status: string) {
  return statusLabels[status.toLowerCase()] ?? status;
}

function credits(value: number | null | undefined) {
  return value == null ? "积分待核对" : `${value} 积分`;
}

async function readPreflight(
  projectId: string
): Promise<VideoCompositionPreflight> {
  const response = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/video-board/preflight`,
    { cache: "no-store" }
  );
  const body = (await response.json().catch(() => null)) as {
    preflight?: VideoCompositionPreflight;
    error?: string;
  } | null;
  if (!response.ok || !body?.preflight?.summary || !body.preflight.sources) {
    throw new Error(body?.error || "生成预检暂时无法读取");
  }
  return body.preflight;
}

export function ProjectPreflightPanel({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ["project-overview-preflight", projectId],
    queryFn: () => readPreflight(projectId),
    retry: false,
  });
  const preflight = query.data;

  return (
    <section
      aria-label="项目生成预检"
      className="border-border bg-card space-y-4 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">项目生成预检</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            只读核对版本、模型、素材、任务和预计积分，不会提交生成任务。
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            aria-busy={query.isFetching}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw
              size={16}
              className={query.isFetching ? "animate-spin" : ""}
            />
            {query.isFetching ? "正在重新读取…" : "重新读取预检"}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            <X size={16} />
            收起预检
          </Button>
        </div>
      </div>

      {query.isPending ? (
        <p role="status">正在核对镜头、素材和任务状态…</p>
      ) : query.isError ? (
        <div role="alert" className="border-destructive/30 rounded border p-3">
          <p>{query.error.message}</p>
          <p className="text-muted-foreground mt-1 text-sm">
            请重新读取预检，仍可继续编辑画板。
          </p>
        </div>
      ) : preflight ? (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <strong>
              清单 v{preflight.manifestRevision} ·{" "}
              {statusLabel(preflight.status)}
            </strong>
            <span className="text-muted-foreground text-xs">
              分镜 v{preflight.sources.storyboardVersion ?? "-"} · 画板 v
              {preflight.sources.boardVersion} · 剪辑 v
              {preflight.sources.timelineVersion}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <Metric label="镜头" value={preflight.summary.shots} />
            <Metric label="可生成" value={preflight.summary.ready} />
            <Metric label="已完成" value={preflight.summary.completed} />
            <Metric label="待核对" value={preflight.summary.unknown} />
            <Metric
              label="预计积分"
              value={credits(preflight.summary.estimatedCredits)}
            />
          </dl>
          {preflight.blockers.length > 0 ? (
            <div className="border-destructive/30 bg-destructive/5 rounded border p-3">
              <p className="font-medium">
                有 {preflight.blockers.length} 项需要处理
              </p>
              <ul className="mt-2 space-y-2 text-sm">
                {preflight.blockers.slice(0, 12).map((blocker, index) => (
                  <li key={`${blocker.code}-${blocker.shotId ?? index}`}>
                    <p>{blocker.message}</p>
                    {blocker.action && (
                      <p className="text-muted-foreground mt-1">
                        下一步：{blocker.action}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p role="status" className="text-primary">
              已保存的画板通过基础输入预检。
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-muted-foreground break-all">
              清单指纹 {preflight.manifestHash}
            </span>
            <Link
              href={`/editor/${encodeURIComponent(projectId)}?workspace=shots`}
              className="text-primary underline-offset-4 hover:underline"
            >
              打开镜头工作台
            </Link>
          </div>
        </>
      ) : null}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="bg-secondary/50 rounded px-2 py-2">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}
