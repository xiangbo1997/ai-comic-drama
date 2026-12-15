"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Clapperboard,
  Layers,
  Loader2,
  RectangleHorizontal,
  Sparkles,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { EditorSkeleton } from "@/components/ui/query-state";
import { ModelSelector, MultiGenerateDialog } from "@/components/ai-models";
import { ProjectWorkflowNav } from "@/components/project/ProjectWorkflowNav";
import { ProductionPromptPreflight } from "@/components/storyboard/ProductionPromptPreflight";
import { StoryboardSegmentVideo } from "@/components/storyboard/StoryboardSegmentVideo";
import { storyboardProductionSegmentShots } from "@/lib/storyboard-prompt-preview";
import type { VideoEditTimelineData } from "@/lib/video-edit";
import { useToast } from "@/components/ui/toast";
import { useEditorProject } from "../hooks/use-editor-project";
import { useGenerationActions } from "../hooks/use-generation-actions";
import { useCharacterAnchor } from "../hooks/use-character-anchor";
import { useMultiGenerate } from "../hooks/use-multi-generate";
import { CharacterAnchorDialog } from "./CharacterAnchorDialog";
import { ProducerReviewDialog } from "./ProducerReviewDialog";
import { SceneEditor } from "./SceneEditor";
import {
  StoryboardIntake,
  StoryboardShotAssets,
  useVideoStoryboard,
} from "./StoryboardIntake";
import { StoryboardScriptField } from "./StoryboardScriptField";
import {
  canContinueStoryboardShot,
  storyboardRevisionHref,
  type StoryboardVideoInput,
} from "@/lib/video-storyboard";
import type { Scene } from "@/types";
import styles from "./storyboard-video-workspace.module.css";

const labelFor = (scene: Scene, input?: StoryboardVideoInput) => {
  if (scene.videoStatus === "PROCESSING") return "生成中";
  if (scene.videoStatus === "FAILED") return "生成失败";
  if (scene.videoUrl && scene.videoStatus === "COMPLETED") return "可预览";
  return scene.imageUrl ||
    input === "previous-tail" ||
    input === "asset-references"
    ? "待生成"
    : "待生成首帧";
};

export function StoryboardVideoWorkspace({ projectId }: { projectId: string }) {
  const editor = useEditorProject(projectId);
  const project = editor.project;
  const generation = useGenerationActions(projectId, project);
  const storyboard = useVideoStoryboard(projectId, editor.invalidateProject);
  const router = useRouter();
  const path = usePathname();
  const search = useSearchParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [intake, setIntake] = useState<boolean>();
  const [review, setReview] = useState(search.get("review") === "1");
  const [imageConfig, setImageConfig] = useState<string>();
  const [videoConfig, setVideoConfig] = useState<string | undefined>(
    () => search.get("videoConfig") ?? undefined
  );
  const productionMode =
    search.get("videoMode") === "shot" ? "shot" : "segment";
  const [multiImage, setMultiImage] = useState(false);
  const [batch, setBatch] = useState(false);
  const [adopted, setAdopted] = useState<Record<string, string>>({});
  const anchor = useCharacterAnchor({
    projectId,
    projectCharacters: project?.characters,
  });

  const scenes = project?.scenes ?? [];
  const wanted = search.get("scene");
  const selected = scenes.find((scene) => scene.id === wanted) ?? scenes[0];
  const selectedIndex = scenes.findIndex((scene) => scene.id === selected?.id);
  const set = storyboard.query.data?.assetSet ?? null;
  const shots = storyboard.query.data?.shots ?? [];
  const shot = shots.find((item) => item.sceneId === selected?.id);
  const segmentShots = shot
    ? storyboardProductionSegmentShots(shot, shots)
    : [];
  const segmentSceneId =
    segmentShots.length > 1 ? segmentShots[0].sceneId : undefined;
  const segmentMode = Boolean(segmentSceneId && productionMode === "segment");
  const modeFor = (id: string) =>
    shots.find((item) => item.sceneId === id)?.videoInput;
  const videoInput = shot?.videoInput ?? "image-to-video";
  const previous = scenes[selectedIndex - 1];
  const canContinue = canContinueStoryboardShot(
    shots.find((item) => item.sceneId === previous?.id),
    shot
  );
  const originalSource = shot?.source ?? shots[0]?.source;
  const originalVersion =
    originalSource && storyboardRevisionHref(originalSource);
  const currentStoryboard =
    originalSource && storyboardRevisionHref(originalSource, true);
  const projectHref = `/editor/${encodeURIComponent(projectId)}`;
  const editingHref = `${projectHref}/video-edit`;
  const sourceScope = search.get("scope");
  const sourceVersion = Number(search.get("version"));
  const sourceEpisode = search.get("episodeId");
  const sourceLink =
    sourceScope &&
    Number.isSafeInteger(sourceVersion) &&
    sourceVersion > 0 &&
    sourceEpisode
      ? { scope: sourceScope, version: sourceVersion, episodeId: sourceEpisode }
      : undefined;
  const multi = useMultiGenerate({
    selectedScene: selected,
    project,
    projectId,
    invalidateProject: editor.invalidateProject,
    onCloseImage: () => setMultiImage(false),
    onCloseVideo: () => {},
    onCloseAudio: () => {},
  });

  const adoption = useMutation({
    mutationFn: async ({ id, videoUrl }: { id: string; videoUrl: string }) => {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/video-edit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "adopt", sceneId: id, videoUrl }),
        }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(result?.error ?? "加入视频编辑失败，请重试");
    },
    onSuccess: (_, { id, videoUrl }) => {
      setAdopted((current) => ({ ...current, [id]: videoUrl }));
      void queryClient.invalidateQueries({
        queryKey: ["video-edit", projectId],
      });
    },
  });
  const adoptSegment = useMutation({
    mutationFn: async ({
      taskId,
      videoUrl,
    }: {
      taskId: string;
      videoUrl: string;
    }) => {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/video-edit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "adopt-segment", taskId }),
        }
      );
      const result: (VideoEditTimelineData & { error?: string }) | null =
        await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(result?.error ?? "加入视频编辑失败，请重试");
      const clip = result?.clips?.find((entry) => entry.videoUrl === videoUrl);
      if (!clip) throw new Error("未读到已加入的片段，请重试");
      return clip.sceneId;
    },
    onSuccess: (clipId) => {
      void queryClient.invalidateQueries({
        queryKey: ["video-edit", projectId],
      });
      router.push(`${editingHref}?scene=${encodeURIComponent(clipId)}`);
    },
  });

  if (
    editor.isLoading ||
    (project && productionMode === "segment" && storyboard.query.isPending)
  )
    return <EditorSkeleton />;
  if (!project)
    return (
      <p role="alert" className="p-6">
        项目无法打开。
        <Link href="/projects" className="underline">
          返回项目
        </Link>
      </p>
    );

  const choose = (id: string, mode?: "segment" | "shot") => {
    const next = new URLSearchParams(search.toString());
    next.set("scene", id);
    if (mode === "shot") next.set("videoMode", mode);
    if (mode === "segment") next.delete("videoMode");
    if (videoConfig) next.set("videoConfig", videoConfig);
    router.replace(`${path}?${next}`, { scroll: false });
  };
  const chooseVideoConfig = (id: string | undefined) => {
    setVideoConfig(id);
    const next = new URLSearchParams(search.toString());
    if (id) next.set("videoConfig", id);
    else next.delete("videoConfig");
    router.replace(`${path}?${next}`, { scroll: false });
  };
  const storyboardBlock = storyboard.query.data
    ? null
    : storyboard.query.isError
      ? "读取分镜与参考素材失败"
      : "正在读取分镜与参考素材";
  const blockFor = (scene: Scene, earlierQueued?: Set<string>) => {
    if (storyboardBlock) return storyboardBlock;
    const linked = shots.find((item) => item.sceneId === scene.id);
    if (linked && (!set || linked.matchedAtSetId !== set.id))
      return "请先匹配本镜资产";
    if (linked?.unavailableIds.length) return "请在项目资产中补齐参考图或审核";
    if (linked?.videoInput === "asset-references") {
      return linked.selectedIds.length ? null : "请先匹配并确认本镜参考图";
    }
    if (linked?.videoInput === "previous-tail") {
      const index = scenes.findIndex(({ id }) => id === scene.id);
      const prior = scenes[index - 1];
      if (
        !prior ||
        !canContinueStoryboardShot(
          shots.find(({ sceneId }) => sceneId === prior.id),
          linked
        )
      )
        return "请选择适合换场的画面来源";
      if (
        earlierQueued?.has(prior.id) ||
        (prior.videoStatus === "COMPLETED" &&
          prior.videoUrl?.startsWith("/api/asset-renders/"))
      )
        return null;
      return "请先生成上一镜视频，再接上一镜尾帧";
    }
    if (scene.imageStatus === "PROCESSING") return "正在生成首帧";
    if (!scene.imageUrl) return "请先生成本镜首帧";
    return null;
  };
  const currentBlock = selected ? blockFor(selected) : null;
  const videoSaving =
    editor.updateSceneMutation.isPending || storyboard.mutation.isPending;
  const pendingStoryboardChange = storyboard.mutation.isPending
    ? (storyboard.mutation.variables as { action?: string; sceneId?: string })
    : undefined;
  const matchingEpisode =
    pendingStoryboardChange?.action === "match" &&
    !pendingStoryboardChange.sceneId;
  const isGenerating =
    selected?.videoStatus === "PROCESSING" ||
    (generation.generateVideoMutation.isPending &&
      generation.generateVideoMutation.variables?.sceneId === selected?.id);
  const processingCount = scenes.filter(
    ({ videoStatus }) => videoStatus === "PROCESSING"
  ).length;
  const totalSeconds = scenes.reduce(
    (total, scene) => total + (scene.duration ?? 0),
    0
  );
  const queued = new Set<string>();
  const batchCandidates = scenes.filter((scene) => {
    if (
      (scene.videoUrl && scene.videoStatus === "COMPLETED") ||
      scene.videoStatus === "PROCESSING" ||
      blockFor(scene, queued)
    )
      return false;
    queued.add(scene.id);
    return true;
  });
  const submit = (scene: Scene) =>
    generation.generateVideoMutation.mutate({
      sceneId: scene.id,
      scene,
      videoConfigId: videoConfig,
      assetVideoInput: modeFor(scene.id),
    });
  async function generateBatch() {
    if (!batchCandidates.length) return;
    const confirmed = await toast.confirm(
      `将生成 ${batchCandidates.length} 镜，费用按所选模型及实际生成时长结算。`
    );
    if (confirmed) {
      setBatch(true);
      try {
        await generation.batchGenerateVideosMutation.mutateAsync({
          scenes: batchCandidates,
          videoConfigId: videoConfig,
          assetVideoInputs: Object.fromEntries(
            shots.map(({ sceneId, videoInput }) => [
              sceneId,
              videoInput ?? "image-to-video",
            ])
          ),
        });
      } catch {
        // 逐镜结果和重试由生成钩子反馈。
      } finally {
        setBatch(false);
      }
    }
  }
  const saveReferences = async (selectedIds: string[]) => {
    if (!shot || !set) throw new Error("请先关联资产套装");
    await storyboard.mutation.mutateAsync({
      action: "references",
      sceneId: shot.sceneId,
      assetSetId: set.id,
      selectedIds,
    });
  };
  const videoReady =
    selected?.videoStatus === "COMPLETED" && !!selected.videoUrl;
  const inEdit = selected && adopted[selected.id] === selected.videoUrl;
  const navigationEntries: { id: string; label: string; note: string }[] = [];
  const groupedSceneIds = new Set<string>();
  for (const [index, scene] of scenes.entries()) {
    if (groupedSceneIds.has(scene.id)) continue;
    const linked =
      segmentMode && shots.find(({ sceneId }) => sceneId === scene.id);
    const group = linked ? storyboardProductionSegmentShots(linked, shots) : [];
    if (group.length > 1) {
      group.forEach(({ sceneId }) => groupedSceneIds.add(sceneId));
      navigationEntries.push({
        id: group[0].sceneId,
        label: `制作段 · 分镜 ${index + 1}–${index + group.length}`,
        note: `${group.length} 镜`,
      });
    } else {
      navigationEntries.push({
        id: scene.id,
        label: `分镜 ${index + 1}`,
        note: labelFor(scene, modeFor(scene.id)),
      });
    }
  }
  const selectedNavigationId = selected?.id;

  const projectDialogs = (
    <>
      {review &&
        project.generationParams?.producerReview?.createdByProducer && (
          <ProducerReviewDialog
            isOpen
            project={project}
            updateProject={editor.updateProject}
            invalidateProject={editor.invalidateProject}
            onEnsureAnchors={anchor.ensureAnchors}
            onJumpToScene={(sceneId) => {
              choose(sceneId);
              setReview(false);
            }}
            onClose={() => setReview(false)}
          />
        )}
      {anchor.anchorPrompt && (
        <CharacterAnchorDialog
          missing={anchor.anchorPrompt.missing}
          isAnchoring={anchor.isAnchoring}
          anchorProgress={anchor.anchorProgress}
          onConfirmAnchor={anchor.anchorPrompt.onConfirmAnchor}
          onSkip={anchor.anchorPrompt.onSkip}
          onCancel={anchor.anchorPrompt.onCancel}
        />
      )}
    </>
  );

  if (segmentMode && segmentSceneId && selected) {
    const nextEntry =
      navigationEntries[
        navigationEntries.findIndex(({ id }) => id === segmentSceneId) + 1
      ];
    const needsMatch =
      set &&
      segmentShots.some(({ matchedAtSetId }) => matchedAtSetId !== set.id);
    const matchAssets = set
      ? () =>
          storyboard.mutation.mutate({ action: "match", assetSetId: set.id })
      : undefined;
    const episodeList =
      project.series?.episodes?.filter(({ id }) => id !== projectId) ?? [];
    return (
      <main className={`${styles.workspace} bg-background text-foreground`}>
        <ProjectWorkflowNav projectId={projectId} active="storyboard" />
        <div className="mx-auto max-w-[1280px] space-y-2.5 px-3 py-3 sm:px-6 sm:py-5">
          <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <p className="text-muted-foreground text-xs break-words">
                {project.title}
              </p>
              <h1
                className={`${styles.title} text-xl font-semibold sm:text-2xl`}
              >
                分镜视频
              </h1>
            </div>
            <label className="flex max-w-full min-w-0 items-center gap-2 text-sm">
              <span className="shrink-0">制作段</span>
              <select
                className="border-border bg-card min-h-10 min-w-0 rounded-lg border px-2"
                value={segmentSceneId}
                onChange={(event) => choose(event.target.value)}
              >
                {navigationEntries.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label.replace(/^制作段 · /u, "")}
                  </option>
                ))}
              </select>
            </label>
          </header>
          {storyboard.mutation.error && (
            <p role="alert" className="text-destructive text-sm">
              {storyboard.mutation.error.message}
            </p>
          )}
          <StoryboardSegmentVideo
            key={segmentSceneId}
            projectId={projectId}
            sceneId={segmentSceneId}
            selectedSceneId={selected.id}
            configId={videoConfig}
            revision={`${editor.projectUpdatedAt}:${storyboard.query.dataUpdatedAt}`}
            busy={videoSaving || adoptSegment.isPending}
            onConfigChange={chooseVideoConfig}
            onChoose={choose}
            onOpenShot={(id) => choose(id, "shot")}
            onNextSegment={
              nextEntry ? () => choose(nextEntry.id, "segment") : undefined
            }
            onAdoptSegment={(taskId, videoUrl) =>
              adoptSegment.mutate({ taskId, videoUrl })
            }
            adoption={
              adoptSegment.variables && {
                taskId: adoptSegment.variables.taskId,
                pending: adoptSegment.isPending,
                error: adoptSegment.error?.message,
              }
            }
            onMatchAssets={needsMatch ? matchAssets : undefined}
            matchingAssets={matchingEpisode}
          />
          <details
            className="border-border rounded-lg border"
            open={intake || undefined}
          >
            <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium">
              项目工具
            </summary>
            <div className="space-y-3 px-3 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => choose(selected.id, "shot")}
                >
                  逐镜制作
                </Button>
                {matchAssets && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={storyboard.mutation.isPending}
                    onClick={matchAssets}
                  >
                    {matchingEpisode ? "正在匹配本集资产…" : "匹配本集资产"}
                  </Button>
                )}
                <Button asChild variant="outline" size="sm">
                  <Link href={editingHref}>进入视频编辑</Link>
                </Button>
                {project.generationParams?.producerReview
                  ?.createdByProducer && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setReview(true)}
                  >
                    继续审阅制片草稿
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                <Link
                  className="text-primary underline"
                  href={
                    originalVersion ||
                    `/storyboards?project=${encodeURIComponent(projectId)}`
                  }
                >
                  {originalVersion ? "返回采用的分镜" : "分镜脚本"}
                </Link>
                {currentStoryboard && (
                  <Link
                    className="text-primary underline"
                    href={currentStoryboard}
                  >
                    查看分镜当前版
                  </Link>
                )}
                {episodeList.map(({ id, episodeNumber }) => (
                  <Link
                    key={id}
                    className="text-muted-foreground underline"
                    href={`/editor/${encodeURIComponent(id)}?workspace=shots`}
                  >
                    第 {episodeNumber} 集
                  </Link>
                ))}
              </div>
              <div id="storyboard-intake">
                <StoryboardIntake
                  workspace={storyboard}
                  visible={!!intake}
                  setVisible={setIntake}
                  suggestedAssetSet={search.get("assetSet") ?? undefined}
                  sourceLink={sourceLink}
                />
              </div>
            </div>
          </details>
        </div>
        {projectDialogs}
      </main>
    );
  }

  return (
    <main className={`${styles.workspace} bg-background text-foreground`}>
      <ProjectWorkflowNav projectId={projectId} active="storyboard" />
      <header className="border-border bg-card border-b">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-x-8 gap-y-4 px-4 py-5 sm:px-6 lg:px-8">
          <div className="min-w-0">
            <p className="text-muted-foreground mb-1 text-sm break-words">
              {project.title}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1
                className={`${styles.title} text-3xl font-semibold tracking-tight`}
              >
                分镜视频
              </h1>
              <p className="text-muted-foreground text-sm tabular-nums">
                {scenes.length} 镜 · 本集 {totalSeconds} 秒
              </p>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <Link
                className="text-primary underline"
                href={
                  originalVersion ||
                  `/storyboards?project=${encodeURIComponent(projectId)}`
                }
              >
                {originalVersion ? "返回采用的分镜" : "分镜脚本"}
              </Link>
              {currentStoryboard && (
                <Link
                  className="text-primary underline"
                  href={currentStoryboard}
                >
                  查看分镜当前版
                </Link>
              )}
              {project.series?.episodes
                ?.filter((episode) => episode.id !== projectId)
                .map((episode) => (
                  <Link
                    key={episode.id}
                    className="text-muted-foreground underline"
                    href={`/editor/${encodeURIComponent(episode.id)}`}
                  >
                    第 {episode.episodeNumber} 集
                  </Link>
                ))}
            </div>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {!!set && (
              <Button
                variant="outline"
                className="min-h-11"
                disabled={storyboard.mutation.isPending}
                onClick={() => {
                  storyboard.mutation.mutate({
                    action: "match",
                    assetSetId: set.id,
                  });
                }}
              >
                <Sparkles aria-hidden="true" />
                {matchingEpisode ? "正在匹配本集资产…" : "匹配本集资产"}
              </Button>
            )}
            {!segmentMode && (
              <Button
                className={`${styles.action} min-h-11`}
                disabled={
                  batch ||
                  isGenerating ||
                  processingCount > 0 ||
                  storyboard.mutation.isPending ||
                  (!!set && !videoConfig) ||
                  !batchCandidates.length
                }
                onClick={() => void generateBatch()}
              >
                {batch ? (
                  <Loader2 aria-hidden="true" className="animate-spin" />
                ) : (
                  <Video aria-hidden="true" />
                )}
                {batch
                  ? "正在生成本集分镜…"
                  : `生成本集可生成分镜（${batchCandidates.length}）`}
              </Button>
            )}
            <Button asChild variant="outline" className="min-h-11">
              <Link href={editingHref}>
                进入视频编辑 <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
            {project.generationParams?.producerReview?.createdByProducer && (
              <Button variant="outline" onClick={() => setReview(true)}>
                继续审阅制片草稿
              </Button>
            )}
            {storyboard.mutation.error && (
              <p role="alert" className="text-destructive w-full text-sm">
                {storyboard.mutation.error.message}
              </p>
            )}
            {(batch || processingCount > 0) && (
              <p role="status" className="text-muted-foreground w-full text-sm">
                {processingCount > 0
                  ? `${processingCount} 镜正在生成视频`
                  : "正在提交本集分镜任务"}
              </p>
            )}
            {!segmentMode &&
              !batch &&
              !processingCount &&
              !isGenerating &&
              scenes.length > 0 &&
              (!batchCandidates.length || (!!set && !videoConfig)) && (
                <p className="text-muted-foreground w-full text-sm">
                  {batchCandidates.length
                    ? "选择视频模型后可批量生成。"
                    : "没有可批量生成的分镜，可在分镜列表查看各镜状态。"}
                </p>
              )}
          </div>
        </div>
      </header>
      <div id="storyboard-intake" className="bg-card">
        <StoryboardIntake
          workspace={storyboard}
          visible={intake ?? (!!sourceLink || scenes.length === 0)}
          setVisible={setIntake}
          suggestedAssetSet={search.get("assetSet") ?? undefined}
          sourceLink={sourceLink}
        />
      </div>
      {selected ? (
        <div className="mx-auto grid max-w-[1680px] items-start gap-4 px-3 py-4 sm:px-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-6 lg:px-8 lg:py-6 xl:grid-cols-[17rem_minmax(0,1fr)]">
          <aside className="min-w-0 space-y-3">
            <section
              aria-label="视频设置"
              className="border-border bg-card space-y-3 rounded-xl border p-3 sm:p-4"
            >
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <RectangleHorizontal
                  className="text-primary size-4"
                  aria-hidden="true"
                />{" "}
                视频设置
              </h2>
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">项目画幅</span>
                <span className="bg-secondary text-secondary-foreground rounded-md px-2 py-1 font-medium tabular-nums">
                  {project.aspectRatio}
                </span>
              </div>
              {segmentSceneId && (
                <div className="border-border border-t pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-10 px-2"
                    onClick={() => choose(selected.id, "segment")}
                  >
                    按段生成
                  </Button>
                </div>
              )}
              {!segmentMode && (
                <div className="border-border space-y-2 border-t pt-3">
                  <p className="text-muted-foreground text-sm">视频模型</p>
                  <ModelSelector
                    category="VIDEO"
                    value={videoConfig}
                    onChange={chooseVideoConfig}
                    autoSelect
                    disabled={isGenerating || batch}
                  />
                </div>
              )}
            </section>
            <section
              aria-label="分镜列表"
              className="border-border bg-card min-w-0 rounded-xl border p-2"
            >
              <h2 className="text-muted-foreground hidden items-center gap-2 px-2 py-2 text-sm font-semibold lg:flex">
                <Layers className="size-4" aria-hidden="true" />
                分镜列表
              </h2>
              <label className="flex min-w-0 flex-col gap-1 px-2 py-1 text-sm lg:hidden">
                选择分镜
                <select
                  className="bg-background border-border min-h-11 rounded border px-2"
                  value={selectedNavigationId}
                  onChange={(event) => choose(event.target.value)}
                >
                  {navigationEntries.map(({ id, label, note }) => (
                    <option key={id} value={id}>
                      {label} · {note}
                    </option>
                  ))}
                </select>
              </label>
              <div className="hidden max-h-[58vh] space-y-1 overflow-auto lg:block">
                {navigationEntries.map(({ id, label, note }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={id === selectedNavigationId}
                    className={`flex min-h-12 w-full items-center justify-between gap-2 rounded-lg border px-2 text-left text-sm ${id === selectedNavigationId ? "border-primary/35 bg-secondary text-secondary-foreground font-semibold" : "hover:bg-secondary/60 border-transparent"}`}
                    onClick={() => choose(id)}
                  >
                    <span>{label}</span>
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {note}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </aside>
          <SceneEditor
            key={selected.id}
            scene={selected}
            sceneNumber={selectedIndex + 1}
            projectId={projectId}
            aspectRatio={project.aspectRatio}
            nextScene={scenes[selectedIndex + 1]}
            productionLayout
            storyboardReferencesPending={
              !!shot &&
              (!set ||
                shot.matchedAtSetId !== set.id ||
                !!shot.unavailableIds.length)
            }
            storyboardScript={
              shot
                ? (props) => (
                    <StoryboardScriptField
                      {...props}
                      members={set?.members ?? []}
                      selectedIds={shot.selectedIds}
                      onAdd={async (assetId) => {
                        await saveReferences([...shot.selectedIds, assetId]);
                      }}
                    />
                  )
                : undefined
            }
            storyboardAssetSlot={
              shot && (
                <StoryboardShotAssets
                  shot={shot}
                  assetSet={set}
                  busy={storyboard.mutation.isPending}
                  matching={
                    pendingStoryboardChange?.action === "match" &&
                    pendingStoryboardChange.sceneId === selected.id
                  }
                  openIntake={() => {
                    setIntake(true);
                    document
                      .getElementById("storyboard-intake")
                      ?.scrollIntoView({ block: "start" });
                  }}
                  onSave={saveReferences}
                  onMatch={() =>
                    set &&
                    storyboard.mutation.mutate({
                      action: "match",
                      assetSetId: set.id,
                      sceneId: selected.id,
                    })
                  }
                />
              )
            }
            videoControls={
              <section
                aria-label="分镜视频生成"
                className="border-border bg-card space-y-4 border-t pt-5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="mr-auto flex items-center gap-2 font-semibold">
                    <Clapperboard
                      aria-hidden="true"
                      className="text-primary size-4"
                    />
                    生成与查看
                  </h3>
                  <label className="flex items-center gap-2 text-sm">
                    目标秒数
                    <input
                      aria-label="目标秒数"
                      type="number"
                      min={1}
                      max={60}
                      key={selected.duration}
                      defaultValue={selected.duration}
                      disabled={isGenerating || batch}
                      className="bg-background border-border min-h-11 w-20 rounded-md border px-2 py-1"
                      onBlur={(event) => {
                        const duration = Math.min(
                          60,
                          Math.max(
                            1,
                            Math.round(
                              Number(event.currentTarget.value) ||
                                selected.duration
                            )
                          )
                        );
                        event.currentTarget.value = String(duration);
                        if (duration !== selected.duration)
                          editor.updateSceneMutation.mutate({
                            sceneId: selected.id,
                            data: { duration },
                          });
                      }}
                    />
                  </label>
                </div>
                {shot && (
                  <div className="space-y-1">
                    <label className="flex flex-wrap items-center gap-2 text-sm">
                      视频画面来源
                      <select
                        className="bg-background border-border min-h-11 max-w-full rounded-md border px-2"
                        value={videoInput}
                        disabled={
                          isGenerating || batch || storyboard.mutation.isPending
                        }
                        onChange={(event) =>
                          storyboard.mutation.mutate({
                            action: "video-input",
                            sceneId: selected.id,
                            mode: event.target.value,
                          })
                        }
                      >
                        <option value="image-to-video">本镜首帧图</option>
                        <option
                          value="previous-tail"
                          disabled={
                            !canContinue && videoInput !== "previous-tail"
                          }
                        >
                          接上一镜尾帧
                        </option>
                        <option value="asset-references">
                          用资产参考图直接生成
                        </option>
                      </select>
                    </label>
                    {storyboard.mutation.isPending &&
                    (storyboard.mutation.variables as { action?: string })
                      ?.action === "video-input" ? (
                      <p
                        role="status"
                        className="text-muted-foreground text-sm"
                      >
                        正在保存画面来源…
                      </p>
                    ) : videoInput === "asset-references" ? (
                      <p className="text-muted-foreground text-sm">
                        选择 Muse
                        视频。模型根据已匹配的资产图和分镜描述构图。即梦视频请使用视频画板。
                      </p>
                    ) : videoInput === "previous-tail" ? (
                      <p className="text-muted-foreground text-sm">
                        使用上一镜实际最后一帧起画，适合同场连续动作。
                      </p>
                    ) : null}
                  </div>
                )}
                {shot && (
                  <ProductionPromptPreflight
                    key={selected.id}
                    projectId={projectId}
                    sceneId={selected.id}
                    configId={videoConfig}
                    revision={`${editor.projectUpdatedAt}:${storyboard.query.dataUpdatedAt}`}
                    busy={
                      storyboard.mutation.isPending ||
                      editor.updateSceneMutation.isPending
                    }
                    onChoose={choose}
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    className={`${styles.action} min-h-11`}
                    disabled={
                      Boolean(currentBlock) ||
                      isGenerating ||
                      batch ||
                      (!!shot && !videoConfig) ||
                      videoSaving
                    }
                    onClick={() => submit(selected)}
                  >
                    {isGenerating ? (
                      <Loader2 aria-hidden="true" className="animate-spin" />
                    ) : (
                      <Video aria-hidden="true" />
                    )}
                    {isGenerating
                      ? "正在生成本镜视频…"
                      : videoReady
                        ? "重新生成本镜视频"
                        : selected.videoStatus === "FAILED"
                          ? "重试生成本镜视频"
                          : "生成本镜视频"}
                  </Button>
                  {videoReady && !inEdit && (
                    <Button
                      variant="outline"
                      className="min-h-11"
                      disabled={adoption.isPending}
                      onClick={() =>
                        adoption.mutate({
                          id: selected.id,
                          videoUrl: selected.videoUrl!,
                        })
                      }
                    >
                      {adoption.isPending
                        ? "正在加入视频编辑…"
                        : "加入视频编辑"}
                    </Button>
                  )}
                  {inEdit && (
                    <Link
                      className="text-primary text-sm underline"
                      href={`${editingHref}?scene=${encodeURIComponent(selected.id)}`}
                    >
                      已加入 · 打开视频编辑
                    </Link>
                  )}
                </div>
                {!isGenerating &&
                  (currentBlock || videoSaving || (!!shot && !videoConfig)) && (
                    <p role="status" className="text-muted-foreground text-sm">
                      <span>
                        {currentBlock ||
                          (videoSaving
                            ? "正在保存本镜设置，保存后可生成视频。"
                            : "请在视频设置中选择模型。")}
                      </span>
                      {storyboardBlock && storyboard.query.isError && (
                        <button
                          type="button"
                          className="text-primary ml-2 underline"
                          onClick={() => void storyboard.query.refetch()}
                        >
                          重新读取分镜
                        </button>
                      )}
                      {currentBlock === "请先生成本镜首帧" && (
                        <a
                          className="text-primary ml-2 underline"
                          href="#storyboard-first-frame"
                        >
                          打开首帧工具
                        </a>
                      )}
                      {currentBlock === "请先匹配本镜资产" && (
                        <a
                          className="text-primary ml-2 underline"
                          href="#storyboard-references"
                        >
                          查看参考素材
                        </a>
                      )}
                    </p>
                  )}
                {selected.videoStatus === "FAILED" && !isGenerating && (
                  <p role="alert" className="text-destructive text-sm">
                    视频生成失败，可调整设置后重试。
                  </p>
                )}
                {adoption.error && adoption.variables?.id === selected.id && (
                  <p role="alert" className="text-destructive text-sm">
                    {adoption.error.message}
                  </p>
                )}
                {selected.videoUrl && (
                  <div className="space-y-2">
                    <p className="text-muted-foreground text-sm">
                      {videoReady ? "本镜视频预览" : "上一版视频预览"}
                    </p>
                    <video
                      aria-label={
                        videoReady ? "本镜视频预览" : "上一版视频预览"
                      }
                      src={selected.videoUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className="mx-auto max-h-[54vh] w-full rounded-lg bg-black"
                    />
                  </div>
                )}
              </section>
            }
            selectedImageConfig={imageConfig}
            onImageConfigChange={setImageConfig}
            onOpenMultiImageDialog={() => setMultiImage(true)}
            onUpdateScene={(sceneId, data) =>
              editor.updateSceneMutation.mutate({ sceneId, data })
            }
            onGenerateImage={(sceneId, scene, count) => {
              void anchor.ensureAnchors().then((ok) => {
                if (ok)
                  generation.generateImageMutation.mutate({
                    sceneId,
                    scene,
                    count,
                    imageConfigId: imageConfig,
                  });
              });
            }}
            onIterateImage={(sceneId, scene, note) =>
              generation.generateImageMutation.mutate({
                sceneId,
                scene,
                note,
                iterate: true,
                imageConfigId: imageConfig,
              })
            }
            isGeneratingImage={generation.generateImageMutation.isPending}
            projectCharacters={project.characters}
            onCharacterRoleChange={(sceneId, orderedIds) =>
              editor.updateSceneMutation.mutate({
                sceneId,
                data: { selectedCharacterIds: orderedIds },
              })
            }
          />
        </div>
      ) : (
        <p className="text-muted-foreground px-6 py-8">
          先导入分镜，或前往分镜脚本生成短剧脚本。
        </p>
      )}
      {multiImage && (
        <MultiGenerateDialog
          category="IMAGE"
          isOpen
          onClose={() => setMultiImage(false)}
          onGenerate={async (configs, mode) => {
            setMultiImage(false);
            if (await anchor.ensureAnchors())
              await multi.handleGenerateImages(configs, mode);
          }}
        />
      )}
      {projectDialogs}
    </main>
  );
}
