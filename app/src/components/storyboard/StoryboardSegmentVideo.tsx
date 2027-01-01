"use client";

import { editPageHref } from "@/lib/edit-page";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, SlidersHorizontal, Video } from "lucide-react";
import { ModelSelector } from "@/components/ai-models";
import { Button } from "@/components/ui/button";
import { storyboardTime } from "@/lib/timed-storyboard";
import { storyboardVideoSlotDuty } from "@/lib/storyboard-prompt-preview";
import type {
  StoryboardSegmentVideoPlan,
  StoryboardSegmentVideoTask,
} from "@/lib/storyboard-segment-video";

type SegmentVideoStatus = {
  plan: StoryboardSegmentVideoPlan;
  task?: StoryboardSegmentVideoTask;
};

type PromptDraft = { text: string; fingerprint: string };
type PromptCandidate = { text: string; fingerprint: string };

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
  onNextSegment,
  onAdoptSegment,
  adoption,
  onMatchAssets,
  matchingAssets,
}: {
  projectId: string;
  sceneId: string;
  selectedSceneId?: string;
  configId?: string;
  revision?: string;
  busy?: boolean;
  onConfigChange: (id: string | undefined) => void;
  onChoose: (id: string) => void;
  onOpenShot: (sceneId: string) => void;
  onNextSegment?: () => void;
  onAdoptSegment?: (taskId: string, videoUrl: string) => void;
  adoption?: { taskId: string; pending: boolean; error?: string };
  onMatchAssets?: () => void;
  matchingAssets?: boolean;
}) {
  const queryClient = useQueryClient();
  const draftKey = `storyboard-segment-prompt/${projectId}/${sceneId}`;
  const promptTextarea = useRef<HTMLTextAreaElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState(() => readPromptDraft(draftKey));
  const [promptCandidate, setPromptCandidate] = useState<PromptCandidate>();
  const [optimizationInstruction, setOptimizationInstruction] = useState("");
  const [optimizationError, setOptimizationError] = useState("");
  const [optimizing, setOptimizing] = useState(false);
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
  const optimizeEndpoint = `${endpoint}/optimize`;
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
  const currentAdoption =
    adoption?.taskId === currentTask?.id ? adoption : undefined;
  const adoptingSegment = currentAdoption?.pending;
  const prompt = draft?.text ?? currentTask?.prompt ?? plan?.prompt ?? "";
  const staleDraft = !!draft && draft.fingerprint !== plan?.sourceFingerprint;
  const loading = Boolean(configId && !query.data && query.isFetching);
  const origin = plan?.shots[0]?.shot.startMs ?? 0;
  const hasResult = task?.status === "COMPLETED" && !!task.videoUrl;
  const modelBlocked = /模型|通道.*秒|单次.*秒/u.test(plan?.issue ?? "");
  const assetBlocked = /素材|参考图/u.test(plan?.issue ?? "");
  const blockedSceneId =
    plan?.shots.find(({ shot }) => plan.issue?.startsWith(`${shot.id} · `))
      ?.sceneId ?? sceneId;
  const actionLabel = active
    ? "正在生成本段视频…"
    : currentTask?.status === "FAILED" || submit.isError
      ? "重试生成本段视频"
      : hasResult
        ? "重新生成本段视频"
        : "生成本段视频";
  const insertReference = (name: string) => {
    if (!plan) return;
    const marker = `@${name}`;
    const element = promptTextarea.current;
    const start = element?.selectionStart ?? prompt.length;
    const end = element?.selectionEnd ?? prompt.length;
    const next = `${prompt.slice(0, start)}${marker}${prompt.slice(end)}`;
    saveDraft({ text: next, fingerprint: plan.sourceFingerprint });
    requestAnimationFrame(() => {
      element?.focus();
      const cursor = start + marker.length;
      element?.setSelectionRange(cursor, cursor);
    });
  };
  async function optimizePrompt() {
    if (!plan || !prompt.trim() || optimizing) return;
    setOptimizing(true);
    setOptimizationError("");
    setPromptCandidate(undefined);
    try {
      const response = await fetch(optimizeEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sceneId,
          videoConfigId: configId,
          sourceFingerprint: plan.sourceFingerprint,
          prompt: prompt.trim(),
          instruction: optimizationInstruction.trim() || undefined,
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || typeof body?.prompt !== "string")
        throw new Error(body?.error || "提示词优化失败，原提示词已保留。");
      setPromptCandidate({
        text: body.prompt,
        fingerprint: plan.sourceFingerprint,
      });
    } catch (error) {
      setOptimizationError(
        error instanceof Error
          ? error.message
          : "提示词优化失败，原提示词已保留。"
      );
    } finally {
      setOptimizing(false);
    }
  }

  return (
    <section
      aria-label="按段生成"
      className="border-border bg-card min-w-0 rounded-2xl border shadow-sm"
    >
      <div className="p-3.5 sm:p-5">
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
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,0.65fr)]">
          <div className="min-w-0 space-y-3">
            {plan && (
              <>
                <label className="block min-w-0 space-y-2">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-medium">本段视频提示词</span>
                    <span
                      aria-hidden="true"
                      className="text-muted-foreground text-xs tabular-nums"
                    >
                      {plan.shots.length} 镜 · {plan.duration} 秒 ·{" "}
                      {plan.aspect}
                    </span>
                  </span>
                  <textarea
                    ref={promptTextarea}
                    rows={7}
                    maxLength={24_000}
                    className="border-border bg-background focus-visible:ring-ring block w-full resize-y rounded-xl border px-3 py-2.5 text-sm leading-relaxed focus-visible:ring-2 focus-visible:outline-none"
                    value={prompt}
                    disabled={active}
                    onChange={(event) =>
                      saveDraft({
                        text: event.target.value,
                        fingerprint:
                          draft?.fingerprint ?? plan.sourceFingerprint,
                      })
                    }
                  />
                </label>
                <section
                  aria-label="提示词优化"
                  className="border-border bg-muted/20 space-y-2 rounded-md border p-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-medium">提示词优化候选</h3>
                    <span className="text-muted-foreground text-xs">
                      原提示词会保留，采用前可比较
                    </span>
                  </div>
                  <input
                    className="border-border bg-background min-h-9 w-full rounded-md border px-3 py-2 text-sm"
                    value={optimizationInstruction}
                    maxLength={2_000}
                    disabled={active || optimizing}
                    onChange={(event) =>
                      setOptimizationInstruction(event.target.value)
                    }
                    placeholder="可选，例如：加强雨夜光影，但保留全部动作和台词"
                    aria-label="提示词优化要求"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      active ||
                      busy ||
                      optimizing ||
                      query.isFetching ||
                      query.isError ||
                      !prompt.trim() ||
                      staleDraft
                    }
                    onClick={() => void optimizePrompt()}
                  >
                    {optimizing ? "正在生成优化候选…" : "生成优化候选"}
                  </Button>
                  {optimizationError && (
                    <p role="alert" className="text-destructive text-sm">
                      {optimizationError}
                    </p>
                  )}
                  {promptCandidate &&
                    promptCandidate.fingerprint === plan.sourceFingerprint && (
                      <div className="space-y-2">
                        <p className="text-muted-foreground text-xs">
                          以下候选来自当前分镜版本，请检查镜头数量、动作和台词后再采用。
                        </p>
                        <textarea
                          readOnly
                          rows={7}
                          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm leading-relaxed"
                          value={promptCandidate.text}
                          aria-label="优化提示词候选"
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={active}
                            onClick={() => {
                              saveDraft({
                                text: promptCandidate.text,
                                fingerprint: promptCandidate.fingerprint,
                              });
                              setPromptCandidate(undefined);
                            }}
                          >
                            采用这份候选
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setPromptCandidate(undefined)}
                          >
                            保留原提示词
                          </Button>
                        </div>
                      </div>
                    )}
                </section>
                <section aria-label="本段参考素材" className="space-y-2">
                  <h3 className="flex items-baseline gap-2 font-medium">
                    本段参考素材
                    <span className="text-muted-foreground text-sm font-normal tabular-nums">
                      {plan.references.length} 项
                    </span>
                  </h3>
                  {plan.references.length ? (
                    <ul className="flex gap-2 overflow-x-auto pb-1">
                      {plan.references.map((reference) => {
                        const { slot, name, purpose, previewUrl } = reference;
                        return (
                          <li
                            key={slot}
                            className="border-border bg-background w-24 shrink-0 overflow-hidden rounded-lg border text-xs break-words sm:w-28"
                          >
                            {previewUrl && (
                              <Image
                                src={previewUrl}
                                alt={name}
                                width={180}
                                height={100}
                                unoptimized
                                className="bg-muted h-14 w-full object-contain"
                              />
                            )}
                            <div className="px-2 py-1.5">
                              <span className="text-muted-foreground block text-xs">
                                {slot} · {purpose}
                              </span>
                              {name}
                              <p className="mt-1">
                                {storyboardVideoSlotDuty(reference)}
                              </p>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="mt-1 h-8 px-1 text-xs"
                                disabled={active || staleDraft}
                                onClick={() => insertReference(name)}
                              >
                                插入 @{name}
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="border-border text-muted-foreground text-sm">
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
                        disabled={matchingAssets}
                        onClick={
                          modelBlocked
                            ? () => setSettingsOpen(true)
                            : assetBlocked && onMatchAssets
                              ? onMatchAssets
                              : () => onOpenShot(blockedSceneId)
                        }
                      >
                        {modelBlocked
                          ? "更换视频模型"
                          : assetBlocked && onMatchAssets
                            ? matchingAssets
                              ? "正在匹配素材…"
                              : "匹配本集素材"
                            : "检查相关镜头"}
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
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    className="min-h-11 w-full sm:w-auto"
                    variant={
                      currentTask?.status === "COMPLETED"
                        ? "outline"
                        : "default"
                    }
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
                    onClick={() =>
                      submit.mutate({ plan, prompt: prompt.trim() })
                    }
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
                      刷新页面后可继续查看进度。
                    </p>
                  )}
                </div>
                {!active && submit.isError && (
                  <p role="alert" className="text-destructive text-sm">
                    {submit.error.message}。提示词已保留，请核对后重试。
                  </p>
                )}
                {!active &&
                  !submit.isError &&
                  currentTask?.status === "FAILED" && (
                    <p role="alert" className="text-destructive text-sm">
                      {currentTask.error || "本段视频生成失败"}
                      。可调整提示词后重试。
                    </p>
                  )}
                <details className="border-border rounded-lg border px-3 py-2.5">
                  <summary className="cursor-pointer text-sm font-medium">
                    查看逐镜分镜与台词
                  </summary>
                  {plan.shots.some(({ shot }) => shot.dialogue) && (
                    <p className="text-muted-foreground mt-2 text-xs">
                      原文台词用于后期配音。
                    </p>
                  )}
                  <ol className="mt-2 grid gap-2 sm:grid-cols-2">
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
                              {shot.speaker && `${shot.speaker} `}「
                              {shot.dialogue}」
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ol>
                </details>
              </>
            )}
            <details
              className="border-border rounded-lg border px-3 py-2.5"
              open={settingsOpen || !configId}
            >
              <summary
                className="cursor-pointer text-sm font-medium"
                onClick={(event) => {
                  event.preventDefault();
                  if (configId) setSettingsOpen((open) => !open);
                }}
              >
                <SlidersHorizontal
                  aria-hidden="true"
                  className="mr-1 inline size-4"
                />
                视频设置
                {plan?.model && (
                  <span className="text-muted-foreground ml-2 text-xs break-all">
                    {plan.model}
                  </span>
                )}
              </summary>
              <div className="mt-2">
                <ModelSelector
                  category="VIDEO"
                  value={configId}
                  onChange={onConfigChange}
                  autoSelect
                  disabled={active}
                />
              </div>
            </details>
          </div>
          <div className="border-border bg-muted/20 min-w-0 rounded-xl border p-3 lg:self-start">
            {hasResult && (
              <section aria-label="本段视频预览" className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p role="status" className="text-sm font-medium">
                    {currentTask ? "本段视频已生成" : "本段上一版视频"}
                    {task.duration ? ` · ${task.duration} 秒` : ""}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {onNextSegment && currentTask && (
                      <Button
                        size="sm"
                        onClick={onNextSegment}
                        disabled={adoptingSegment}
                      >
                        制作下一段
                      </Button>
                    )}
                    {onAdoptSegment && currentTask?.videoUrl && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={adoptingSegment}
                        onClick={() =>
                          onAdoptSegment(currentTask.id, currentTask.videoUrl!)
                        }
                      >
                        {adoptingSegment ? "正在加入视频编辑…" : "加入视频编辑"}
                      </Button>
                    )}
                    <Button asChild variant="ghost" size="sm">
                      <a href={task.videoUrl} download>
                        <Download aria-hidden="true" />
                        下载本段视频
                      </a>
                    </Button>
                  </div>
                </div>
                {currentAdoption?.error && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <p role="alert" className="text-destructive">
                      {currentAdoption.error}
                    </p>
                    <Link
                      className="text-primary underline"
                      href={editPageHref(projectId)}
                    >
                      打开剪辑
                    </Link>
                  </div>
                )}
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
            {!hasResult && (
              <div className="text-muted-foreground flex min-h-24 items-center justify-center gap-2 text-sm lg:min-h-56">
                {active ? (
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                ) : (
                  <Video aria-hidden="true" className="size-4" />
                )}
                <span>
                  {active ? "生成完成后可在这里播放" : "本段视频预览"}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
