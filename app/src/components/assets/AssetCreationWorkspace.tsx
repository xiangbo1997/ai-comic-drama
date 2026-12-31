"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  extractStoryboardAssets,
  extractTextStoryboardAssets,
  normalizeStoryboardAssetName,
  StoryboardAssetCandidateZ,
  type StoryboardAssetCandidate,
} from "@/lib/assets/storyboard-intake";
import { ASSET_LIBRARIES } from "@/lib/assets/library";
import { SavedStoryboardPicker } from "./SavedStoryboardPicker";
import { StoryboardAssetAnalysis } from "./StoryboardAssetAnalysis";
import { AssetCreationCandidates } from "./AssetCreationCandidates";
import { JimengAssetPrompts } from "./JimengAssetPrompts";
import { AssetsWorkspace } from "./AssetsWorkspace";
import {
  EpisodeReferenceBatch,
  type EpisodeReferenceAsset,
} from "./EpisodeReferenceBatch";
import { ASSET_INPUT, ASSET_PANEL, assetRequest } from "./asset-api";

type Candidate = StoryboardAssetCandidate & {
  draftId: string;
  included: boolean;
};
type Saved = {
  items: (EpisodeReferenceAsset & { existing: boolean })[];
};

interface WorkspaceProps {
  userId: string;
  initialKind?: string;
  initialAssetId?: string;
  initialStoryboard?: string;
}

const progressSchema = z.object({
  source: z.string().max(200),
  operationId: z.uuid(),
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
type WorkspaceProgress = z.infer<typeof progressSchema>;

function readProgress(key: string) {
  try {
    return (
      progressSchema.safeParse(
        JSON.parse(sessionStorage.getItem(key) ?? "null")
      ).data ?? null
    );
  } catch {
    return null;
  }
}

export function AssetCreationWorkspace(props: WorkspaceProps) {
  const storageKey = `standalone-asset-creation:${props.userId}`;
  const [progress, setProgress] = useState<WorkspaceProgress | null>();
  useEffect(() => {
    const task = window.setTimeout(
      () => setProgress(readProgress(storageKey)),
      0
    );
    return () => window.clearTimeout(task);
  }, [storageKey]);
  if (progress === undefined)
    return (
      <p className="container mx-auto px-4 py-6" role="status">
        正在读取资产创作进度…
      </p>
    );

  return (
    <AssetCreationEditor
      {...props}
      progress={progress}
      storageKey={storageKey}
    />
  );
}

function AssetCreationEditor({
  initialKind,
  initialAssetId,
  initialStoryboard,
  progress,
  storageKey,
}: WorkspaceProps & {
  progress: WorkspaceProgress | null;
  storageKey: string;
}) {
  const client = useQueryClient();
  const [file, setFile] = useState<File>();
  const [drafts, setDrafts] = useState<Candidate[]>(progress?.drafts ?? []);
  const [source, setSource] = useState(progress?.source ?? "");
  const [references, setReferences] = useState(progress?.references ?? []);
  const [discardImport, setDiscardImport] = useState(false);
  const [referenceSubmitting, setReferenceSubmitting] = useState(false);
  const [analysisWaiting, setAnalysisWaiting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const saveOperation = useRef(progress?.operationId ?? crypto.randomUUID());
  const identify = useMutation({
    mutationFn: async (input: File) => {
      if (/\.(txt|md)$/i.test(input.name)) {
        if (input.size > 2 * 1024 * 1024)
          throw new Error("TXT 或 Markdown 分镜需小于 2 MB。");
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(
            await input.arrayBuffer()
          );
        } catch {
          throw new Error("请将分镜另存为 UTF-8 后重新选择文件。");
        }
        return extractTextStoryboardAssets(text);
      }
      const { readTimedStoryboardFile } =
        await import("@/lib/timed-storyboard-file");
      const board = await readTimedStoryboardFile(input);
      return extractStoryboardAssets(board.boards);
    },
    onSuccess: (candidates, input) => {
      setSource(input.name.slice(0, 200));
      setDrafts(
        candidates.map((candidate) => ({
          ...candidate,
          draftId: crypto.randomUUID(),
          included: true,
        }))
      );
      saveOperation.current = crypto.randomUUID();
      save.reset();
    },
  });
  const selectedDrafts = drafts.filter(({ included }) => included);
  const save = useMutation({
    mutationFn: async () => {
      const candidates = selectedDrafts.map(
        ({ draftId: _draftId, included: _included, ...candidate }) =>
          StoryboardAssetCandidateZ.parse(candidate)
      );
      if (candidates.length > 200)
        throw new Error("本次最多保存 200 项，请取消部分勾选后分批保存。");
      return assetRequest<Saved>("/api/assets/storyboard-intake", {
        source,
        operationId: saveOperation.current,
        candidates,
      });
    },
    onSuccess: (result) => {
      const included = new Set(selectedDrafts.map(({ draftId }) => draftId));
      const remaining = drafts.filter(({ draftId }) => !included.has(draftId));
      setReferences(
        result.items.map(({ id, name, kind }) => ({ id, name, kind }))
      );
      setDrafts(remaining);
      saveOperation.current = crypto.randomUUID();
      if (!remaining.length) {
        setSource("");
        setFile(undefined);
        if (fileInput.current) fileInput.current.value = "";
      }
      void client.invalidateQueries({ queryKey: ["assets"] });
    },
  });
  const busy = identify.isPending || save.isPending || referenceSubmitting;
  useEffect(() => {
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({
          source,
          drafts,
          references,
          operationId: saveOperation.current,
        } satisfies WorkspaceProgress)
      );
    } catch {
      // 已保存的资产和识别任务仍由服务端恢复。
    }
  }, [storageKey, source, drafts, references]);
  const keys = selectedDrafts.map(
    ({ kind, name }) => `${kind}:${normalizeStoryboardAssetName(name)}`
  );
  const invalidDraft =
    selectedDrafts.some(({ name }) => !name.trim()) ||
    new Set(keys).size !== keys.length;
  return (
    <main className="container mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold sm:text-2xl">资产制作</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href="/assets/import-script">导入剧本</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href="/assets">资产库</Link>
          </Button>
        </div>
      </header>
      <section
        className={`${ASSET_PANEL} space-y-3`}
        aria-labelledby="asset-import-heading"
      >
        <h2 id="asset-import-heading" className="text-lg font-semibold">
          导入分镜
        </h2>
        <SavedStoryboardPicker
          initial={initialStoryboard}
          disabled={busy || analysisWaiting || !!drafts.length}
          onFile={(next) => {
            setFile(next);
            setSource("");
            identify.reset();
            save.reset();
            if (fileInput.current) fileInput.current.value = "";
          }}
        />
        <div className="flex flex-wrap items-end gap-2">
          <label className="block min-w-0 flex-1 space-y-1 text-sm">
            <span>或上传分镜文件（ZIP、JSON、TXT 或 Markdown）</span>
            <input
              ref={fileInput}
              className={ASSET_INPUT}
              type="file"
              accept=".zip,.json,.txt,.md"
              disabled={busy || analysisWaiting || !!drafts.length}
              onChange={(event) => {
                setFile(event.target.files?.[0]);
                setSource("");
                identify.reset();
                save.reset();
              }}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!file || busy || analysisWaiting || !!drafts.length}
            aria-busy={identify.isPending || undefined}
            onClick={() => file && identify.mutate(file)}
          >
            {identify.isPending && (
              <Loader2 size={16} className="animate-spin" />
            )}
            {identify.isPending ? "正在按规则识别…" : "按规则识别资产"}
          </Button>
        </div>
        {identify.error && (
          <p role="alert" className="text-destructive text-sm">
            {identify.error.message}
          </p>
        )}
        {!!drafts.length && (
          <p className="text-muted-foreground text-sm">
            保存或放弃待保存的资产后，可以重新选择文件。
          </p>
        )}
        <StoryboardAssetAnalysis
          file={file}
          enabled
          blocked={busy || !!drafts.length}
          onBatchSubmitting={setReferenceSubmitting}
          onAnalysisWaiting={setAnalysisWaiting}
        />
      </section>
      {source && (
        <section
          className={`${ASSET_PANEL} space-y-4`}
          aria-labelledby="review-assets-heading"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="review-assets-heading" className="text-lg font-semibold">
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
                onClick={() => {
                  setDrafts((items) => [
                    ...items,
                    {
                      draftId: crypto.randomUUID(),
                      included: true,
                      kind: "character",
                      name: "",
                      description: "",
                      aspectRatio: "9:16",
                      occurrences: [],
                    },
                  ]);
                  save.reset();
                }}
              >
                补充资产
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setDiscardImport(true)}
              >
                放弃导入
              </Button>
            </div>
          </div>
          {!drafts.length && (
            <p role="status" className="text-sm">
              未识别到资产。可手动补充或使用模型识别。
            </p>
          )}
          {invalidDraft && (
            <p className="text-muted-foreground text-sm">
              请补全已勾选资产的名称并合并同名项。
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
                  setSource("");
                  setDrafts([]);
                  setDiscardImport(false);
                  save.reset();
                  saveOperation.current = crypto.randomUUID();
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
          <JimengAssetPrompts assets={selectedDrafts} />
          <AssetCreationCandidates
            candidates={drafts}
            disabled={busy}
            onChange={(id, update) => {
              setDrafts((items) =>
                items.map((draft) =>
                  draft.draftId === id ? { ...draft, ...update } : draft
                )
              );
              save.reset();
            }}
          />
          <Button
            disabled={
              busy || !selectedDrafts.length || invalidDraft || discardImport
            }
            aria-busy={save.isPending || undefined}
            onClick={() => save.mutate()}
          >
            {save.isPending && <Loader2 size={16} className="animate-spin" />}
            {save.isPending
              ? "正在保存资产…"
              : `保存 ${selectedDrafts.length} 项资产`}
          </Button>
          {save.error && (
            <p role="alert" className="text-destructive text-sm">
              {save.error.message}
            </p>
          )}
        </section>
      )}
      {save.data && (
        <p role="status" className="text-sm">
          已保存 {save.data.items.filter(({ existing }) => !existing).length}{" "}
          项新资产，
          {save.data.items.filter(({ existing }) => existing).length}{" "}
          项沿用已有资产。
        </p>
      )}
      {!!references.length && (
        <EpisodeReferenceBatch
          key={references.map(({ id }) => id).join("/")}
          assets={references}
          onSubmitting={setReferenceSubmitting}
        />
      )}
      <AssetsWorkspace
        creationWorkspace
        initialKind={
          ASSET_LIBRARIES.find(({ kind }) => kind === initialKind)?.kind ??
          "character"
        }
        initialAssetId={initialAssetId}
      />
    </main>
  );
}
