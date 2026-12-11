"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Plus, BookOpen, Loader2, ArrowRight } from "lucide-react";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import {
  writingRequest,
  specificationLabel,
  snapshotProgress,
  WRITING_BUTTON,
  WRITING_PRIMARY,
  WRITING_INPUT,
} from "./writing-api";

export function WritingList() {
  const [search, setSearch] = useState("");
  type ListItem = WritingSnapshot & {
    progress?: ReturnType<typeof snapshotProgress>;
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
            从故事需求到分集剧本，边写、边审、逐步完善。
          </p>
        </div>
        <Link
          href="/screenplays/new"
          className={`${WRITING_PRIMARY} inline-flex min-h-11 items-center gap-2`}
        >
          <Plus size={16} />
          新建剧本
        </Link>
      </header>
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
          <p className="mt-2 text-sm">写下一个点子，从完整骨架开始。</p>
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
              <Link
                href={`/screenplays/${workspace.id}`}
                key={workspace.id}
                className="border-border bg-card hover:border-primary/50 flex min-w-0 flex-col rounded-xl border p-5 transition"
              >
                <div className="flex items-start justify-between gap-3">
                  <h2 className="font-semibold break-words">
                    {workspace.title}
                  </h2>
                  <ArrowRight
                    className="text-muted-foreground shrink-0"
                    size={18}
                  />
                </div>
                <p className="text-muted-foreground mt-2 text-xs">
                  {specificationLabel(workspace.settings)}
                </p>
                <p className="mt-5 text-sm">
                  {p
                    ? `正文 ${p.scripts}/${p.total} · 已审 ${p.reviewed}/${p.total}`
                    : `已保存 ${workspace._count?.artifacts ?? 0} 个写作产物`}
                </p>
                <p className="text-muted-foreground mt-2 text-xs">
                  {workspace.status === "running"
                    ? "后台写作中"
                    : workspace.status === "needs_review"
                      ? "有待审阅内容"
                      : workspace.status === "completed"
                        ? "本次流程已完成"
                        : "草稿已保存"}{" "}
                  · {new Date(workspace.updatedAt).toLocaleString("zh-CN")}
                </p>
              </Link>
            );
          })}
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        写作、审稿和下载不会生成媒体。正式制作仍需在制片人中审阅角色、分镜和成片。
      </p>
    </div>
  );
}
