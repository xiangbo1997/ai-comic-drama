"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  readTimedStoryboardFile,
  type TimedStoryboardSource,
} from "@/lib/timed-storyboard-file";
import type { TimedDocument } from "@/lib/timed-storyboard";
import {
  storyboardShotReferences,
  type ProjectStoryboardContext,
  type ProjectStoryboardShot,
} from "@/lib/video-storyboard";

async function request<T>(url: string, input?: unknown): Promise<T> {
  const response = await fetch(
    url,
    input === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }
  );
  const result = await response.json().catch(() => null);
  if (!response.ok || !result)
    throw new Error(result?.error || "操作失败，请重试");
  return result;
}

function endpoint(projectId: string) {
  return `/api/projects/${encodeURIComponent(projectId)}/storyboard-import`;
}

export function useVideoStoryboard(projectId: string, onImport: () => void) {
  const queryClient = useQueryClient();
  const queryKey = ["video-storyboard", projectId];
  const query = useQuery({
    queryKey,
    queryFn: () => request<ProjectStoryboardContext>(endpoint(projectId)),
  });
  const mutation = useMutation({
    mutationFn: (input: unknown) =>
      request<ProjectStoryboardContext>(endpoint(projectId), input),
    onSuccess: async (result) => {
      queryClient.setQueryData(queryKey, result);
      onImport();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["scene-asset-bindings"] }),
        queryClient.invalidateQueries({
          queryKey: ["project-asset-context", projectId],
        }),
      ]);
    },
  });
  return { query, mutation };
}
type VideoStoryboard = ReturnType<typeof useVideoStoryboard>;
type SourceLink = { scope: string; version: number; episodeId: string };

const fieldClass =
  "border-border bg-background w-full min-w-0 rounded-md border px-2 py-2 text-sm";
const errorClass = "text-destructive break-words text-sm";
type PickedFile = { name: string; document: TimedDocument };

export function StoryboardIntake({
  workspace,
  visible,
  setVisible,
  suggestedAssetSet,
  sourceLink,
}: {
  workspace: VideoStoryboard;
  visible: boolean;
  setVisible: (visible: boolean) => void;
  suggestedAssetSet?: string;
  sourceLink?: SourceLink;
}) {
  const [method, setMethod] = useState<"internal" | "file">("internal");
  const [selection, setSelection] = useState<string>();
  const [episode, setEpisode] = useState(sourceLink?.episodeId ?? "");
  const [file, setFile] = useState<PickedFile>();
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const [pack, setPack] = useState<string>();
  const [pendingAction, setPendingAction] = useState<"import" | "match">();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const sources = useQuery({
    queryKey: ["timed-storyboard-sources"],
    queryFn: () =>
      request<{ items: TimedStoryboardSource[] }>(
        "/api/timed-storyboard/sources"
      ),
    enabled: visible,
  });
  const linked = useQuery({
    queryKey: [
      "timed-storyboard-source",
      sourceLink?.scope,
      sourceLink?.version,
    ],
    enabled: visible && !!sourceLink,
    queryFn: () =>
      request<TimedStoryboardSource>(
        `/api/timed-storyboard/sources?${new URLSearchParams({
          scope: sourceLink!.scope,
          version: String(sourceLink!.version),
        })}`
      ),
  });
  const packs = useQuery({
    queryKey: ["video-asset-sets"],
    queryFn: () =>
      request<{ data: { id: string; name: string; projectTitle: string }[] }>(
        "/api/assets/sets"
      ),
    enabled: visible,
  });
  const savedSet = workspace.query.data?.assetSet;
  const packId = pack ?? suggestedAssetSet ?? savedSet?.id ?? "";
  const summaries = sources.data?.items ?? [];
  const sourceKey = (source: TimedStoryboardSource) =>
    `${source.scope}/${source.version}`;
  const options =
    linked.data &&
    !summaries.some((summary) => sourceKey(summary) === sourceKey(linked.data!))
      ? [linked.data, ...summaries]
      : summaries;
  const sourceId = selection ?? (linked.data ? sourceKey(linked.data) : "");
  const internal = options.find((item) => sourceKey(item) === sourceId);
  const episodes =
    method === "internal"
      ? internal?.episodes
      : file?.document.boards.map((board) => ({
          id: board.episodeId,
          title: board.title,
        }));
  const busy = workspace.mutation.isPending || reading || !!pendingAction;
  const canImport = !!episodes?.length;
  const canMatch = packs.data?.data.some((item) => item.id === packId);
  const total = workspace.query.data?.shots.length ?? 0;
  const matched =
    workspace.query.data?.shots.filter((shot) => shot.selectedIds.length)
      .length ?? 0;
  const unavailable =
    workspace.query.data?.shots.reduce(
      (count, shot) => count + shot.unavailableIds.length,
      0
    ) ?? 0;
  const [importPreview, setImportPreview] =
    useState<ProjectStoryboardContext["importPreview"]>();
  const previewSelection = `${method}/${sourceId}/${episode}/${file?.name ?? ""}`;
  const [previewedSelection, setPreviewedSelection] = useState("");
  const preview =
    previewedSelection === previewSelection ? importPreview : undefined;
  const send = async (action: "import" | "match") => {
    setPendingAction(action);
    setError("");
    setNotice("");
    try {
      if (action === "match") {
        const result = await workspace.mutation.mutateAsync({
          action,
          assetSetId: packId,
        });
        const count = result.shots.filter(
          (shot) => shot.selectedIds.length
        ).length;
        setNotice(
          result.shots.length
            ? `已关联「${result.assetSet?.name}」，已匹配 ${count} / ${result.shots.length} 镜。`
            : `已关联「${result.assetSet?.name}」。导入分镜后可匹配资产。`
        );
      } else {
        const source =
          method === "internal" && internal
            ? {
                kind: "internal",
                scope: internal.scope,
                version: internal.version,
              }
            : { kind: "file", document: file?.document };
        const result = await workspace.mutation.mutateAsync({
          action,
          source,
          ...(preview ? { token: preview.token } : { preview: true }),
          ...(episode ? { episodeIds: [episode] } : {}),
        });
        if (result.importPreview) {
          setImportPreview(result.importPreview);
          setPreviewedSelection(previewSelection);
          return;
        }
        setImportPreview(undefined);
        setNotice(
          result.imported
            ? `已导入 ${result.imported} 镜，请匹配资产后开始制作。`
            : "这些分镜已在项目中。"
        );
      }
    } catch (cause) {
      setImportPreview(undefined);
      setError(cause instanceof Error ? cause.message : "操作失败，请重试");
    } finally {
      setPendingAction(undefined);
    }
  };
  return (
    <section className="border-border border-b" aria-label="分镜与资产">
      <button
        type="button"
        className="text-primary inline-flex min-h-11 max-w-full items-center gap-2 px-4 text-left text-sm font-medium hover:underline sm:px-6 lg:px-8"
        aria-expanded={visible}
        onClick={() => setVisible(!visible)}
      >
        <Link2 aria-hidden="true" className="size-4 shrink-0" />
        <span className="break-words">
          分镜与资产{total ? ` · ${total} 镜` : ""}
          {savedSet ? ` · ${savedSet.name}` : ""}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`size-4 shrink-0 ${visible ? "rotate-180" : ""}`}
        />
      </button>
      {visible && (
        <div className="mx-auto grid max-h-[52dvh] max-w-[1680px] gap-4 overflow-y-auto px-4 pb-4 sm:px-6 md:grid-cols-2 lg:px-8">
          <fieldset className="min-w-0 space-y-2">
            <legend className="mb-1 text-sm font-semibold">导入时间分镜</legend>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={method === "internal" ? "secondary" : "outline"}
                disabled={busy}
                onClick={() => {
                  setMethod("internal");
                  setEpisode("");
                }}
              >
                关联内部分镜
              </Button>
              <Button
                type="button"
                size="sm"
                variant={method === "file" ? "secondary" : "outline"}
                disabled={busy}
                onClick={() => {
                  setMethod("file");
                  setEpisode("");
                }}
              >
                导入文件
              </Button>
            </div>
            {method === "internal" ? (
              <>
                <select
                  aria-label="内部分镜"
                  className={fieldClass}
                  disabled={busy || sources.isPending}
                  value={sourceId}
                  onChange={(event) => {
                    setSelection(event.target.value);
                    setEpisode("");
                  }}
                >
                  <option value="">
                    {sources.isPending ? "读取已保存分镜…" : "选择已保存的分镜"}
                  </option>
                  {options.map((source) => (
                    <option key={sourceKey(source)} value={sourceKey(source)}>
                      {source.title} · v{source.version} ·{" "}
                      {source.episodes.length} 集
                    </option>
                  ))}
                </select>
                {sources.isError ? (
                  <button
                    type="button"
                    className="text-primary text-sm underline"
                    onClick={() => void sources.refetch()}
                  >
                    读取失败，重新读取
                  </button>
                ) : (
                  !sources.isPending &&
                  !options.length && (
                    <Link
                      className="text-primary text-sm underline"
                      href="/storyboards"
                    >
                      暂无内部分镜，去时间分镜保存
                    </Link>
                  )
                )}
                {linked.isError && (
                  <p className={errorClass}>
                    关联版本不可用，请选择已保存的分镜。
                  </p>
                )}
              </>
            ) : (
              <>
                <input
                  type="file"
                  aria-label="分镜文件"
                  accept=".json,.zip"
                  className={fieldClass}
                  disabled={busy}
                  onChange={async (event) => {
                    const input = event.currentTarget;
                    const selected = input.files?.[0];
                    if (!selected) return;
                    setReading(true);
                    setFileError("");
                    setImportPreview(undefined);
                    try {
                      setFile({
                        name: selected.name,
                        document: await readTimedStoryboardFile(selected),
                      });
                      setEpisode("");
                    } catch (cause) {
                      input.value = "";
                      setFileError(
                        cause instanceof Error ? cause.message : "无法读取文件"
                      );
                    } finally {
                      setReading(false);
                    }
                  }}
                />
                {file && (
                  <p className="text-muted-foreground truncate text-xs">
                    {file.name}
                  </p>
                )}
                {fileError && (
                  <p role="alert" className={errorClass}>
                    {fileError}
                  </p>
                )}
              </>
            )}
            {canImport && (
              <select
                aria-label="分镜集数"
                className={fieldClass}
                disabled={busy}
                value={episode}
                onChange={(event) => setEpisode(event.target.value)}
              >
                <option value="">全部集数</option>
                {episodes.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            )}
            {preview && (
              <div
                className="border-border space-y-1 rounded-md border p-2 text-xs"
                aria-label="导入差异"
              >
                <p>
                  新增 {preview.added} · 修改 {preview.changed} · 移除{" "}
                  {preview.removed} · 已有 {preview.retained}
                  {preview.reordered ? " · 镜序改变" : ""}
                </p>
                {preview.sourceAspects.some(
                  (aspect) => aspect !== preview.aspect
                ) && (
                  <p>
                    分镜画幅 {preview.sourceAspects.join("／")}
                    ，导入后使用项目画幅 {preview.aspect}。
                  </p>
                )}
                {preview.protectedCount > 0 && (
                  <p>
                    新版影响现有镜头。请从时间分镜创建独立制作草稿，现有项目可以继续编辑。
                  </p>
                )}
              </div>
            )}
            <Button
              size="sm"
              disabled={busy || !canImport || !!preview?.protectedCount}
              onClick={() => void send("import")}
            >
              {reading
                ? "读取分镜文件中…"
                : pendingAction === "import"
                  ? preview
                    ? "导入所选分镜中…"
                    : "读取导入差异中…"
                  : preview
                    ? "确认导入分镜"
                    : "预览导入差异"}
            </Button>
          </fieldset>
          <fieldset className="min-w-0 space-y-2">
            <legend className="mb-1 text-sm font-semibold">关联资产套装</legend>
            <select
              aria-label="资产套装"
              className={fieldClass}
              disabled={busy || packs.isPending}
              value={packId}
              onChange={(event) => setPack(event.target.value)}
            >
              <option value="">
                {packs.isPending ? "读取套装…" : "选择资产库套装"}
              </option>
              {packs.data?.data.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.projectTitle}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              disabled={busy || !canMatch}
              onClick={() => void send("match")}
            >
              {pendingAction === "match"
                ? "匹配分镜资产中…"
                : total
                  ? "关联套装并匹配全部分镜"
                  : "关联套装"}
            </Button>
            {packs.isError ? (
              <button
                type="button"
                className="text-primary block text-sm underline"
                onClick={() => void packs.refetch()}
              >
                读取失败，重新读取
              </button>
            ) : (
              !packs.isPending &&
              !packs.data?.data.length && (
                <Link
                  className="text-primary block text-sm underline"
                  href="/asset-creation"
                >
                  暂无套装，去角色创建入库
                </Link>
              )
            )}
            {!!total && (
              <p className="text-muted-foreground text-xs">
                已匹配 {matched} / {total} 镜。
                {unavailable
                  ? `有 ${unavailable} 项引用需在资产库补图或完成审核，然后重新匹配。`
                  : ""}
              </p>
            )}
            {savedSet && (
              <p className="text-muted-foreground text-xs">
                参考图通过用途审核后，可生成分镜图并导出动态漫。
              </p>
            )}
          </fieldset>
          {error && (
            <p role="alert" className={errorClass + " md:col-span-2"}>
              {error}
            </p>
          )}
          {notice && (
            <p
              role="status"
              className="text-muted-foreground text-sm md:col-span-2"
            >
              {notice}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export function StoryboardShotAssets({
  shot,
  assetSet,
  busy,
  matching = false,
  onSave,
  openIntake,
  onMatch,
}: {
  shot: ProjectStoryboardShot;
  assetSet: ProjectStoryboardContext["assetSet"];
  busy: boolean;
  matching?: boolean;
  onSave: (ids: string[]) => Promise<unknown>;
  openIntake: () => void;
  onMatch?: () => void;
}) {
  const [choice, setChoice] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const refs = storyboardShotReferences(
    assetSet?.members ?? [],
    shot.selectedIds
  );
  const [sourceType, sourceId, unitKey] = shot.source?.scope.split(":") ?? [];
  const sourceHref =
    shot.source && sourceId
      ? `/storyboards?${new URLSearchParams({
          [sourceType === "standalone" ? "board" : sourceType]: sourceId,
          version: String(shot.source.version),
          ...(unitKey ? { unitKey } : {}),
        })}`
      : undefined;
  const speaker = assetSet?.members.find(
    (member) =>
      member.name === shot.speaker &&
      member.kind === "character" &&
      shot.selectedIds.includes(member.assetId)
  );
  const send = async (ids: string[]) => {
    setPending(true);
    setError("");
    setSaved(false);
    try {
      await onSave(ids);
      setChoice("");
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存引用失败，请重试");
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="min-w-0 space-y-3" aria-label="分镜脚本资产引用">
      <p className="text-muted-foreground text-xs break-words">
        {shot.episodeTitle} · {shot.shotId}
        {sourceHref && (
          <Link href={sourceHref} className="text-primary ml-2 underline">
            查看分镜来源
          </Link>
        )}
      </p>
      {refs.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {refs.map((ref) => (
            <li
              key={ref.assetId}
              className="bg-secondary text-secondary-foreground flex min-w-0 items-center rounded-md pl-2 text-sm"
            >
              <span className="break-all">
                {ref.label}
                {shot.unavailableIds.includes(ref.assetId)
                  ? "（待备图或审核）"
                  : ""}
              </span>
              <button
                type="button"
                aria-label={`移除引用 ${ref.name}`}
                className="min-h-9 min-w-8 px-2"
                disabled={busy || pending}
                onClick={() =>
                  void send(shot.selectedIds.filter((id) => id !== ref.assetId))
                }
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">
          {assetSet
            ? "暂无参考素材。匹配本镜资产，或在下方选择要添加的资产。"
            : "关联资产套装后，才可添加本镜参考素材。"}
        </p>
      )}
      {speaker?.voiceName && (
        <p className="text-primary text-xs break-words">
          @{speaker.name}的音色 · {speaker.voiceName}
        </p>
      )}
      {shot.matchIssues?.map((issue) => (
        <p key={issue} className="text-muted-foreground text-xs">
          {issue}
        </p>
      ))}
      {assetSet ? (
        <div className="flex flex-wrap items-center gap-2">
          {onMatch && (
            <Button
              className="min-h-10"
              size="sm"
              variant="outline"
              disabled={busy || pending}
              onClick={onMatch}
            >
              {matching ? "正在匹配本镜资产…" : "匹配本镜资产"}
            </Button>
          )}
          <select
            aria-label="选择要添加的资产"
            className={fieldClass + " min-h-10 sm:max-w-56"}
            value={choice}
            disabled={busy || pending}
            onChange={(event) => setChoice(event.target.value)}
          >
            <option value="">选择要添加的资产</option>
            {assetSet.members
              .filter((member) => !shot.selectedIds.includes(member.assetId))
              .map((member) => (
                <option key={member.assetId} value={member.assetId}>
                  {member.name} ·{" "}
                  {
                    { character: "角色", location: "场景", prop: "道具" }[
                      member.kind
                    ]
                  }
                </option>
              ))}
          </select>
          <Button
            className="min-h-10"
            size="sm"
            variant="outline"
            disabled={!choice || busy || pending}
            onClick={() => void send([...shot.selectedIds, choice])}
          >
            {pending ? "保存资产引用中…" : "添加 @资产"}
          </Button>
        </div>
      ) : (
        <button
          type="button"
          className="text-primary text-sm underline"
          onClick={openIntake}
        >
          关联资产套装后可添加 @引用
        </button>
      )}
      {error && (
        <p role="alert" className={errorClass}>
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-muted-foreground text-xs">
          已保存本镜资产引用。
        </p>
      )}
    </div>
  );
}
