"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  WritingSnapshot,
  WritingAuthorSnapshot,
} from "@/lib/screenplay/types";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { WritingSettingsForm } from "./WritingSettingsForm";
import { WritingAuthors } from "./WritingAuthors";
import { WritingActionButton } from "./WritingActionButton";
import {
  writingRequest,
  WRITING_BUTTON,
  WRITING_PRIMARY,
  WRITING_INPUT,
} from "./writing-api";
import { readWritingDraft, storeWritingDraft } from "./writing-draft-storage";

const subscribeToHydration = () => () => {};
const browserReady = () => true;
const serverReady = () => false;

type WritingProject = { id: string; title: string };

export function NewWritingWorkspace({
  accountId,
  project,
}: {
  accountId: string;
  project?: WritingProject;
}) {
  const ready = useSyncExternalStore(
    subscribeToHydration,
    browserReady,
    serverReady
  );
  if (!ready)
    return (
      <p role="status" className="px-4 py-6">
        正在恢复草稿…
      </p>
    );
  return <NewWritingForm accountId={accountId} project={project} />;
}

function NewWritingForm({
  accountId,
  project,
}: {
  accountId: string;
  project?: WritingProject;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const draftKey = `screenplay:new:${accountId}${project ? `:${project.id}` : ""}`;
  const [draft, setDraft] = useState(
    () =>
      readWritingDraft(draftKey) ?? {
        title: project?.title.slice(0, 200) ?? "",
        settings: defaultWritingSettings(),
        operationId: "",
      }
  );
  const { title, settings } = draft;
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [showAuthors, setShowAuthors] = useState(false);
  const authors = useQuery({
    queryKey: ["writing-authors"],
    queryFn: () =>
      writingRequest<WritingAuthorSnapshot[]>("/api/writing-authors"),
    retry: false,
  });
  function change(next: typeof draft) {
    setDraft(next);
    storeWritingDraft(draftKey, next);
  }
  const create = async () => {
    if (saving || !settings.requirements.trim()) return;
    const next = {
      ...draft,
      operationId: draft.operationId || crypto.randomUUID(),
    };
    change(next);
    setSaving(true);
    setError("");
    try {
      const result = await writingRequest<WritingSnapshot>("/api/screenplays", {
        ...next,
        title: title.trim() || "未命名剧本",
        ...(project ? { projectId: project.id } : {}),
      });
      storeWritingDraft(draftKey, null);
      void queryClient.invalidateQueries({ queryKey: ["screenplays"] });
      router.replace(
        project
          ? `/screenplays?project=${encodeURIComponent(project.id)}`
          : `/screenplays/${result.id}`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "创建失败，请重试");
    } finally {
      setSaving(false);
    }
  };
  return (
    <main className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:px-6">
      <Link
        href="/screenplays"
        className="text-muted-foreground text-sm hover:underline"
      >
        返回剧本列表
      </Link>
      <h1 className="text-2xl font-semibold">新建剧本</h1>
      {project && (
        <p className="text-muted-foreground text-sm break-words">
          为「{project.title}」创建剧本
        </p>
      )}
      <section className="border-border bg-card space-y-6 rounded-2xl border p-5 sm:p-7">
        <label className="block text-sm">
          作品名称
          <input
            aria-label="作品名称"
            className={`${WRITING_INPUT} mt-2`}
            value={title}
            disabled={saving}
            onChange={(e) => change({ ...draft, title: e.target.value })}
            placeholder="给你的故事一个名字"
            maxLength={200}
          />
        </label>
        <WritingSettingsForm
          value={settings}
          onChange={(value) => change({ ...draft, settings: value })}
          authors={authors.data ?? []}
          onManageAuthors={() => setShowAuthors(true)}
          disabled={saving}
        />
        {authors.error && (
          <p className="text-destructive text-sm">
            作者库读取失败：{authors.error.message}
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            className={WRITING_BUTTON}
            disabled={saving}
            onClick={() => router.push("/screenplays")}
          >
            返回列表
          </button>
          <WritingActionButton
            className={WRITING_PRIMARY}
            disabled={saving || !settings.requirements.trim()}
            pending={saving}
            pendingLabel="创建写作草稿中…"
            onClick={() => void create()}
          >
            {project ? "创建并关联剧本" : "创建写作草稿"}
          </WritingActionButton>
        </div>
        <p className="text-muted-foreground text-xs">
          创建只保存需求。进入工作区后可导入参考资料、生成骨架或启动自动完稿。
        </p>
      </section>

      {showAuthors && (
        <WritingAuthors
          authors={authors.data ?? []}
          onClose={() => setShowAuthors(false)}
          onRefresh={() => authors.refetch()}
        />
      )}
    </main>
  );
}
