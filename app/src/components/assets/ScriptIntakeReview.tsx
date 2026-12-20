"use client";

import Link from "next/link";
import { projectAssetsHref } from "@/lib/assets/sets";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AssetDecisions } from "./AssetDecisions";
import {
  SCRIPT_INTAKE_URL,
  type ScriptIntakeAsset,
  type ScriptIntakeCandidate,
  type ScriptIntakeSaved,
  type ScriptIntakeTask,
} from "@/lib/assets/script-intake";
import {
  ASSET_INPUT,
  ASSET_LABEL,
  ASSET_PANEL,
  assetRequest,
} from "./asset-api";

interface Draft {
  selected?: boolean;
  name?: string;
  description?: string;
  reuse?: ScriptIntakeAsset;
  reuseMode?: boolean;
}
const kinds = ["character", "location", "prop"] as const;
const changeText = {
  added: "新增候选",
  changed: "原文有变化",
  unchanged: "原文相同",
};

export function ScriptIntakeReview({ task }: { task: ScriptIntakeTask }) {
  const client = useQueryClient();
  const projectId = task.workspaceProjectId;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const savedById = new Map(task.saved.map((item) => [item.candidateId, item]));
  const result = task.result!;
  const unsaved = result.candidates.filter(
    (candidate) => !savedById.has(candidate.id)
  );
  const selectable = unsaved.filter(
    ({ id }) => !drafts[id]?.reuseMode || drafts[id]?.reuse
  );
  const selected = selectable.filter(({ id }) => drafts[id]?.selected);
  const draftInvalid = selected.some(({ id }) => {
    const draft = drafts[id];
    return (
      !draft?.reuse &&
      (draft?.name?.trim() === "" || draft?.description?.trim() === "")
    );
  });
  const update = (id: string, patch: Draft) => {
    setDrafts((previous) => ({
      ...previous,
      [id]: { ...previous[id], ...patch },
    }));
  };
  const selectAll = () => {
    const next = selected.length !== selectable.length;
    setDrafts((previous) => {
      const updated = { ...previous };
      for (const { id } of selectable)
        updated[id] = { ...updated[id], selected: next };
      return updated;
    });
  };
  const save = async () => {
    setSaving(true);
    setSaveError("");
    setNotice("");
    try {
      const records = await assetRequest<ScriptIntakeSaved[]>(
        `${SCRIPT_INTAKE_URL}?action=save`,
        {
          taskId: task.id,
          items: selected.map((candidate) => {
            const draft = drafts[candidate.id];
            if (draft?.reuse)
              return {
                candidateId: candidate.id,
                action: "reuse",
                assetId: draft.reuse.id,
              };
            return {
              candidateId: candidate.id,
              action: "create",
              name: draft?.name ?? candidate.name,
              description: draft?.description ?? candidate.quote,
            };
          }),
        }
      );
      client.setQueryData<ScriptIntakeTask>(
        ["script-intake-task", task.id],
        (current) => (current ? { ...current, saved: records } : current)
      );
      void client.invalidateQueries({ queryKey: ["script-intake-history"] });
      void client.invalidateQueries({ queryKey: ["assets"] });
      setNotice(
        projectId
          ? `已保存 ${selected.length} 项，可回到剧内列表直接生成参考图。`
          : `已保存 ${selected.length} 项，可打开资产详情准备参考图。`
      );
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "保存未完成，当前修改已保留。"
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      id="script-intake-review"
      className={`${ASSET_PANEL} space-y-5`}
      aria-labelledby="review-heading"
    >
      <header className="space-y-2">
        <h2 id="review-heading" className="text-lg font-semibold">
          核对资产候选
        </h2>
        <p className="text-sm break-words">{task.label}</p>
        {result.comparedWith && (
          <div className="text-muted-foreground space-y-1 text-sm">
            <p>与上次分析「{result.comparedWith}」比较。</p>
            {!!result.removed?.length && (
              <p>
                本次未提取到：
                {result.removed
                  .map(({ kind, name }) => `${ASSET_LABEL[kind]}「${name}」`)
                  .join("、")}
                。可在资产库核对已有记录。
              </p>
            )}
          </div>
        )}
        {result.warnings.map((warning) => (
          <p
            key={warning}
            className="text-sm text-amber-600 dark:text-amber-400"
          >
            {warning}
          </p>
        ))}
        {!result.candidates.length && (
          <p className="text-muted-foreground text-sm">
            {result.decisions?.length
              ? "本次没有需要单独入库的资产。可展开提取依据，核对略过的内容。"
              : "没有提取到带原文依据的资产。可以检查所选集段或换一份剧本。"}
          </p>
        )}
      </header>
      <AssetDecisions decisions={result.decisions} />
      {!!unsaved.length && (
        <Button
          type="button"
          variant="outline"
          disabled={saving || !selectable.length}
          onClick={selectAll}
        >
          {selected.length > 0 && selected.length === selectable.length
            ? "取消全选"
            : "勾选全部待保存候选"}
        </Button>
      )}
      {kinds.map((kind) => {
        const candidates = result.candidates.filter(
          (candidate) => candidate.kind === kind
        );
        if (!candidates.length) return null;
        return (
          <section key={kind} className="space-y-2">
            <h3 className="text-sm font-semibold">
              {ASSET_LABEL[kind]} · {candidates.length} 项
            </h3>
            {candidates.map((candidate) => (
              <CandidateCard
                key={candidate.id}
                candidate={candidate}
                projectId={projectId}
                draft={drafts[candidate.id] ?? {}}
                saved={savedById.get(candidate.id)}
                disabled={saving}
                onChange={(patch) => update(candidate.id, patch)}
              />
            ))}
          </section>
        );
      })}
      {!!result.candidates.length && (
        <footer className="bg-card border-border sticky bottom-0 space-y-2 border-t py-3">
          {saveError && (
            <p role="alert" className="text-destructive text-sm">
              {saveError} 当前修改已保留，可重试保存。
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm">
              {notice}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {!!unsaved.length && (
              <Button
                disabled={saving || !selected.length || draftInvalid}
                onClick={() => void save()}
              >
                {saving && <Loader2 size={16} className="animate-spin" />}
                {saving
                  ? `正在保存 ${selected.length} 项…`
                  : `保存所选资产（${selected.length}）`}
              </Button>
            )}
            {task.saved.length > 0 && (
              <Link
                href={projectId ? projectAssetsHref(projectId) : "/assets"}
                className="text-primary text-sm underline underline-offset-4"
              >
                {projectId ? "回到剧内资产生成参考图" : "打开资产库"}
              </Link>
            )}
            {draftInvalid && (
              <p className="text-destructive text-sm">
                请补充所选资产的名称和设定。
              </p>
            )}
          </div>
        </footer>
      )}
    </section>
  );
}

function CandidateCard({
  candidate,
  projectId,
  draft,
  saved,
  disabled,
  onChange,
}: {
  candidate: ScriptIntakeCandidate;
  projectId?: string;
  draft: Draft;
  saved?: ScriptIntakeSaved;
  disabled: boolean;
  onChange: (patch: Draft) => void;
}) {
  const reuseMode = draft.reuseMode ?? false;
  const [search, setSearch] = useState(candidate.name);
  const [matches, setMatches] = useState<ScriptIntakeAsset[]>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const findAssets = async () => {
    setSearching(true);
    setSearchError("");
    try {
      const params = new URLSearchParams({
        view: "assets",
        kind: candidate.kind,
        query: search.trim(),
        ...(projectId ? { projectId } : {}),
      });
      setMatches(
        await assetRequest<ScriptIntakeAsset[]>(
          `${SCRIPT_INTAKE_URL}?${params}`
        )
      );
    } catch (error) {
      setSearchError(
        error instanceof Error ? error.message : "查询失败，请重试。"
      );
    } finally {
      setSearching(false);
    }
  };
  const options = matches ?? candidate.matches ?? [];
  return (
    <article className="border-border space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {saved ? (
          <p className="text-sm font-medium break-words">{candidate.name}</p>
        ) : (
          <label className="flex min-h-9 items-center gap-2 text-sm font-medium break-words">
            <input
              type="checkbox"
              checked={!!draft.selected}
              disabled={disabled || (reuseMode && !draft.reuse)}
              onChange={(event) => onChange({ selected: event.target.checked })}
            />
            {candidate.name}
          </label>
        )}
        {candidate.change && (
          <span className="text-muted-foreground text-xs">
            {changeText[candidate.change]}
          </span>
        )}
      </div>
      <details className="space-y-2">
        <summary className="text-muted-foreground cursor-pointer text-sm break-words">
          {candidate.evidence.map((evidence) => evidence.section).join("、")} ·
          查看原文
        </summary>
        <blockquote className="border-primary/40 border-l-2 pl-3 text-sm break-words whitespace-pre-wrap">
          {candidate.quote}
        </blockquote>
      </details>
      {saved ? (
        <p className="text-sm">
          {saved.action === "reuse"
            ? "已复用"
            : projectId
              ? "已保存到本剧"
              : "已入库"}{" "}
          ·{" "}
          <Link
            href={`${projectId ? projectAssetsHref(projectId) : "/assets"}?assetId=${encodeURIComponent(saved.id)}`}
            className="text-primary underline"
          >
            打开「{saved.name}」
          </Link>
        </p>
      ) : (
        <details className="space-y-3">
          <summary className="text-primary cursor-pointer text-sm">
            {draft.reuse
              ? `复用「${draft.reuse.name}」`
              : candidate.matches?.length
                ? "编辑设定或选择已有同名资产"
                : "编辑设定或复用已有资产"}
          </summary>
          <fieldset disabled={disabled} className="space-y-3">
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name={`action-${candidate.id}`}
                  checked={!reuseMode}
                  onChange={() => {
                    onChange({ reuseMode: false, reuse: undefined });
                  }}
                />{" "}
                新建资产
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name={`action-${candidate.id}`}
                  checked={reuseMode}
                  onChange={() => {
                    onChange({ reuseMode: true, selected: false });
                  }}
                />{" "}
                复用已有资产
              </label>
            </div>
            {reuseMode ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                  <input
                    aria-label="搜索已有资产"
                    className={ASSET_INPUT}
                    value={search}
                    maxLength={120}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={searching || !search.trim()}
                    onClick={() => void findAssets()}
                  >
                    {searching ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Search size={14} />
                    )}
                    {searching ? "正在搜索…" : "搜索已有资产"}
                  </Button>
                </div>
                {searchError && (
                  <p role="alert" className="text-destructive text-sm">
                    {searchError}
                  </p>
                )}
                {!options.length && (
                  <p className="text-muted-foreground text-sm">
                    当前没有匹配项。可换个名称搜索，或新建资产。
                  </p>
                )}
                {options.map((asset) => (
                  <label
                    key={asset.id}
                    className="flex items-center gap-2 text-sm"
                  >
                    <input
                      type="radio"
                      name={`reuse-${candidate.id}`}
                      checked={draft.reuse?.id === asset.id}
                      onChange={() =>
                        onChange({ reuse: asset, selected: true })
                      }
                    />
                    {asset.name}
                    <Link
                      href={`${projectId ? projectAssetsHref(projectId) : "/assets"}?assetId=${encodeURIComponent(asset.id)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-muted-foreground underline"
                    >
                      查看详情
                    </Link>
                  </label>
                ))}
              </div>
            ) : (
              <>
                <label className="block space-y-1 text-sm">
                  <span>资产名称</span>
                  <input
                    className={ASSET_INPUT}
                    value={draft.name ?? candidate.name}
                    maxLength={120}
                    onChange={(event) => onChange({ name: event.target.value })}
                  />
                </label>
                <label className="block space-y-1 text-sm">
                  <span>文字设定</span>
                  <textarea
                    className={`${ASSET_INPUT} min-h-20`}
                    value={draft.description ?? candidate.quote}
                    maxLength={3000}
                    onChange={(event) =>
                      onChange({ description: event.target.value })
                    }
                  />
                </label>
              </>
            )}
          </fieldset>
        </details>
      )}
    </article>
  );
}
