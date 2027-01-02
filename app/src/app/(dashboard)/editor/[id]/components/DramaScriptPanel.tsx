"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { z } from "zod";
import {
  Sparkles,
  Loader2,
  FileText,
  ListVideo,
  BookMarked,
  RefreshCw,
  Wand2,
} from "lucide-react";
import type {
  ProjectDetail,
  GenerationParams,
  DramaScriptArtifact,
  StoryboardTableArtifact,
} from "@/types";
import { dramaScriptToScenes, scriptToInputText } from "@/lib/drama-to-scenes";
import { draftWorldview } from "@/lib/assist-client";
import { useToast } from "@/components/ui/toast";
import {
  useDramaScript,
  DramaScriptGenerationError,
  type ShortDramaScriptRecord,
} from "../hooks/use-drama-script";
import { StoryboardTablePanel } from "./StoryboardTablePanel";
import { DramaResearchPanel, DramaResearchReport } from "./DramaResearchPanel";
import type { DramaMarketResearch } from "@/lib/drama-market-research";

// 这里只校验历史JSON的展示形状；独立审核与指纹验证仍由服务端负责，客户端不引入crypto。
const planLine = z.string();
const planIndices = z.array(z.number().int().positive());
const DisplayHookPlanZ = z.object({
  opening: z.object({
    sceneIndices: planIndices,
    visibleConflict: planLine,
    audienceQuestion: planLine,
    promisedPayoff: planLine,
  }),
  escalation: z.array(
    z.object({
      sceneIndex: z.number(),
      cause: planLine,
      action: planLine,
      consequence: planLine,
    })
  ),
  payoff: z.object({
    sceneIndices: planIndices,
    observableResult: planLine,
    fulfillsPromise: planLine,
  }),
  ending: z.object({
    sceneIndex: z.number(),
    nextQuestion: planLine,
    causedByResult: planLine,
  }),
});
const DisplayHookReviewZ = z.object({
  version: z.literal(1),
  scope: z.literal("script_text"),
  status: z.enum(["PASS", "NEEDS_REVISION", "UNKNOWN"]),
  pass: z.boolean(),
  reviewedAt: z.string(),
  model: z.string().nullable(),
  summary: z.string(),
  issues: z.array(z.string()),
  dimensions: z.array(
    z.object({
      dimension: z.enum([
        "opening_conflict",
        "causal_escalation",
        "promise_payoff",
        "ending_bridge",
        "shootability",
      ]),
      score: z.number().min(0).max(100),
      verdict: z.enum(["PASS", "NEEDS_REVISION", "UNKNOWN"]),
      reason: z.string(),
      suggestions: z.array(z.string()),
      evidence: z.array(
        z.object({
          sceneIndex: z.number(),
          field: z.enum(["description", "actionBeat", "dialogue", "narration"]),
          quote: z.string(),
        })
      ),
    })
  ),
});

/** 世界观框内容达到此长度即视为「已较完整」，AI 起草前需二次确认（会覆盖） */
const WORLDVIEW_DRAFT_THRESHOLD = 50;

interface DramaScriptPanelProps {
  projectId: string;
  project: ProjectDetail;
  mode?: "writing" | "storyboard";
  saveWriting?: (
    draft: NonNullable<GenerationParams["dramaWriting"]>
  ) => Promise<unknown>;
  /** 把生成的脚本「应用为分镜原文」回填到输入框，串到现有 parse 流程 */
  onApplyAsInput?: (text: string) => void;
  /** 结构化直转分镜列表（零 LLM；九宫格镜头语言自动合入） */
  onApplyToScenes?: (
    scenes: Record<string, unknown>[],
    sourceText: string
  ) => void;
  isApplyingToScenes?: boolean;
}

export function DramaScriptPanel({
  projectId,
  project,
  mode,
  saveWriting,
  onApplyAsInput,
  onApplyToScenes,
  isApplyingToScenes,
}: DramaScriptPanelProps) {
  const {
    scripts,
    generateMutation,
    updateMutation,
    isLoading,
    listError,
    retryList,
    task,
    taskProcessing,
  } = useDramaScript(projectId, { recoverTask: mode !== "writing" });
  const generating = generateMutation.isPending || taskProcessing;
  const pendingInput = generateMutation.variables;
  const reviewInput =
    pendingInput && "reviewDraftTaskId" in pendingInput
      ? pendingInput
      : undefined;
  const reviewing =
    (generateMutation.isPending && !!reviewInput) ||
    (taskProcessing && !!task?.rejectedDraft);
  const scriptBusy =
    generating || (mode === "storyboard" && (isLoading || !!listError));
  const toast = useToast();
  const writing = project.generationParams?.dramaWriting;
  const latest: ShortDramaScriptRecord | undefined = scripts[0];
  const initialWorldview =
    writing?.worldview ?? project.series?.worldview ?? latest?.worldview ?? "";
  const initialProtagonist =
    writing?.protagonist ??
    project.series?.protagonist ??
    latest?.protagonist ??
    "";

  // 系列内的集：世界观/主角自动预填系列设定（挂载时一次性初始化，
  // 用户可自由改写，不会被后续 refetch 覆盖）
  const [worldviewInput, setWorldview] = useState<string>();
  const [protagonistInput, setProtagonist] = useState<string>();
  const worldview = worldviewInput ?? initialWorldview;
  const protagonist = protagonistInput ?? initialProtagonist;
  const [durationSec, setDurationSec] = useState(90);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState("");
  const writingHref = "/screenplays";
  const storyboardHref = "/storyboards";
  const genre = project.generationParams?.genre || "";
  const researchInput = {
    worldview: worldview.trim(),
    genre,
    style: project.style,
  };
  const researchKey = JSON.stringify({ projectId, ...researchInput });
  const [selection, setSelection] = useState<{
    inputKey: string;
    taskId: string;
    report: DramaMarketResearch;
  } | null>(null);
  // 同一次渲染即失效，不等effect回调，避免改设定后立即生成时仍发送旧研究ID。
  const selectedResearch =
    selection?.inputKey === researchKey ? selection : null;
  const savedResearch =
    writing?.worldview === worldview.trim() &&
    writing.research?.genre === genre &&
    writing.research.style === project.style
      ? writing.research
      : undefined;
  const draft = {
    worldview: worldview.trim(),
    protagonist: protagonist.trim(),
    research: selectedResearch
      ? { taskId: selectedResearch.taskId, genre, style: project.style }
      : savedResearch,
  };
  const currentDraft = JSON.stringify(draft);
  const writingSaved =
    saved === currentDraft ||
    (writing?.worldview === draft.worldview &&
      writing.protagonist === draft.protagonist &&
      writing.research?.taskId === draft.research?.taskId);
  const dirtyWriting =
    mode === "writing" &&
    !writingSaved &&
    (worldviewInput !== undefined ||
      protagonistInput !== undefined ||
      !!selection);
  useEffect(() => {
    if (!dirtyWriting) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyWriting]);

  // 世界观 AI 起草（批次 1 · 1.1）：把世界观框已有短文本当「想法」扩写，
  // 结果替换世界观 + 只回填空的 protagonist/genre/filmTitle。
  const [drafting, setDrafting] = useState(false);

  const handleDraftWorldview = async () => {
    if (drafting) return;
    const idea = worldview.trim();
    if (!idea) {
      toast.info("请先在世界观框里写一句话想法，AI 会帮你扩写");
      return;
    }
    // 已有较完整世界观时二次确认（起草将覆盖世界观框）
    if (idea.length >= WORLDVIEW_DRAFT_THRESHOLD) {
      const ok = await toast.confirm(
        "世界观框已有较完整内容，AI 起草将覆盖它（作为想法扩写）。确认继续？"
      );
      if (!ok) return;
    }
    setDrafting(true);
    try {
      const draft = await draftWorldview({ idea });
      // 世界观：替换（语义为扩写原想法）
      setWorldview(draft.worldview);
      // 主角：仅在为空时回填（不覆盖用户已写）
      if (!protagonist.trim()) setProtagonist(draft.protagonist);
      toast.success(`已起草世界观《${draft.filmTitle}》，可继续修改`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "世界观起草失败");
    } finally {
      setDrafting(false);
    }
  };

  // 系列记忆刷新（手动触发史官归档缺失集）：本地态，不引入新 hook
  const [isRefreshingMemory, setIsRefreshingMemory] = useState(false);
  const [memoryRefreshed, setMemoryRefreshed] = useState(false);
  const bibleSummary = project.series?.bibleSummary ?? null;

  const handleRefreshMemory = async () => {
    if (!project.series || isRefreshingMemory) return;
    setIsRefreshingMemory(true);
    setMemoryRefreshed(false);
    try {
      const res = await fetch(`/api/series/${project.series.id}/chronicle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) setMemoryRefreshed(true);
    } catch {
      // 静默：记忆刷新失败不影响创作
    } finally {
      setIsRefreshingMemory(false);
    }
  };

  const sourceWorldview =
    mode === "storyboard" ? initialWorldview : worldview.trim();
  const sourceProtagonist =
    mode === "storyboard" ? initialProtagonist : protagonist.trim();
  const rejectedResult =
    generateMutation.error instanceof DramaScriptGenerationError
      ? generateMutation.error
      : undefined;
  const retainedDraft =
    (reviewing || generateMutation.isError) && reviewInput
      ? reviewInput
      : undefined;
  const taskNeedsAttention =
    task?.status === "FAILED" || task?.status === "UNKNOWN";
  const rejectedDraft =
    rejectedResult?.rejectedDraft ??
    (reviewing || (!generating && taskNeedsAttention)
      ? task?.rejectedDraft
      : undefined) ??
    retainedDraft?.draft;
  const rejectedTaskId =
    rejectedResult?.taskId ?? retainedDraft?.reviewDraftTaskId ?? task?.id;
  const generationError =
    generateMutation.error?.message ||
    (!generating && taskNeedsAttention ? task?.error : "");
  const latestDoc =
    rejectedDraft ?? (latest?.scriptDoc as DramaScriptArtifact | undefined);

  const parsedPlan = DisplayHookPlanZ.safeParse(latestDoc?.hookPlan);
  const hookPlan = parsedPlan.success ? parsedPlan.data : null;
  const parsedReview = DisplayHookReviewZ.safeParse(latestDoc?.hookReview);
  const hookReview = parsedReview.success ? parsedReview.data : null;
  const hookPassed =
    !rejectedDraft &&
    !!hookPlan &&
    hookReview?.status === "PASS" &&
    hookReview.pass === true &&
    hookReview.scope === "script_text" &&
    hookReview.version === 1 &&
    hookReview.dimensions?.length === 5 &&
    new Set(hookReview.dimensions.map((dimension) => dimension.dimension))
      .size === 5 &&
    hookReview.dimensions.every(
      (dimension) => dimension.verdict === "PASS" && dimension.score >= 70
    );
  const hookStatus = !hookReview
    ? latestDoc?.hookReview
      ? "审核未知"
      : "未审核"
    : hookPassed
      ? "脚本文本审核通过"
      : hookReview.status === "NEEDS_REVISION"
        ? "需修订"
        : "审核未知";

  const handleGenerate = () => {
    if (!sourceWorldview.trim() || scriptBusy) return;
    if (!Number.isInteger(durationSec) || durationSec < 10 || durationSec > 600)
      return;
    const taskId =
      mode === "storyboard" ? savedResearch?.taskId : selectedResearch?.taskId;
    generateMutation.mutate({
      worldview: sourceWorldview.trim(),
      protagonist: sourceProtagonist.trim() || undefined,
      durationSec,
      aspectRatio: project.aspectRatio,
      style: project.style,
      characterNames: project.characters.map((c) => c.character.name),
      ...(genre ? { genre } : {}),
      ...(taskId ? { researchTaskId: taskId } : {}),
    });
  };

  const handleSaveWriting = async () => {
    if (!saveWriting || saving || !worldview.trim()) return;
    setSaving(true);
    setSaveError("");
    try {
      await saveWriting(draft);
      setSaved(currentDraft);
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "设定保存失败，请重试"
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center gap-2">
        <Sparkles size={16} className="text-agent" />
        <h3 className="text-sm font-semibold">
          {mode === "storyboard" ? "短剧脚本" : "世界观创作"}
        </h3>
      </div>

      {/* 系列续集提示：服务端会自动取上一集剧情做前情提要注入生成 */}
      {project.series && (project.episodeNumber ?? 0) > 1 && (
        <p className="bg-agent/10 text-agent rounded-lg px-3 py-2 text-xs">
          本集是「{project.series.title}」第 {project.episodeNumber} 集：
          生成脚本时将自动衔接上一集的剧情结尾，无需手动写前情提要
        </p>
      )}

      {mode !== "storyboard" && (
        <>
          {/* 系列记忆（故事圣经）摘要 + 手动刷新入口：有归档时展示 */}
          {project.series && bibleSummary && (
            <div className="bg-card rounded-lg border border-white/5 p-3">
              <div className="mb-1.5 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <BookMarked size={13} className="text-agent" />
                  <span className="text-xs font-medium">系列记忆</span>
                </div>
                <button
                  type="button"
                  onClick={handleRefreshMemory}
                  disabled={isRefreshingMemory}
                  className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-[11px] transition-colors disabled:opacity-50"
                  title="归档尚未记录的集数，刷新跨集记忆"
                >
                  <RefreshCw
                    size={11}
                    className={isRefreshingMemory ? "animate-spin" : ""}
                  />
                  {isRefreshingMemory
                    ? "刷新中"
                    : memoryRefreshed
                      ? "已刷新"
                      : "刷新记忆"}
                </button>
              </div>
              <div className="text-muted-foreground space-y-0.5 text-[11px]">
                {bibleSummary.theme && (
                  <p className="line-clamp-1">主题：{bibleSummary.theme}</p>
                )}
                <p>
                  已归档 {bibleSummary.episodeCount} 集 · 未解决伏笔{" "}
                  {bibleSummary.openThreads} 条
                </p>
                {bibleSummary.lastEpisodeHook && (
                  <p className="line-clamp-1">
                    上一集钩子：{bibleSummary.lastEpisodeHook}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between">
            <label className="text-muted-foreground text-xs">世界观</label>
            <button
              type="button"
              onClick={handleDraftWorldview}
              disabled={drafting || saving || generateMutation.isPending}
              className="border-agent/40 bg-agent/10 text-agent hover:bg-agent/20 flex items-center gap-1 rounded px-2 py-0.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-60"
              title="写一句话想法，AI 帮你扩写成完整世界观（并回填空的主角字段）"
            >
              {drafting ? (
                <Loader2 size={11} className="animate-spin" />
              ) : (
                <Wand2 size={11} />
              )}
              {drafting ? "起草中..." : "✨ AI 起草"}
            </button>
          </div>
          <textarea
            aria-label="短剧世界观"
            value={worldview}
            maxLength={8000}
            disabled={saving || drafting}
            onChange={(e) => setWorldview(e.target.value)}
            placeholder="写一句话想法（如：重生复仇爽剧，女主是被陷害的豪门千金），点「✨ AI 起草」扩写；或直接输入完整世界观…"
            className="bg-card focus:ring-primary h-24 w-full resize-none rounded-lg p-3 text-sm focus:ring-2 focus:outline-none"
          />

          <div className="flex gap-2">
            <input
              value={protagonist}
              aria-label="主角身份"
              maxLength={2000}
              disabled={saving || drafting}
              onChange={(e) => setProtagonist(e.target.value)}
              placeholder="主角身份（可选）"
              className="bg-card focus:ring-primary min-w-0 flex-1 rounded-lg p-2 text-sm focus:ring-2 focus:outline-none"
            />
            {!mode && (
              <div className="flex shrink-0 items-center gap-1">
                <input
                  type="number"
                  aria-label="目标时长"
                  min={10}
                  max={600}
                  value={durationSec}
                  onChange={(e) => setDurationSec(Number(e.target.value) || 90)}
                  className="bg-card focus:ring-primary w-16 rounded-lg p-2 text-sm focus:ring-2 focus:outline-none"
                />
                <span className="text-muted-foreground text-xs">秒</span>
              </div>
            )}
          </div>

          <DramaResearchPanel
            key={researchKey}
            projectId={projectId}
            input={researchInput}
            disabled={saving || drafting || generateMutation.isPending}
            initialTaskId={
              mode === "writing" ? savedResearch?.taskId : undefined
            }
            onReady={(result) =>
              setSelection({ inputKey: researchKey, ...result })
            }
          />
        </>
      )}
      {mode === "writing" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleSaveWriting()}
              disabled={saving || drafting || !worldview.trim()}
              aria-busy={saving || undefined}
              className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm disabled:opacity-50"
            >
              {saving ? "正在保存世界观…" : "保存世界观"}
            </button>
            {writingSaved && (
              <Link
                href={storyboardHref}
                className="text-primary text-sm hover:underline"
              >
                去时间分镜生成脚本
              </Link>
            )}
          </div>
          {saveError && (
            <p role="alert" className="text-sm text-red-400">
              {saveError}
            </p>
          )}
          {!saveError && writingSaved && (
            <p role="status" className="text-muted-foreground text-xs">
              世界观已保存
            </p>
          )}
        </div>
      ) : (
        <>
          {mode === "storyboard" && (
            <div className="space-y-2">
              {sourceWorldview && (
                <p className="text-muted-foreground line-clamp-3 text-sm">
                  {sourceWorldview}
                </p>
              )}
              <Link
                href={writingHref}
                className="text-primary text-sm hover:underline"
              >
                {sourceWorldview ? "编辑世界观与热剧研究" : "先保存世界观"}
              </Link>
              <label className="flex items-center gap-2 text-sm">
                目标时长
                <input
                  type="number"
                  min={10}
                  max={600}
                  value={durationSec}
                  disabled={scriptBusy}
                  onChange={(event) =>
                    setDurationSec(Number(event.target.value) || 90)
                  }
                  className="bg-card border-border w-20 rounded border p-2"
                />
                秒
              </label>
            </div>
          )}
          <p className="text-muted-foreground text-xs">
            {(mode === "storyboard" ? savedResearch : selectedResearch)
              ? "生成时将复用已选研究，再调用编剧和独立审核模型。"
              : "生成时会先搜索公开热剧资料并调用模型分析，再调用编剧与独立审核模型。"}
            各阶段会产生相应模型调用；供应方费用按现有共用配置计算。
          </p>

          <button
            onClick={handleGenerate}
            disabled={
              !sourceWorldview.trim() ||
              !Number.isInteger(durationSec) ||
              durationSec < 10 ||
              durationSec > 600 ||
              scriptBusy
            }
            aria-busy={(generating && !reviewing) || undefined}
            className="bg-agent text-agent-foreground disabled:bg-secondary disabled:text-foreground flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm transition hover:opacity-90 disabled:cursor-not-allowed"
          >
            {generating && !reviewing ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <Sparkles size={18} />
            )}
            {generating && !reviewing
              ? mode === "storyboard"
                ? "正在生成短剧脚本并审核…"
                : "研究、创作与独立审核中…"
              : "生成短剧脚本"}
          </button>

          {mode === "storyboard" && isLoading && (
            <p role="status" className="text-sm">
              正在读取短剧脚本与生成状态…
            </p>
          )}
          {mode === "storyboard" && listError && (
            <p role="alert" className="text-sm">
              {listError.message}。
              <button
                type="button"
                className="text-primary hover:underline"
                onClick={() => void retryList()}
              >
                重新读取
              </button>
            </p>
          )}
          {generationError && !rejectedDraft && (
            <p role="alert" className="text-center text-xs text-red-400">
              {generationError}
            </p>
          )}

          {/* 最新脚本展示 + 打磨 */}
          {latestDoc && (
            <div className="border-border space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText size={14} className="text-muted-foreground" />
                  <span className="text-sm font-medium">
                    《{latestDoc.filmTitle}》
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {rejectedDraft ? "待修稿" : `v${latest?.version}`} ·{" "}
                    {latestDoc.genre} · {latestDoc.durationSec}s
                  </span>
                </div>
              </div>
              <p className="text-muted-foreground text-xs">
                {latestDoc.logline}
              </p>
              {rejectedDraft && (
                <div className="space-y-2 rounded border border-amber-400/40 p-2 text-xs">
                  <p className="font-medium text-amber-400">
                    {reviewing ? "待修稿" : "待修稿 · 未通过生成验收"}
                  </p>
                  <p>
                    {reviewing
                      ? "正在审核保留的原稿。"
                      : "可直接重新审核这份稿件，或按当前设定重写。"}
                  </p>
                  <details>
                    <summary className="cursor-pointer">
                      查看或复制待修稿 JSON
                    </summary>
                    <textarea
                      aria-label="待修稿完整JSON"
                      readOnly
                      value={JSON.stringify(rejectedDraft, null, 2)}
                      className="bg-card mt-2 h-48 w-full rounded p-2 font-mono text-xs"
                    />
                  </details>
                  <div className="flex flex-wrap gap-2">
                    {rejectedTaskId && (
                      <button
                        type="button"
                        onClick={() =>
                          generateMutation.mutate({
                            reviewDraftTaskId: rejectedTaskId,
                            draft: rejectedDraft,
                          })
                        }
                        disabled={scriptBusy}
                        aria-busy={reviewing || undefined}
                        className="bg-agent text-agent-foreground inline-flex items-center gap-2 rounded p-2 disabled:opacity-50"
                      >
                        {reviewing && (
                          <Loader2 size={14} className="animate-spin" />
                        )}
                        {reviewing ? "正在重新审核原稿…" : "重新审核原稿"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleGenerate}
                      disabled={scriptBusy || !sourceWorldview.trim()}
                      className="border-agent/40 text-agent rounded border p-2 disabled:opacity-50"
                    >
                      以当前设定重写并审核
                    </button>
                  </div>
                  {generationError && (
                    <p role="alert" className="text-red-400">
                      {generationError}
                    </p>
                  )}
                </div>
              )}
              {latestDoc.marketResearch && (
                <details className="border-border rounded border p-2">
                  <summary className="cursor-pointer text-xs font-medium">
                    本稿采用的研究
                  </summary>
                  <div className="mt-2">
                    <DramaResearchReport report={latestDoc.marketResearch} />
                  </div>
                </details>
              )}
              <section
                aria-label="钩子计划与独立审核"
                className="bg-card/50 space-y-2 rounded p-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h4 className="font-medium">钩子计划与独立审核</h4>
                  <span>{hookStatus}</span>
                </div>
                <p className="text-muted-foreground">
                  本节只核对脚本文本；实际成片、完整听审与观众效果仍需另行验收。
                </p>
                {hookPlan ? (
                  <dl className="space-y-1">
                    <div>
                      <dt className="font-medium">
                        开场承诺 · 镜{hookPlan.opening.sceneIndices.join("、")}
                      </dt>
                      <dd>{hookPlan.opening.promisedPayoff}</dd>
                      <dd className="text-muted-foreground">
                        {hookPlan.opening.visibleConflict}；观众问题：
                        {hookPlan.opening.audienceQuestion}
                      </dd>
                    </div>
                    {hookPlan.escalation.map((beat) => (
                      <div key={beat.sceneIndex}>
                        <dt className="font-medium">
                          因果升级 · 镜{beat.sceneIndex}
                        </dt>
                        <dd>
                          {beat.cause} → {beat.action} → {beat.consequence}
                        </dd>
                      </div>
                    ))}
                    <div>
                      <dt className="font-medium">
                        本集兑现 · 镜{hookPlan.payoff.sceneIndices.join("、")}
                      </dt>
                      <dd>{hookPlan.payoff.observableResult}</dd>
                      <dd className="text-muted-foreground">
                        {hookPlan.payoff.fulfillsPromise}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">
                        结尾新问题 · 镜{hookPlan.ending.sceneIndex}
                      </dt>
                      <dd>{hookPlan.ending.nextQuestion}</dd>
                      <dd className="text-muted-foreground">
                        由结果引出：{hookPlan.ending.causedByResult}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p>本稿尚无可核对的承诺与兑现计划。</p>
                )}
                {hookReview ? (
                  <div className="space-y-2">
                    <p>{hookReview.summary}</p>
                    <p className="text-muted-foreground">
                      审核时间：{hookReview.reviewedAt} · 模型：
                      {hookReview.model || "未知"}
                    </p>
                    {hookReview.issues.length > 0 && (
                      <ul className="list-inside list-disc">
                        {hookReview.issues.map((issue, i) => (
                          <li key={i}>{issue}</li>
                        ))}
                      </ul>
                    )}
                    {hookReview.dimensions.map((dimension) => (
                      <details
                        key={dimension.dimension}
                        className="border-border rounded border p-2"
                      >
                        <summary className="cursor-pointer">
                          {
                            {
                              opening_conflict: "开场可见冲突",
                              causal_escalation: "因果升级",
                              promise_payoff: "承诺兑现",
                              ending_bridge: "结尾承接",
                              shootability: "动作道具与时长",
                            }[dimension.dimension]
                          }{" "}
                          · {dimension.score}分 ·{" "}
                          {dimension.verdict === "PASS"
                            ? "通过"
                            : dimension.verdict === "UNKNOWN"
                              ? "未知"
                              : "需修订"}
                        </summary>
                        <p className="mt-1">{dimension.reason}</p>
                        {dimension.evidence.map((proof, i) => (
                          <blockquote key={i} className="mt-1 border-l-2 pl-2">
                            原镜{proof.sceneIndex} · {proof.field}：「
                            {proof.quote}」
                          </blockquote>
                        ))}
                        {dimension.suggestions.map((suggestion, i) => (
                          <p key={i}>建议：{suggestion}</p>
                        ))}
                      </details>
                    ))}
                  </div>
                ) : (
                  <p>历史稿件尚未独立审核，请重新生成并审核后再进入制作。</p>
                )}
                {!hookPassed && (
                  <p className="text-amber-400">
                    审核未通过，保留稿件待核对；暂不能应用为制作分镜。
                  </p>
                )}
              </section>
              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {latestDoc.scenes?.map((s) => (
                  <div
                    key={s.index}
                    className="bg-card/50 rounded p-2 text-xs"
                    title={s.description}
                  >
                    <span className="font-medium">
                      {s.index}. {s.title}
                    </span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {s.durationSec}s
                    </span>
                    <p className="text-muted-foreground mt-0.5 line-clamp-2">
                      {s.description}
                    </p>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                {onApplyToScenes && (
                  <button
                    onClick={() =>
                      hookPassed &&
                      onApplyToScenes(
                        dramaScriptToScenes(
                          latestDoc,
                          latest?.storyboard as StoryboardTableArtifact | null,
                          project.characters.map((c) => c.character.name)
                        ),
                        scriptToInputText(latestDoc)
                      )
                    }
                    disabled={
                      !hookPassed ||
                      isApplyingToScenes ||
                      updateMutation.isPending
                    }
                    className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-secondary flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs transition disabled:cursor-not-allowed"
                  >
                    {isApplyingToScenes ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <ListVideo size={13} />
                    )}
                    {isApplyingToScenes ? "生成中..." : "直接生成分镜列表"}
                  </button>
                )}
                {onApplyAsInput && (
                  <button
                    onClick={() =>
                      hookPassed && onApplyAsInput(scriptToInputText(latestDoc))
                    }
                    disabled={!hookPassed || updateMutation.isPending}
                    className="bg-secondary hover:bg-secondary/80 flex-1 rounded-lg px-3 py-2 text-xs transition"
                  >
                    应用为分镜原文
                  </button>
                )}
              </div>
              {onApplyToScenes && (
                <p className="text-muted-foreground text-[10px] leading-relaxed">
                  「直接生成」按脚本结构直转分镜（含九宫格镜头语言），不耗积分；
                  「应用为分镜原文」回填文本框，可手动编辑后再智能拆解
                </p>
              )}
            </div>
          )}

          {/* 阶段2+3：九宫格分镜表（消费已生成的脚本） */}
          {latest && hookPassed && (
            <StoryboardTablePanel projectId={projectId} script={latest} />
          )}
        </>
      )}
    </div>
  );
}
