"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Film, Loader2, Video } from "lucide-react";
import { ModelSelector } from "@/components/ai-models";
import { Button } from "@/components/ui/button";
import { storyboardTime } from "@/lib/timed-storyboard";
import type {
  StoryboardSegmentVideoPlan,
  StoryboardSegmentVideoTask,
} from "@/lib/storyboard-segment-video";

type SegmentVideoStatus = {
  plan: StoryboardSegmentVideoPlan;
  task?: StoryboardSegmentVideoTask;
};

type PromptDraft = { text: string; fingerprint: string };

function readPromptDraft(key: string): PromptDraft | undefined {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      typeof draft?.text === "string" &&
      typeof draft.fingerprint === "string"
    )
      return draft;
  } catch {
    // 浏览器可能禁用会话存储，仍可在当前页面编辑。
  }
}

export function StoryboardSegmentVideo({
  projectId,
  sceneId,
  selectedSceneId,
  configId,
  revision,
  busy,
  onConfigChange,
  onChoose,
  onOpenShot,
}: {
  projectId: string;
  sceneId: string;
  selectedSceneId?: string;
  configId?: string;
  revision?: string;
  busy?: boolean;
  onConfigChange: (id: string | undefined) => void;
  onChoose: (id: string) => void;
  onOpenShot: () => void;
}) {
  const queryClient = useQueryClient();
  const draftKey = `storyboard-segment-prompt/${projectId}/${sceneId}`;
  const [draft, setDraft] = useState(() => readPromptDraft(draftKey));
  function saveDraft(next?: PromptDraft) {
    setDraft(next);
    try {
      if (next) sessionStorage.setItem(draftKey, JSON.stringify(next));
      else sessionStorage.removeItem(draftKey);
    } catch {
      // 会话存储不可用时仍保留当前页面输入。
    }
  }
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/storyboard-segment-video`;
  const queryKey = [
    "storyboard-segment-video",
    projectId,
    sceneId,
    configId,
  ] as const;
  const query = useQuery({
    queryKey,
    enabled: Boolean(configId),
    retry: false,
    queryFn: async ({ signal }): Promise<SegmentVideoStatus> => {
      const params = new URLSearchParams({ sceneId });
      if (configId) params.set("videoConfigId", configId);
      const response = await fetch(`${endpoint}?${params}`, {
        cache: "no-store",
        signal,
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.plan)
        throw new Error(body?.error || "读取本段制作输入失败");
      return body;
    },
    refetchInterval: ({ state }) =>
      state.data?.task?.status === "PROCESSING" ? 2000 : false,
  });
  useEffect(() => {
    if (configId && revision)
      void queryClient.invalidateQueries({
        queryKey: ["storyboard-segment-video", projectId, sceneId, configId],
      });
  }, [configId, projectId, queryClient, revision, sceneId]);
  const submit = useMutation({
    mutationFn: async ({
      plan,
      prompt,
    }: {
      plan: StoryboardSegmentVideoPlan;
      prompt: string;
    }): Promise<StoryboardSegmentVideoTask> => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sceneId,
          videoConfigId: configId,
          sourceFingerprint: plan.sourceFingerprint,
          prompt,
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.task)
        throw new Error(body?.error || "提交本段视频失败");
      return body.task;
    },
    onSuccess: async (task, { plan }) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      saveDraft();
      queryClient.setQueryData<SegmentVideoStatus>(queryKey, { plan, task });
    },
    onError: async () => {
      // 提交响应可能在入队后中断，重读任务状态后才允许重试。
      await query.refetch();
    },
  });
  const { plan, task } = query.data ?? {};
  const active = submit.isPending || task?.status === "PROCESSING";
  const currentTask =
    task?.sourceFingerprint === plan?.sourceFingerprint ? task : undefined;
  const prompt = draft?.text ?? currentTask?.prompt ?? plan?.prompt ?? "";
  const staleDraft = !!draft && draft.fingerprint !== plan?.sourceFingerprint;
  const loading = Boolean(configId && !query.data && query.isFetching);
  const origin = plan?.shots[0]?.shot.startMs ?? 0;
  const hasResult = task?.status === "COMPLETED" && !!task.videoUrl;
  const actionLabel = active
    ? "正在生成本段视频…"
    : currentTask?.status === "FAILED" || submit.isError
      ? "重试生成本段视频"
      : hasResult
        ? "重新生成本段视频"
        : "生成本段视频";

  return (
    <section
      aria-label="按段生成"
      className="border-border bg-card min-w-0 rounded-2xl border shadow-sm"
    >
      <header className="border-border flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-xl font-semibold break-words">
            <Film
              aria-hidden="true"
              className="bg-primary/15 size-9 shrink-0 rounded-lg p-2"
            />
            {plan?.segmentId ? `制作段 ${plan.segmentId}` : "连续分镜"}
          </h2>
          {plan && (
            <p className="text-muted-foreground mt-1 text-sm">
              {plan.shots.length} 镜 · {plan.duration} 秒 · {plan.aspect}
              {plan.model && ` · ${plan.model}`}
            </p>
          )}
        </div>
        <div className="max-w-full">
          <ModelSelector
            category="VIDEO"
            value={configId}
            onChange={onConfigChange}
            autoSelect
            disabled={active}
          />
        </div>
      </header>
      <div className="space-y-5 p-4 sm:p-6">
        {!configId && (
          <p className="text-muted-foreground text-sm">请选择视频模型。</p>
        )}
        {loading && (
          <p role="status" className="text-sm">
            正在读取本段分镜与参考素材…
          </p>
        )}
        {query.isError && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-destructive text-sm">
              {query.error.message}，请重新读取任务和制作输入。
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {query.isFetching ? "正在读取本段状态…" : "重新读取本段状态"}
            </Button>
          </div>
        )}
        {plan && (
          <>
            <section aria-label="段内分镜" className="space-y-2">
              <h3 className="font-medium">段内分镜</h3>
              <ol className="grid gap-2 sm:grid-cols-2">
                {plan.shots.map(({ sceneId: shotId, shot }) => (
                  <li key={shotId} className="min-w-0">
                    <button
                      type="button"
                      aria-label={shot.id}
                      aria-current={
                        shotId === selectedSceneId ? "true" : undefined
                      }
                      className="border-border bg-background hover:border-primary focus-visible:ring-ring aria-[current=true]:border-primary aria-[current=true]:bg-primary/10 block h-full w-full rounded-xl border px-3 py-2 text-left focus-visible:ring-2 focus-visible:outline-none"
                      onClick={() => onChoose(shotId)}
                    >
                      <span className="flex flex-wrap items-baseline justify-between gap-1">
                        <span className="text-sm font-medium break-words">
                          {shot.id}
                        </span>
                        <span className="text-muted-foreground text-xs tabular-nums">
                          {storyboardTime(shot.startMs - origin)}–
                          {storyboardTime(shot.endMs - origin)}
                        </span>
                      </span>
                      <span className="mt-1 block text-sm break-words">
                        {shot.visual}
                      </span>
                      {shot.dialogue && (
                        <span className="text-muted-foreground mt-1 block text-xs break-words">
                          {shot.speaker && `${shot.speaker} `}「{shot.dialogue}
                          」
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ol>
            </section>
            <label className="block min-w-0 space-y-2">
              <span className="block font-medium">本段视频提示词</span>
              <textarea
                rows={10}
                maxLength={24_000}
                className="border-border bg-background focus-visible:ring-ring block w-full resize-y rounded-xl border px-3 py-3 text-sm leading-relaxed focus-visible:ring-2 focus-visible:outline-none"
                value={prompt}
                disabled={active}
                onChange={(event) =>
                  saveDraft({
                    text: event.target.value,
                    fingerprint: draft?.fingerprint ?? plan.sourceFingerprint,
                  })
                }
              />
            </label>
            <section aria-label="本段参考素材" className="space-y-2">
              <h3 className="flex items-baseline gap-2 font-medium">
                本段参考素材
                <span className="text-muted-foreground text-sm font-normal tabular-nums">
                  {plan.references.length} 项
                </span>
              </h3>
              {plan.references.length ? (
                <ul className="flex flex-wrap gap-2">
                  {plan.references.map(({ slot, name, purpose }) => (
                    <li
                      key={slot}
                      className="border-border bg-background max-w-full rounded-lg border px-3 py-2 text-sm break-words"
                    >
                      <span className="text-muted-foreground mr-2 text-xs">
                        {slot} · {purpose}
                      </span>
                      {name}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-border bg-background text-muted-foreground rounded-xl border border-dashed px-4 py-5 text-center text-sm">
                  本段没有已确认的参考素材。
                </p>
              )}
            </section>
            {(plan.issue || plan.warnings.length > 0 || staleDraft) && (
              <div className="border-border bg-muted/30 space-y-2 rounded-md border p-3 text-sm">
                {plan.issue && <p role="status">{plan.issue}</p>}
                {plan.warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
                {plan.issue && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onOpenShot}
                  >
                    打开首镜设置
                  </Button>
                )}
                {staleDraft && (
                  <div className="space-y-2">
                    <p role="status">
                      本段制作输入已更新。请核对当前参考素材后继续。
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={active}
                        onClick={() =>
                          saveDraft({
                            text: prompt,
                            fingerprint: plan.sourceFingerprint,
                          })
                        }
                      >
                        保留提示词并采用当前输入
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={active}
                        onClick={() => saveDraft()}
                      >
                        使用当前输入的提示词
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="border-border flex flex-wrap items-center gap-3 border-t pt-4">
              <Button
                type="button"
                className="min-h-11 w-full sm:w-auto"
                disabled={
                  active ||
                  busy ||
                  query.isFetching ||
                  query.isError ||
                  !configId ||
                  Boolean(plan.issue) ||
                  staleDraft ||
                  !prompt.trim()
                }
                onClick={() => submit.mutate({ plan, prompt: prompt.trim() })}
              >
                {active ? (
                  <Loader2 aria-hidden="true" className="animate-spin" />
                ) : (
                  <Video aria-hidden="true" />
                )}
                {actionLabel}
              </Button>
              {active && (
                <p role="status" className="text-muted-foreground text-sm">
                  正在处理本段分镜。刷新页面后可继续查看进度。
                </p>
              )}
            </div>
            {!active && submit.isError && (
              <p role="alert" className="text-destructive text-sm">
                {submit.error.message}。提示词已保留，请核对后重试。
              </p>
            )}
            {!active && !submit.isError && currentTask?.status === "FAILED" && (
              <p role="alert" className="text-destructive text-sm">
                {currentTask.error || "本段视频生成失败"}。可调整提示词后重试。
              </p>
            )}
            {hasResult && (
              <section
                aria-label="本段视频预览"
                className="border-border bg-background min-w-0 space-y-3 rounded-xl border p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p role="status" className="text-sm font-medium">
                    {currentTask ? "本段视频已生成" : "本段上一版视频"}
                    {task.duration ? ` · ${task.duration} 秒` : ""}
                  </p>
                  <Button asChild variant="outline" size="sm">
                    <a href={task.videoUrl} download>
                      <Download aria-hidden="true" />
                      下载本段视频
                    </a>
                  </Button>
                </div>
                <video
                  src={task.videoUrl}
                  controls
                  playsInline
                  preload="metadata"
                  aria-label="本段视频"
                  className="mx-auto max-h-[52vh] w-full rounded-md bg-black"
                />
              </section>
            )}
          </>
        )}
      </div>
    </section>
  );
}
