"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, FileInput, Loader2 } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { ASSET_LIBRARIES } from "@/lib/assets/library";
import {
  extractStoryboardAssets,
  extractTextStoryboardAssets,
  normalizeStoryboardAssetName,
  storyboardAssetRatio,
  StoryboardAssetCandidateZ,
  type StoryboardAssetCandidate,
} from "@/lib/assets/storyboard-intake";
import type { TimedDocument } from "@/lib/timed-storyboard";
import type { TimedStoryboardSource as Source } from "@/lib/timed-storyboard-file";
import type { AssetKind } from "@/lib/assets/types";
import { StoryboardAssetAnalysis } from "./StoryboardAssetAnalysis";
import { AssetCreationCandidates } from "./AssetCreationCandidates";
import { JimengAssetPrompts } from "./JimengAssetPrompts";
import { AssetsWorkspace } from "./AssetsWorkspace";
import {
  EpisodeReferenceBatch,
  type EpisodeReferenceAsset,
} from "./EpisodeReferenceBatch";
import {
  ASSET_INPUT,
  ASSET_PANEL,
  assetRequest,
  fetchAssetProjects,
  type AssetProject,
} from "./asset-api";

type Candidate = StoryboardAssetCandidate & {
  draftId: string;
  included: boolean;
};
type ReadResult = {
  source: string;
  candidates: StoryboardAssetCandidate[];
};
type Saved = {
  items: { id: string; kind: AssetKind; name: string; existing: boolean }[];
};
const SOURCES_URL = "/api/timed-storyboard/sources";

function readSavedSource(scope: string, version: string) {
  const params = new URLSearchParams({ scope, version });
  return assetRequest<Source & { document: TimedDocument }>(
    `${SOURCES_URL}?${params}`
  );
}

interface WorkspaceProps {
  userId: string;
  initialProjectId?: string;
  initialScope?: string;
  initialVersion?: string;
  initialEpisodeId?: string;
  initialKind?: string;
  initialAssetId?: string;
}

const resumeSchema = z.object({
  projectId: z.string(),
  scope: z.string(),
  version: z.string().optional(),
  episodeId: z.string(),
  kind: z.string().optional(),
  assetId: z.string().optional(),
  source: z.string().max(200),
  mode: z.enum(["internal", "file"]),
  operationId: z.uuid(),
  importHandled: z.boolean().optional(),
  references: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        kind: z.enum(["character", "location", "prop"]),
      })
    )
    .optional(),
  drafts: z.array(
    StoryboardAssetCandidateZ.extend({
      name: z.string().max(120),
      description: z.string().max(4500),
      draftId: z.uuid(),
      included: z.boolean(),
    })
  ),
});
type WorkspaceProgress = z.infer<typeof resumeSchema>;

function readProgress(key: string) {
  try {
    return (
      resumeSchema.safeParse(JSON.parse(sessionStorage.getItem(key) ?? "null"))
        .data ?? null
    );
  } catch {
    return null;
  }
}

export function AssetCreationWorkspace(props: WorkspaceProps) {
  const storageKey = `asset-creation:${props.userId}`;
  const [recent, setRecent] = useState<WorkspaceProgress | null>();
  useEffect(() => {
    const task = window.setTimeout(
      () => setRecent(readProgress(storageKey)),
      0
    );
    return () => window.clearTimeout(task);
  }, [storageKey]);
  if (recent === undefined)
    return (
      <p className="container mx-auto px-4 py-6" role="status">
        正在读取创作进度…
      </p>
    );

  const progress =
    recent &&
    (props.initialProjectId === undefined ||
      props.initialProjectId === recent.projectId) &&
    (props.initialScope === undefined || props.initialScope === recent.scope) &&
    (props.initialVersion === undefined ||
      props.initialVersion === recent.version) &&
    (props.initialScope === undefined
      ? props.initialEpisodeId === undefined ||
        props.initialEpisodeId === recent.episodeId
      : (props.initialEpisodeId ?? "") === recent.episodeId)
      ? recent
      : undefined;
  return (
    <AssetCreationEditor
      {...props}
      progress={progress}
      storageKey={storageKey}
    />
  );
}

function AssetCreationEditor({
  initialProjectId,
  initialScope,
  initialVersion,
  initialEpisodeId,
  initialKind,
  initialAssetId,
  progress,
  storageKey,
}: WorkspaceProps & { progress?: WorkspaceProgress; storageKey: string }) {
  const client = useQueryClient();
  const [projectId, setProjectId] = useState(
    initialProjectId ?? progress?.projectId ?? ""
  );
  const [projectTitleDraft, setProjectTitleDraft] = useState<string>();
  const [createdProject, setCreatedProject] = useState<AssetProject>();
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [scope, setScope] = useState(initialScope ?? progress?.scope ?? "");
  const [version, setVersion] = useState(initialVersion ?? progress?.version);
  const [episodeId, setEpisodeId] = useState(
    initialEpisodeId ?? progress?.episodeId ?? ""
  );
  const [mode, setMode] = useState<"internal" | "file">(
    progress?.mode ?? "internal"
  );
  const [localFile, setLocalFile] = useState<File>();
  const [drafts, setDrafts] = useState<Candidate[]>(progress?.drafts ?? []);
  const [source, setSource] = useState(progress?.source ?? "");
  const [error, setError] = useState("");
  const [assetEditing, setAssetEditing] = useState(false);
  const [referenceSubmitting, setReferenceSubmitting] = useState(false);
  const [references, setReferences] = useState<EpisodeReferenceAsset[]>(
    progress?.references ?? []
  );
  const [projectNotice, setProjectNotice] = useState("");
  const [importHandled, setImportHandled] = useState(
    progress?.importHandled ?? false
  );
  const [importOpen, setImportOpen] = useState(
    () =>
      !!progress?.drafts.length || (!!initialScope && !progress?.importHandled)
  );
  const [discardImport, setDiscardImport] = useState(false);
  const hasDrafts = drafts.length > 0;
  const saveOperation = useRef(progress?.operationId ?? crypto.randomUUID());
  const workspacePath = useRef(window.location.pathname);
  const [assetLocation, setAssetLocation] = useState({
    kind: initialKind ?? progress?.kind,
    id: initialAssetId ?? (initialKind ? undefined : progress?.assetId),
  });

  const projects = useQuery({
    queryKey: ["asset-projects"],
    queryFn: fetchAssetProjects,
  });
  const sources = useQuery({
    queryKey: ["timed-storyboard-sources"],
    queryFn: () => assetRequest<{ items: Source[] }>(SOURCES_URL),
    enabled: mode === "internal" && (importOpen || !!scope),
    retry: false,
  });
  const selectedSource = sources.data?.items.find(
    (item) => item.scope === scope
  );
  const prefillLinkedName =
    showProjectForm &&
    !projectId &&
    mode === "internal" &&
    !!initialScope &&
    !!scope &&
    !!version &&
    !!episodeId;
  const selectedVersionMatches = selectedSource?.version === Number(version);
  const linkedSource = useQuery({
    queryKey: ["timed-storyboard-source", scope, version],
    queryFn: () => readSavedSource(scope, version ?? ""),
    enabled: prefillLinkedName && !sources.isPending && !selectedVersionMatches,
    retry: false,
  });
  const namingSource = selectedVersionMatches
    ? selectedSource
    : linkedSource.data;
  const episodeTitle = prefillLinkedName
    ? namingSource?.episodes.find(({ id }) => id === episodeId)?.title.trim()
    : undefined;
  const seriesTitle = scope.startsWith("writing:")
    ? namingSource?.title.trim()
    : undefined;
  const suggestedProjectTitle =
    episodeTitle && seriesTitle && seriesTitle !== episodeTitle
      ? `${seriesTitle} · ${episodeTitle}`
      : (episodeTitle ?? "");
  const projectTitle = projectTitleDraft ?? suggestedProjectTitle.slice(0, 120);
  const project =
    projects.data?.find(({ id }) => id === projectId) ??
    (createdProject?.id === projectId ? createdProject : undefined);
  const keepLocation = (
    id: string,
    sourceReference = { scope, version, episodeId }
  ) => {
    const url = new URL(window.location.href);
    if (url.pathname !== workspacePath.current) return;
    if (id) url.searchParams.set("projectId", id);
    else url.searchParams.delete("projectId");
    if (id !== projectId) {
      url.searchParams.delete("assetId");
      url.searchParams.delete("kind");
    }
    for (const key of ["scope", "version", "episodeId"] as const) {
      const value = sourceReference[key];
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.replaceState(null, "", url);
  };
  const selectProject = (id: string) => {
    if (id === projectId) return;
    if (assetEditing || referenceSubmitting || (projectId && hasDrafts)) {
      setProjectNotice(
        assetEditing || referenceSubmitting
          ? "请先完成操作，或保存、放弃当前资产修改。"
          : "请先保存或放弃待保存的导入，再切换项目。"
      );
      return;
    }
    setProjectNotice("");
    if (projectId) {
      selectSource({ scope: "", version: undefined, episodeId: "" }, id);
      setImportOpen(false);
      setImportHandled(false);
      setMode("internal");
      setLocalFile(undefined);
      setError("");
      identify.reset();
      save.reset();
    } else {
      keepLocation(id);
    }
    setAssetLocation({ kind: undefined, id: undefined });
    setProjectId(id);
    setShowProjectForm(false);
    setProjectTitleDraft(undefined);
  };
  const createProject = useMutation({
    mutationFn: () =>
      assetRequest<AssetProject>("/api/projects", {
        title: projectTitle.trim(),
        aspectRatio: "9:16",
      }),
    onSuccess: (created) => {
      setCreatedProject(created);
      selectProject(created.id);
      void client.invalidateQueries({ queryKey: ["asset-projects"] });
    },
  });
  const identify = useMutation({
    mutationFn: async (): Promise<ReadResult> => {
      if (mode === "file" && localFile) {
        if (/\.(txt|md)$/i.test(localFile.name)) {
          if (localFile.size > 2 * 1024 * 1024)
            throw new Error("TXT 或 Markdown 分镜需小于 2 MB。");
          const decoder = new TextDecoder("utf-8", { fatal: true });
          const bytes = await localFile.arrayBuffer();
          let text: string;
          try {
            text = decoder.decode(bytes);
          } catch {
            throw new Error("请将分镜另存为 UTF-8 后重新选择文件。");
          }
          return {
            source: localFile.name,
            candidates: extractTextStoryboardAssets(text),
          };
        }
        const { readTimedStoryboardFile } =
          await import("@/lib/timed-storyboard-file");
        const board = await readTimedStoryboardFile(localFile);
        return {
          source: localFile.name,
          candidates: extractStoryboardAssets(board.boards),
        };
      }
      const resolvedVersion = version ?? selectedSource?.version?.toString();
      if (!resolvedVersion)
        throw new Error("无法确认分镜版本，请重新选择已保存的分镜。");
      const selected = await readSavedSource(scope, resolvedVersion);
      const boards = episodeId
        ? selected.document.boards.filter(
            (board) => board.episodeId === episodeId
          )
        : selected.document.boards;
      if (!boards.length)
        throw new Error("所选分镜里没有相应剧集，请重新选择范围。");
      setVersion(String(selected.version));
      keepLocation(projectId, {
        scope,
        version: String(selected.version),
        episodeId,
      });
      return {
        source: `${selected.title} · 分镜第 ${selected.version} 版${episodeId ? ` · ${boards[0].title}` : ""}`,
        candidates: extractStoryboardAssets(boards),
      };
    },
    onSuccess: ({ source, candidates }) => {
      setSource(source.slice(0, 200));
      setDrafts(
        candidates.map((candidate) => ({
          ...candidate,
          draftId: crypto.randomUUID(),
          included: true,
        }))
      );
      saveOperation.current = crypto.randomUUID();
      save.reset();
      if (!candidates.length)
        setError(
          "未识别到资产。请检查分镜中的场景、人物及道具字段，或手动补充。"
        );
    },
  });
  const selectedDrafts = drafts.filter(({ included }) => included);
  const save = useMutation({
    mutationFn: async () => {
      const candidates = selectedDrafts.map(
        ({ draftId: _draftId, included: _included, ...candidate }) => candidate
      );
      const valid = candidates.map((candidate) =>
        StoryboardAssetCandidateZ.safeParse(candidate)
      );
      if (valid.some((item) => !item.success))
        throw new Error("请检查所选资产名称和设定长度。");
      if (candidates.length > 200)
        throw new Error("本次最多保存 200 项，请取消部分勾选后分批保存。");
      const result = await assetRequest<Saved>(
        "/api/assets/storyboard-intake",
        {
          projectId,
          source,
          operationId: saveOperation.current,
          candidates,
        }
      );
      const textProps = new Set(
        candidates
          .filter(
            ({ kind, displayText }) => kind === "prop" && displayText?.trim()
          )
          .map(({ name }) => normalizeStoryboardAssetName(name))
      );
      return {
        ...result,
        displayProps: result.items.filter(
          ({ kind, name, existing }) =>
            kind === "prop" &&
            !existing &&
            textProps.has(normalizeStoryboardAssetName(name))
        ),
      };
    },
    onSuccess: (result) => {
      setReferences(
        result.items.map(({ id, name, kind }) => ({ id, name, kind }))
      );
      setDrafts([]);
      setSource("");
      setLocalFile(undefined);
      setImportOpen(false);
      setImportHandled(true);
      setProjectNotice("");
      void client.invalidateQueries({ queryKey: ["assets"] });
    },
  });
  const resetImport = () => {
    setSource("");
    setDrafts([]);
    setLocalFile(undefined);
    setError("");
    setDiscardImport(false);
    identify.reset();
    save.reset();
    saveOperation.current = crypto.randomUUID();
  };
  const busy =
    identify.isPending ||
    save.isPending ||
    createProject.isPending ||
    referenceSubmitting;
  useEffect(() => {
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({
          projectId,
          scope,
          version,
          episodeId,
          mode,
          importHandled,
          references,
          kind: assetLocation.kind,
          assetId: assetLocation.id,
          source: save.isSuccess ? "" : source,
          drafts: save.isSuccess ? [] : drafts,
          operationId: saveOperation.current,
        } satisfies WorkspaceProgress)
      );
    } catch {
      // 浏览器存储不可用时，已提交的资产与任务仍由项目接口读取。
    }
  }, [
    storageKey,
    projectId,
    scope,
    version,
    episodeId,
    mode,
    importHandled,
    references,
    assetLocation,
    source,
    drafts,
    save.isSuccess,
  ]);
  const selectSource = (
    reference: {
      scope: string;
      version: string | undefined;
      episodeId: string;
    },
    targetProjectId = projectId
  ) => {
    setReferences([]);
    setScope(reference.scope);
    setVersion(reference.version);
    setEpisodeId(reference.episodeId);
    keepLocation(targetProjectId, reference);
  };
  const updateCandidate = (id: string, update: Partial<Candidate>) => {
    setDrafts((items) =>
      items.map((draft) =>
        draft.draftId === id ? { ...draft, ...update } : draft
      )
    );
    save.reset();
  };
  const addCandidate = (kind: AssetKind) => {
    setDrafts((items) => [
      ...items,
      {
        draftId: crypto.randomUUID(),
        included: true,
        kind,
        name: "",
        description: "",
        aspectRatio: storyboardAssetRatio(kind, ""),
        occurrences: [],
      },
    ]);
  };
  const missingProject =
    !project && !!projectId && !projects.isPending && !projects.isError;
  const duplicateNames = selectedDrafts.map(
    ({ kind, name }) => `${kind}:${normalizeStoryboardAssetName(name)}`
  );
  const invalidDraft =
    selectedDrafts.some(({ name }) => !name.trim()) ||
    new Set(duplicateNames).size !== duplicateNames.length;
  return (
    <main className="container mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold sm:text-2xl">剧集资产创作</h1>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/assets">总资产库</Link>
        </Button>
      </header>
      <div className="border-border bg-card flex flex-wrap items-end gap-3 rounded-xl border p-3">
        <section className="min-w-0" aria-label="归属项目">
          <fieldset disabled={busy} className="flex flex-wrap items-end gap-2">
            <label className="block min-w-0 flex-1 space-y-1 text-sm sm:min-w-48">
              <span>制作项目</span>
              <select
                className={ASSET_INPUT}
                value={projectId}
                onChange={(event) => selectProject(event.target.value)}
              >
                <option value="">
                  {projects.isPending ? "正在读取项目…" : "请选择项目"}
                </option>
                {projectId && !project && (
                  <option value={projectId}>链接的项目</option>
                )}
                {createdProject &&
                  !projects.data?.some(
                    ({ id }) => id === createdProject.id
                  ) && (
                    <option value={createdProject.id}>
                      {createdProject.title}
                    </option>
                  )}
                {projects.data?.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (assetEditing || (projectId && hasDrafts)) {
                  setProjectNotice(
                    assetEditing
                      ? "请先完成操作，或保存、放弃当前资产修改。"
                      : "请先保存或放弃待保存的导入，再切换项目。"
                  );
                  return;
                }
                setShowProjectForm((open) => !open);
              }}
            >
              新建项目
            </Button>
            {showProjectForm && (
              <form
                className="w-full space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (
                    projectTitle.trim() &&
                    !busy &&
                    !assetEditing &&
                    !(projectId && hasDrafts)
                  )
                    createProject.mutate();
                }}
              >
                <label className="block space-y-1 text-sm">
                  <span>项目名称</span>
                  <input
                    className={ASSET_INPUT}
                    required
                    value={projectTitle}
                    maxLength={120}
                    onChange={(event) =>
                      setProjectTitleDraft(event.target.value)
                    }
                  />
                </label>
                {prefillLinkedName &&
                  projectTitleDraft === undefined &&
                  (sources.isPending || linkedSource.isFetching) && (
                    <p role="status" className="text-muted-foreground text-xs">
                      正在读取分镜名称…
                    </p>
                  )}
                <Button
                  type="submit"
                  disabled={
                    !projectTitle.trim() ||
                    busy ||
                    assetEditing ||
                    (!!projectId && hasDrafts)
                  }
                >
                  {createProject.isPending && (
                    <Loader2 className="animate-spin" size={16} />
                  )}
                  {createProject.isPending ? "正在创建项目…" : "创建并选择项目"}
                </Button>
              </form>
            )}
          </fieldset>
          {projectNotice && (assetEditing || hasDrafts) && (
            <p role="alert" className="text-destructive mt-2 text-sm">
              {projectNotice}
            </p>
          )}
          {(projects.error || createProject.error || missingProject) && (
            <p role="alert" className="text-destructive text-sm">
              {projects.error?.message ??
                createProject.error?.message ??
                "无法读取链接的项目，请在这里重新选择。"}
            </p>
          )}
        </section>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            variant={project ? "outline" : "secondary"}
            type="button"
            disabled={busy}
            aria-expanded={importOpen}
            aria-controls="asset-import"
            onClick={() => setImportOpen((open) => !open)}
          >
            <FileInput size={16} />
            {hasDrafts
              ? `核对导入（${selectedDrafts.length} 项待保存）`
              : "从分镜导入"}
            <ChevronDown
              size={14}
              className={importOpen ? "rotate-180" : undefined}
            />
          </Button>
          {scope && (
            <span className="text-muted-foreground min-w-0 text-xs break-words">
              {selectedSource?.title ?? "已关联分镜"}
              {version ? ` · 第 ${version} 版` : ""}
            </span>
          )}
        </div>
      </div>
      <div id="asset-import" hidden={!importOpen} className="space-y-3">
        <section
          className={`${ASSET_PANEL} space-y-3`}
          aria-labelledby="asset-source-heading"
        >
          <h2 id="asset-source-heading" className="text-lg font-semibold">
            分镜来源
          </h2>
          <fieldset disabled={busy || hasDrafts} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                aria-pressed={mode === "internal"}
                variant={mode === "internal" ? "secondary" : "outline"}
                onClick={() => {
                  if (mode !== "internal") setReferences([]);
                  setMode("internal");
                }}
              >
                关联内部分镜
              </Button>
              <Button
                type="button"
                aria-pressed={mode === "file"}
                variant={mode === "file" ? "secondary" : "outline"}
                onClick={() => {
                  if (mode !== "file") setReferences([]);
                  setMode("file");
                }}
              >
                导入分镜文件
              </Button>
            </div>
            {mode === "internal" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1 text-sm">
                  <span>分镜作品</span>
                  <select
                    className={ASSET_INPUT}
                    value={scope}
                    onChange={(event) =>
                      selectSource({
                        scope: event.target.value,
                        version: undefined,
                        episodeId: "",
                      })
                    }
                  >
                    <option value="">
                      {sources.isPending
                        ? "正在读取分镜…"
                        : "请选择已保存的分镜"}
                    </option>
                    {scope && !selectedSource && (
                      <option value={scope}>链接的分镜</option>
                    )}
                    {sources.data?.items.map((item) => (
                      <option key={item.scope} value={item.scope}>
                        {item.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-sm">
                  <span>集数范围</span>
                  <select
                    className={ASSET_INPUT}
                    disabled={!scope}
                    value={episodeId}
                    onChange={(event) =>
                      selectSource({
                        scope,
                        version,
                        episodeId: event.target.value,
                      })
                    }
                  >
                    <option value="">全部已保存集数</option>
                    {episodeId &&
                      !selectedSource?.episodes.some(
                        ({ id }) => id === episodeId
                      ) && (
                        <option value={episodeId}>
                          已链接的第 {episodeId} 集
                        </option>
                      )}
                    {selectedSource?.episodes.map(({ id, title }) => (
                      <option key={id} value={id}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : (
              <label className="block space-y-1 text-sm">
                <span>分镜文件（ZIP、JSON、TXT 或 Markdown）</span>
                <input
                  type="file"
                  className={ASSET_INPUT}
                  accept=".zip,.json,.txt,.md"
                  onChange={(event) => {
                    setReferences([]);
                    setLocalFile(event.target.files?.[0]);
                  }}
                />
              </label>
            )}
            <StoryboardAssetAnalysis
              key={JSON.stringify([
                projectId,
                mode,
                scope,
                version ?? selectedSource?.version,
                episodeId,
                localFile?.name,
              ])}
              projectId={projectId}
              enabled={importOpen}
              blocked={busy || hasDrafts}
              onBatchSubmitting={setReferenceSubmitting}
              source={
                mode === "internal" &&
                scope &&
                (version || selectedSource?.version)
                  ? {
                      scope,
                      version: Number(version ?? selectedSource?.version),
                      episodeId: episodeId || undefined,
                    }
                  : undefined
              }
              file={mode === "file" ? localFile : undefined}
            />
            <Button
              variant="ghost"
              disabled={
                busy ||
                (mode === "internal"
                  ? !scope || (!version && !selectedSource)
                  : !localFile)
              }
              onClick={() => {
                setError("");
                identify.mutate();
              }}
            >
              {identify.isPending && (
                <Loader2 className="animate-spin" size={16} />
              )}
              {identify.isPending ? "正在按规则识别…" : "按规则识别"}
            </Button>
          </fieldset>
          {mode === "internal" && sources.error && (
            <p role="alert" className="text-destructive text-sm">
              {sources.error.message}{" "}
              <button
                type="button"
                className="underline"
                onClick={() => void sources.refetch()}
              >
                重新读取
              </button>
            </p>
          )}
          {mode === "internal" &&
            sources.data?.items.length === 0 &&
            !scope && (
              <p className="text-muted-foreground text-sm">
                没有已保存的分镜。
                <Link className="underline" href="/storyboards">
                  前往分镜工作台
                </Link>
              </p>
            )}
          {hasDrafts && (
            <p className="text-muted-foreground text-sm">
              保存或放弃待保存的资产后，可以重新选择分镜。
            </p>
          )}
          {(error || identify.error) && (
            <p role="alert" className="text-destructive text-sm">
              {error || identify.error?.message}
            </p>
          )}
        </section>
        {source && (
          <section
            className={`${ASSET_PANEL} space-y-4`}
            aria-labelledby="review-assets-heading"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2
                  id="review-assets-heading"
                  className="text-lg font-semibold"
                >
                  核对待创建资产
                </h2>
                <p className="text-muted-foreground text-sm break-words">
                  {source}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => addCandidate("character")}
                >
                  补充资产
                </Button>
                {hasDrafts && (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setDiscardImport(true)}
                  >
                    放弃导入
                  </Button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                disabled={
                  busy || !project || !selectedDrafts.length || invalidDraft
                }
                aria-busy={save.isPending || undefined}
                onClick={() => save.mutate()}
              >
                {save.isPending && (
                  <Loader2 className="animate-spin" size={16} />
                )}
                {save.isPending
                  ? "正在保存剧内资产…"
                  : `保存 ${selectedDrafts.length} 项剧内资产`}
              </Button>
              {!project && (
                <p className="text-muted-foreground text-sm">
                  选择归属项目后即可保存。
                </p>
              )}
              {invalidDraft && (
                <p className="text-muted-foreground text-sm">
                  请补全已勾选资产的名称并合并同名项。
                </p>
              )}
            </div>
            {save.error && (
              <p role="alert" className="text-destructive text-sm">
                {save.error.message}
              </p>
            )}
            <JimengAssetPrompts assets={selectedDrafts} />
            {selectedDrafts.some(({ kind }) => kind === "character") && (
              <p className="text-muted-foreground text-xs">
                需要识别同一人物的多套服装、神兽或族群时，请使用「识别分镜资产」。
              </p>
            )}
            {discardImport && (
              <div className="border-border flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
                <p>放弃后，本次识别和编辑的内容将清空。</p>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => {
                    resetImport();
                    setProjectNotice("");
                  }}
                >
                  确认放弃导入
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setDiscardImport(false)}
                >
                  继续核对
                </Button>
              </div>
            )}
            <AssetCreationCandidates
              candidates={drafts}
              disabled={busy}
              onChange={updateCandidate}
            />
          </section>
        )}
      </div>
      {save.data && (
        <div className="space-y-2">
          <p role="status" className="text-sm">
            已保存 {save.data.items.filter((item) => !item.existing).length}{" "}
            项新资产，
            {save.data.items.filter((item) => item.existing).length}{" "}
            项沿用本剧已有资产。
          </p>
          {save.data.displayProps.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {save.data.displayProps.map(({ id, name }) => {
                const params = new URLSearchParams({
                  projectId,
                  kind: "prop",
                  assetId: id,
                });
                if (mode === "internal" && scope) {
                  params.set("scope", scope);
                  if (version) params.set("version", version);
                  if (episodeId) params.set("episodeId", episodeId);
                }
                return (
                  <Button key={id} size="sm" variant="outline" asChild>
                    <a href={`?${params}`}>为{name}制作参考图</a>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      )}
      {project && !!references.length && (
        <EpisodeReferenceBatch
          key={references.map(({ id }) => id).join("/")}
          projectId={project.id}
          source={
            mode === "internal" && scope && version
              ? {
                  scope,
                  version: Number(version),
                  episodeId: episodeId || undefined,
                }
              : undefined
          }
          assets={references}
          onSubmitting={setReferenceSubmitting}
        />
      )}
      {project && (
        <AssetsWorkspace
          key={project.id}
          projectWorkspace={project}
          creationWorkspace
          onCreationEditingChange={setAssetEditing}
          storyboard={
            mode === "internal" && scope
              ? {
                  scope,
                  version: version ? Number(version) : selectedSource?.version,
                  episodeId: episodeId || undefined,
                }
              : undefined
          }
          initialKind={
            ASSET_LIBRARIES.find(({ kind }) => kind === assetLocation.kind)
              ?.kind ?? "character"
          }
          initialAssetId={assetLocation.id}
          onCreationLocationChange={(kind, id) =>
            setAssetLocation({ kind, id })
          }
        />
      )}
      {!project && !importOpen && (
        <p className="text-muted-foreground py-8 text-center text-sm">
          选择或新建一个制作项目，开始准备角色、场景和道具。
        </p>
      )}
    </main>
  );
}
