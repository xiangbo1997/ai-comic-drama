"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { JimengCanvasCheck } from "@/lib/jimeng-canvas-plan";

async function readCheck(projectId: string): Promise<JimengCanvasCheck> {
  const response = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/jimeng-canvas`,
    { cache: "no-store" }
  );
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "核对失败，请重试。");
  return data;
}

/** 导入即梦画布前的核对。只有即梦登录所属的账号能看到。 */
export function JimengCanvasPanel({
  projectId,
  version,
  dirty,
  onLocate,
}: {
  projectId: string;
  version: number;
  dirty: boolean;
  onLocate: (cardId: string) => void;
}) {
  const query = useQuery({
    queryKey: ["jimeng-canvas", projectId, version],
    retry: false,
    queryFn: () => readCheck(projectId),
  });
  const check = query.data;
  // 读取失败时不知道是否有权限，不显示入口。已经显示过的保留并说明原因。
  if (!check?.available) return null;
  const blocked = check.clips.filter((clip) =>
    clip.issues.some((issue) => issue.level === "block")
  );
  const listed = check.clips.filter((clip) => clip.issues.length);
  return (
    <section
      aria-label="即梦画布导入核对"
      className="border-border bg-card space-y-3 rounded-xl border p-4 text-sm"
    >
      <h2 className="font-semibold">即梦画布导入核对</h2>
      <p role="status" className={blocked.length ? "text-destructive" : ""}>
        {!check.clips.length
          ? "还没有视频卡片。"
          : blocked.length
            ? `${check.clips.length} 段里有 ${blocked.length} 段需要先处理。`
            : `${check.clips.length} 段的素材和时长都已核对。`}
      </p>
      {dirty && (
        <p className="text-muted-foreground text-xs">
          这里核对的是已保存的版本，保存后会重新核对。
        </p>
      )}
      {query.isError && (
        <p className="text-destructive text-xs">{query.error.message}</p>
      )}
      {listed.length > 0 && (
        <ul className="max-h-80 space-y-3 overflow-y-auto">
          {listed.map((clip) => (
            <li key={clip.cardId}>
              <button
                type="button"
                className="min-h-9 text-left font-medium underline-offset-4 hover:underline"
                onClick={() => onLocate(clip.cardId)}
              >
                {clip.key} · {clip.title || "未命名"} · {clip.duration} 秒
              </button>
              <ul className="space-y-1 text-xs">
                {clip.issues.map((issue) => (
                  <li
                    key={issue.message}
                    className={
                      issue.level === "block"
                        ? "text-destructive"
                        : "text-muted-foreground"
                    }
                  >
                    {issue.level === "block" ? "需处理：" : "提示："}
                    {issue.message}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <Button
        variant="outline"
        className="min-h-10 w-full"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        {query.isFetching ? "正在核对…" : "重新核对"}
      </Button>
    </section>
  );
}
