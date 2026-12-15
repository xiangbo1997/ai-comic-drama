"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readTimedStoryboardFile } from "@/lib/timed-storyboard-file";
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

const fieldClass =
  "border-border bg-background w-full min-w-0 rounded-md border px-2 py-2 text-sm";
const errorClass = "text-destructive break-words text-sm";
type PickedFile = { name: string; document: TimedDocument };

export function StoryboardIntake({
  workspace,
  visible,
  setVisible,
}: {
  workspace: VideoStoryboard;
  visible: boolean;
  setVisible: (visible: boolean) => void;
}) {
  const [episode, setEpisode] = useState("");
  const [file, setFile] = useState<PickedFile>();
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const [pendingAction, setPendingAction] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const episodes =
    file?.document.boards.map((board) => ({
      id: board.episodeId,
      title: board.title,
    })) ?? [];
  const busy = workspace.mutation.isPending || reading || pendingAction;
  const canImport = episodes.length > 0;
  const total = workspace.query.data?.shots.length ?? 0;
  const [importPreview, setImportPreview] =
    useState<ProjectStoryboardContext["importPreview"]>();
  const previewSelection = `${episode}/${file?.name ?? ""}`;
  const [previewedSelection, setPreviewedSelection] = useState("");
  const preview =
    previewedSelection === previewSelection ? importPreview : undefined;
  const send = async () => {
    if (!file) return;
    setPendingAction(true);
    setError("");
    setNotice("");
    try {
      const result = await workspace.mutation.mutateAsync({
        action: "import",
        source: { kind: "file", document: file.document },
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
          ? `已从文件导入 ${result.imported} 镜。`
          : "这些分镜已导入。"
      );
    } catch (cause) {
      setImportPreview(undefined);
      setError(cause instanceof Error ? cause.message : "操作失败，请重试");
    } finally {
      setPendingAction(false);
    }
  };
  return (
    <section className="border-border border-b" aria-label="分镜文件导入">
      <button
        type="button"
        className="text-primary inline-flex min-h-11 max-w-full items-center gap-2 px-4 text-left text-sm font-medium hover:underline sm:px-6 lg:px-8"
        aria-expanded={visible}
        onClick={() => setVisible(!visible)}
      >
        <Upload aria-hidden="true" className="size-4 shrink-0" />
        <span className="break-words">
          导入分镜文件{total ? ` · ${total} 镜` : ""}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`size-4 shrink-0 ${visible ? "rotate-180" : ""}`}
        />
      </button>
      {visible && (
        <div className="mx-auto grid max-h-[52dvh] max-w-[1680px] gap-4 overflow-y-auto px-4 pb-4 sm:px-6 lg:px-8">
          <fieldset className="min-w-0 space-y-2">
            <legend className="mb-1 text-sm font-semibold">导入时间分镜</legend>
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
                setFile(undefined);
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
                  <p>新版影响现有镜头。可新建视频画板后导入这份分镜文件。</p>
                )}
              </div>
            )}
            <Button
              size="sm"
              disabled={busy || !canImport || !!preview?.protectedCount}
              onClick={() => void send()}
            >
              {reading
                ? "读取分镜文件中…"
                : pendingAction
                  ? preview
                    ? "导入所选分镜中…"
                    : "读取导入差异中…"
                  : preview
                    ? "确认导入分镜"
                    : "预览导入差异"}
            </Button>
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
  onMatch,
}: {
  shot: ProjectStoryboardShot;
  assetSet: ProjectStoryboardContext["assetSet"];
  busy: boolean;
  matching?: boolean;
  onSave: (ids: string[]) => Promise<unknown>;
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
            : "当前片段没有保存参考素材。"}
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
      ) : null}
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
