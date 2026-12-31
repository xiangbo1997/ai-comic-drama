import { useMemo } from "react";
import { storyboardTime, type TimedDocument } from "@/lib/timed-storyboard";
import {
  interactiveTiming,
  MAX_INTERACTIVE_PATHS,
  type InteractivePath,
} from "@/lib/timed-storyboard-paths";

export function InteractivePathPanel({
  document,
  onSelect,
}: {
  document: TimedDocument;
  onSelect: (nodeId: string) => void;
}) {
  const timing = useMemo(() => {
    try {
      return interactiveTiming(
        document.source,
        new Map(
          document.boards.map(({ episodeId, durationMs }) => [
            episodeId,
            durationMs,
          ])
        )
      );
    } catch {
      return null;
    }
  }, [document.source, document.boards]);
  if (!document.source.trim()) return null;
  if (!timing)
    return (
      <p className="text-muted-foreground text-sm">
        互动剧本结构无法解析，暂时不能计算路径时长。
      </p>
    );
  const waiting = [...new Set(timing.paths.flatMap(({ pending }) => pending))];
  const describe = (label: string, path?: InteractivePath) => (
    <p className="break-words">
      {label}：
      {path
        ? `${storyboardTime(path.durationMs!)}（${path.nodes.join(" → ")}）`
        : "待定"}
    </p>
  );
  const nodes = (label: string, ids: string[]) =>
    !!ids.length && (
      <p className="break-words">
        {label}：
        {ids.map((id) => (
          <button
            key={id}
            type="button"
            className="text-primary mr-2 underline underline-offset-2"
            onClick={() => onSelect(id)}
          >
            {id}
          </button>
        ))}
      </p>
    );
  return (
    <details className="border-border bg-card rounded-xl border p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        观看时长 ·{" "}
        {timing.shortest
          ? `${storyboardTime(timing.shortest.durationMs!)} 至 ${storyboardTime(timing.longest!.durationMs!)}${waiting.length ? "，部分待定" : ""}`
          : "待定"}
      </summary>
      <div className="mt-3 space-y-3">
        {describe("最短路径", timing.shortest)}
        {describe("最长路径", timing.longest)}
        {!!timing.endings.length && (
          <ul className="border-border max-h-60 divide-y overflow-y-auto rounded-lg border">
            {timing.endings.map((ending) => (
              <li key={ending.nodeId} className="px-3 py-2 break-words">
                结局 {ending.nodeId} · {ending.paths} 条路径 ·{" "}
                {ending.minMs === null
                  ? "待定"
                  : ending.minMs === ending.maxMs
                    ? storyboardTime(ending.minMs)
                    : `${storyboardTime(ending.minMs)} 至 ${storyboardTime(ending.maxMs!)}`}
                {ending.minMs !== null && ending.pending && "，部分路径待定"}
              </li>
            ))}
          </ul>
        )}
        {nodes("还没有分镜的节点", waiting)}
        {!!timing.loops.length && (
          <p className="break-words">
            循环，未计入最短和最长：{timing.loops.join("、")}
          </p>
        )}
        {!!timing.missingTargets.length && (
          <p className="break-words">
            指向不存在的节点：{timing.missingTargets.join("、")}
          </p>
        )}
        {nodes("从入口走不到的节点", timing.unreachable)}
        {timing.truncated && (
          <p>路径过多，只统计了前 {MAX_INTERACTIVE_PATHS} 条。</p>
        )}
      </div>
    </details>
  );
}
