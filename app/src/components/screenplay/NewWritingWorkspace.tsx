"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  WritingSnapshot,
  WritingAuthorSnapshot,
} from "@/lib/screenplay/types";
import { upgradeWritingRequirements } from "@/lib/screenplay/story-requirements";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { writingTagSelectionError } from "@/lib/screenplay/tags";
import {
  screenplayDirectionBrief,
  type ScreenplayDirection,
} from "@/lib/screenplay/research";
import { WritingResearch } from "./WritingResearch";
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
        settings: {
          ...defaultWritingSettings(),
          specification: {
            medium: "short_drama" as const,
            episodeCount: 12,
            targetEpisodeSeconds: 60,
          },
          wordsPerUnit: 600,
          technique: "motion_comic" as const,
          primaryConflictTag: null,
        },
        operationId: "",
      }
  );
  const { title, settings } = draft;
  const tagError = writingTagSelectionError(
    settings.tags,
    settings.primaryConflictTag || undefined
  );
  const [error, setError] = useState("");
  const [adoptionMessage, setAdoptionMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [productionOpen, setProductionOpen] = useState(false);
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
  function adopt(direction: ScreenplayDirection) {
    const requirements = [
      settings.requirements.trim(),
      screenplayDirectionBrief(direction),
    ].join("\n\n");
    if (requirements.length > 20000) {
      setAdoptionMessage("采用建议会超过字数上限，请先缩短故事需求。");
      return false;
    }
    change({
      ...draft,
      title: title.trim() ? title : direction.title,
      settings: { ...settings, requirements },
      operationId: "",
    });
    setAdoptionMessage(
      `已将《${direction.title}》带入故事需求，可以继续编辑并创建写作草稿。`
    );
    return true;
  }
  const create = async () => {
    if (saving || !settings.requirements.trim() || tagError) return;
    const next = {
      ...draft,
      settings: {
        ...upgradeWritingRequirements(settings),
        primaryConflictTag: settings.primaryConflictTag || undefined,
      },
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
      try {
        sessionStorage.removeItem(`${draftKey}:research`);
      } catch {
        // 会话存储不可用时直接打开工作区。
      }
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
        <WritingSettingsForm
          quickStart
          titleField={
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
          }
          productionOpen={productionOpen}
          onProductionToggle={setProductionOpen}
          autoSelectModel
          value={settings}
          onChange={(value) => change({ ...draft, settings: value })}
          authors={authors.data ?? []}
          onManageAuthors={() => setShowAuthors(true)}
          disabled={saving}
          research={
            <>
              <WritingResearch
                storageKey={`${draftKey}:research`}
                requirements={settings.requirements}
                disabled={saving}
                onAdopt={adopt}
              />
              {adoptionMessage && (
                <p role="status" className="text-sm">
                  {adoptionMessage}
                </p>
              )}
            </>
          }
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
            disabled={saving || !settings.requirements.trim() || !!tagError}
            pending={saving}
            pendingLabel="创建写作草稿中…"
            onClick={() => void create()}
          >
            {project ? "创建并关联剧本" : "创建写作草稿"}
          </WritingActionButton>
        </div>
        {!!settings.requirements.trim() && tagError && (
          <p className="text-muted-foreground text-sm" role="status">
            {tagError}。可在体裁标签中选择或套用模板。
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          创建后可以补充资料、分析需求并确认故事需求基准。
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
