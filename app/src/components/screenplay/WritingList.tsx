"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  BookOpen,
  Loader2,
  ArrowRight,
  Trash2,
  Upload,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { readWritingScriptFile } from "@/lib/screenplay/script-file";
import { workNames } from "@/lib/same-name";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { WritingActionButton } from "./WritingActionButton";
import {
  writingRequest,
  writingUrl,
  specificationLabel,
  unitLabel,
  snapshotProgress,
  WRITING_BUTTON,
  WRITING_PRIMARY,
  WRITING_INPUT,
} from "./writing-api";

export function WritingList() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<{
    file: File;
    operationId: string;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [removing, setRemoving] = useState<{ id: string; title: string }>();
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState("");

  async function importScript(selection: NonNullable<typeof chosen>) {
    setChosen(selection);
    setImporting(true);
    setImportError("");
    try {
      const script = await readWritingScriptFile(selection.file);
      const result = await writingRequest<{ id: string }>(
        "/api/screenplays/import",
        {
          operationId: selection.operationId,
          script,
        }
      );
      void queryClient.invalidateQueries({ queryKey: ["screenplays"] });
      router.push(`/screenplays/${result.id}?stage=script`);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "剧本导入失败");
      setImporting(false);
    }
  }
  type ListItem = WritingSnapshot & {
    progress?: ReturnType<typeof snapshotProgress>;
    scriptStatus?: { label: string; saved: number };
    /** 停下来，有一处要作者看。 */
    waiting?: boolean;
    _count?: { artifacts: number; units: number };
  };
  const workspaces = useQuery({
    queryKey: ["screenplays"],
    queryFn: async () => {
      const data = await writingRequest<ListItem[] | { items: ListItem[] }>(
        "/api/screenplays"
      );
      return Array.isArray(data) ? data : data.items;
    },
    retry: false,
  });
  async function remove() {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError("");
    try {
      await writingRequest(writingUrl(removing.id), undefined, "DELETE");
      await queryClient.invalidateQueries({ queryKey: ["screenplays"] });
      setRemoving(undefined);
    } catch (error) {
      setRemoveError(
        error instanceof Error ? error.message : "没有删掉，请再试一次"
      );
    } finally {
      setRemoveBusy(false);
    }
  }
  const names = workNames(workspaces.data ?? []);
  const searchTerm = search.trim().toLocaleLowerCase();
  const matches = workspaces.data?.filter((workspace) =>
    workspace.title.toLocaleLowerCase().includes(searchTerm)
  );
  return (
    <div className="container mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="text-primary" size={25} />
            <h1 className="text-2xl font-bold">剧本撰写</h1>
          </div>
          <p className="text-muted-foreground mt-2 text-sm">
            说一句故事，导演帮你写成剧本。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label
            className={`${WRITING_BUTTON} focus-within:ring-primary inline-flex min-h-11 cursor-pointer items-center gap-2 focus-within:ring-2 ${importing ? "cursor-wait opacity-70" : ""}`}
          >
            {importing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Upload size={16} />
            )}
            {importing ? "正在导入剧本…" : "导入剧本文件"}
            <input
              type="file"
              className="sr-only"
              aria-label="导入剧本文件"
              accept=".json,.txt,.md,.docx"
              disabled={importing}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file)
                  void importScript({ file, operationId: crypto.randomUUID() });
              }}
            />
          </label>
          <Link
            href="/screenplays/new"
            className={`${WRITING_PRIMARY} inline-flex min-h-11 items-center gap-2`}
          >
            <Plus size={16} />
            新建剧本
          </Link>
        </div>
      </header>
      {importing && (
        <p role="status" className="text-sm break-words">
          正在读取并保存「{chosen?.file.name}」…
        </p>
      )}
      {importError && chosen && (
        <div className="space-y-2">
          <p role="alert" className="text-destructive text-sm break-words">
            「{chosen.file.name}」导入失败。{importError}
            。可以重试或选择另一份文件。
          </p>
          <button
            type="button"
            className={WRITING_BUTTON}
            onClick={() => void importScript(chosen)}
          >
            重试导入剧本
          </button>
        </div>
      )}
      {!!workspaces.data?.length && (
        <label className="block max-w-md text-sm">
          搜索作品
          <input
            type="search"
            className={`${WRITING_INPUT} mt-1 w-full`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="输入作品名称"
          />
        </label>
      )}
      {workspaces.isPending ? (
        <div className="text-muted-foreground flex items-center justify-center gap-2 p-12">
          <Loader2 size={18} className="animate-spin" />
          正在读取写作草稿…
        </div>
      ) : workspaces.error ? (
        <div role="alert" className="border-border rounded-xl border p-6">
          <p className="text-destructive">{workspaces.error.message}</p>
          <button
            className={`${WRITING_BUTTON} mt-3`}
            onClick={() => void workspaces.refetch()}
          >
            重新读取
          </button>
        </div>
      ) : !workspaces.data?.length ? (
        <div className="border-border text-muted-foreground rounded-2xl border border-dashed p-12 text-center">
          <BookOpen size={32} className="mx-auto mb-3 opacity-50" />
          <p>还没有写作作品。</p>
          <p className="mt-2 text-sm">写一句故事就能开始。</p>
        </div>
      ) : !matches?.length ? (
        <p
          role="status"
          className="text-muted-foreground py-8 text-center text-sm"
        >
          暂无匹配作品，请换个名称搜索。
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {matches.map((workspace) => {
            const p =
              workspace.progress ??
              (workspace.artifacts ? snapshotProgress(workspace) : null);
            return (
              <article
                key={workspace.id}
                aria-labelledby={`title-${workspace.id}`}
                className="border-border bg-card hover:border-primary/50 flex min-w-0 flex-col rounded-xl border p-5 transition"
              >
                <Link
                  href={`/screenplays/${workspace.id}${workspace.scriptStatus?.saved ? "?stage=script" : ""}`}
                  className="flex-1"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h2
                      id={`title-${workspace.id}`}
                      className="font-semibold break-words"
                    >
                      {names.get(workspace.id)}
                    </h2>
                    <ArrowRight
                      className="text-muted-foreground shrink-0"
                      size={18}
                    />
                  </div>
                  <p className="text-muted-foreground mt-2 text-xs">
                    {specificationLabel(workspace.settings)}
                  </p>
                  {workspace.origin === "creation_agent" && (
                    <p className="text-primary mt-2 text-xs">来自 Agent 创作</p>
                  )}
                  <p className="mt-5 text-sm">
                    {p
                      ? `已写好 ${p.scripts}/${p.total} ${unitLabel(workspace.settings)}`
                      : "还没开始写"}
                  </p>
                  {workspace.waiting && (
                    <p className="text-primary mt-2 text-sm font-medium">
                      写作停下了，等你看一眼
                    </p>
                  )}
                  <p className="text-muted-foreground mt-2 text-xs">
                    {workspace.status === "running" && "正在写 · "}
                    {new Date(workspace.updatedAt).toLocaleString("zh-CN")}
                  </p>
                </Link>
                <div className="mt-4 flex gap-2">
                  {p && p.scripts >= p.total && p.total > 0 ? (
                    workspace.settings.specification.medium ===
                      "short_drama" && (
                      <Link
                        href={`/screenplays/${workspace.id}/series`}
                        prefetch={false}
                        aria-describedby={`title-${workspace.id}`}
                        className={`${WRITING_BUTTON} inline-flex min-h-11 flex-1 items-center justify-center`}
                      >
                        做成视频
                      </Link>
                    )
                  ) : (
                    <Link
                      href={`/screenplays/${workspace.id}${workspace.scriptStatus?.saved ? "?stage=script" : ""}`}
                      aria-describedby={`title-${workspace.id}`}
                      className={`${WRITING_BUTTON} inline-flex min-h-11 flex-1 items-center justify-center`}
                    >
                      {workspace.status === "running"
                        ? "看进度"
                        : workspace.waiting
                          ? "去看看"
                          : "继续写"}
                    </Link>
                  )}
                  <button
                    type="button"
                    className={`${WRITING_BUTTON} ml-auto inline-flex min-h-11 items-center gap-2`}
                    aria-label={`删除《${names.get(workspace.id)}》`}
                    onClick={() => {
                      setRemoveError("");
                      setRemoving({
                        id: workspace.id,
                        title: names.get(workspace.id)!,
                      });
                    }}
                  >
                    <Trash2 size={16} aria-hidden />
                    删除
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <Dialog
        open={!!removing}
        onOpenChange={(open) => !open && !removeBusy && setRemoving(undefined)}
      >
        <DialogContent role="alertdialog">
          <DialogHeader>
            <DialogTitle>删除《{removing?.title}》？</DialogTitle>
            <DialogDescription>
              剧本会从列表里消失，在 Agent
              创作里也打不开这份剧本。已经做好的分镜、图片和视频还在。
            </DialogDescription>
          </DialogHeader>
          {removeError && (
            <p role="alert" className="text-destructive text-sm">
              {removeError}
            </p>
          )}
          <DialogFooter>
            <button
              type="button"
              className={`${WRITING_BUTTON} min-h-11`}
              disabled={removeBusy}
              onClick={() => setRemoving(undefined)}
            >
              不删
            </button>
            <WritingActionButton
              className="bg-destructive min-h-11 rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              pending={removeBusy}
              pendingLabel="正在删除…"
              onClick={() => void remove()}
            >
              删除剧本
            </WritingActionButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
