"use client";

import { useState } from "react";
import { ModelSelector } from "@/components/ai-models/model-selector";
import type {
  WritingModuleSkills,
  WritingPlanningSettings,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import { selectedWritingModuleBuiltins } from "@/lib/screenplay/settings";
import {
  PLANNING_SKILL_IDS,
  type PlanningSkillId,
  type WritingSkillModule,
} from "@/lib/screenplay/skills";
import { WritingActionButton } from "./WritingActionButton";
import { PersonalWritingSkills } from "./PersonalWritingSkills";
import { WritingSkillPicker } from "./WritingSkillPicker";
import {
  WRITING_BUTTON,
  WRITING_PRIMARY,
  writingRequest,
  writingUrl,
} from "./writing-api";

export function WritingStageSettings({
  scope,
  snapshot,
  disabled,
  onSnapshot,
  onReload,
  onDirtyChange,
}: {
  scope: Exclude<WritingSkillModule, "story">;
  snapshot: WritingSnapshot;
  disabled: boolean;
  onSnapshot: (snapshot: WritingSnapshot) => void;
  onReload: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState<{
    settings: WritingPlanningSettings;
    version: number;
    selection?: WritingModuleSkills;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const planning = scope === "planning";
  const hasModel = planning || scope === "skeletonReview";
  const key = planning ? "planSettings" : "skeletonSettings";
  const title = {
    planning: "规划模型与 Skill",
    skeletonReview: "骨架审核模型与 Skill",
    screenplay: "分集写作 Skill",
    finalReview: "全剧终审 Skill",
  }[scope];
  const modelTitle = planning ? "规划模型" : "骨架审核模型";
  const saveLabel = {
    planning: "保存规划设置",
    skeletonReview: "保存骨架审核设置",
    screenplay: "保存分集写作 Skill",
    finalReview: "保存全剧终审 Skill",
  }[scope];
  const value: WritingPlanningSettings =
    draft?.settings ?? snapshot.settings[key] ?? {};
  const selection = draft?.selection ?? snapshot.settings.moduleSkills?.[scope];
  const model = value.model ?? snapshot.settings;
  const selected = selectedWritingModuleBuiltins(
    {
      ...snapshot.settings,
      ...(planning ? { planSettings: value } : {}),
      moduleSkills: { ...snapshot.settings.moduleSkills, [scope]: selection },
    },
    scope
  );
  const skeletonSettings = snapshot.settings.skeletonSettings;
  const customSkills =
    selection?.builtinIds !== undefined ||
    !!selection?.personalSkills?.length ||
    (planning && !!value.skillId) ||
    (scope === "skeletonReview" &&
      (skeletonSettings?.skills?.skillIds !== undefined ||
        !!skeletonSettings?.skills?.personalSkills?.length ||
        skeletonSettings?.storyDoctorEnabled === false));
  const conflict = !!draft && draft.version !== snapshot.version;
  const update = (
    patch: Partial<WritingPlanningSettings>,
    skillPatch?: WritingModuleSkills
  ) => {
    setDraft({
      settings: { ...value, ...patch },
      version: draft?.version ?? snapshot.version,
      selection: skillPatch ? { ...selection, ...skillPatch } : selection,
    });
    setError("");
    onDirtyChange(true);
  };
  const clearDraft = () => {
    setDraft(null);
    setError("");
    onDirtyChange(false);
  };
  const save = async () => {
    if (!draft || disabled || saving || conflict) return;
    setSaving(true);
    setError("");
    try {
      const next = await writingRequest<WritingSnapshot>(
        writingUrl(snapshot.id),
        {
          expectedVersion: draft.version,
          settings: {
            ...snapshot.settings,
            ...(selection
              ? {
                  moduleSkills: {
                    ...snapshot.settings.moduleSkills,
                    [scope]: selection,
                  },
                }
              : {}),
            ...(hasModel
              ? {
                  [key]: planning
                    ? value.model || value.skillId
                      ? value
                      : undefined
                    : value.model ||
                        snapshot.settings.skeletonSettings?.skills ||
                        snapshot.settings.skeletonSettings
                          ?.storyDoctorEnabled === false
                      ? {
                          ...snapshot.settings.skeletonSettings,
                          model: value.model,
                        }
                      : undefined,
                }
              : {}),
          },
        },
        "PATCH"
      );
      onSnapshot(next);
      clearDraft();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请重试");
      onReload();
    } finally {
      setSaving(false);
    }
  };
  return (
    <details className="border-border rounded-xl border p-4">
      <summary className="cursor-pointer text-sm">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground ml-2 break-words">
          {hasModel &&
            (model.configId && model.modelId
              ? `${value.model ? modelTitle : "沿用作品模型"} · ${model.modelId} · `
              : "作品模型待选择 · ")}
          {customSkills ? "已选择 Skill" : "使用默认 Skill"}
          {draft && " · 有未保存设置"}
        </span>
      </summary>
      <section aria-label={title} className="mt-4 space-y-4">
        <WritingActionButton
          pending={saving}
          pendingLabel={`${saveLabel}中…`}
          className={WRITING_PRIMARY}
          disabled={disabled || saving || !draft || conflict}
          onClick={() => void save()}
        >
          {saveLabel}
        </WritingActionButton>
        <p role="status" className="text-muted-foreground text-xs">
          {draft
            ? `请先${saveLabel}。`
            : {
                planning: "生成、审核和修订全剧规划时使用此处配置。",
                skeletonReview:
                  "审核、按审核修复和修复后自动审核使用此处配置。",
                screenplay: "分集大纲、节拍、正文和审核使用此处适用的 Skill。",
                finalReview: "审核全剧时使用此处配置。",
              }[scope]}
        </p>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}。当前选择已保留。
          </p>
        )}
        {conflict && (
          <div role="alert" className="space-y-2 text-sm">
            <p>作品已有新版本。可继续使用当前选择，或恢复已保存的设置。</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={WRITING_BUTTON}
                disabled={disabled || saving}
                onClick={() =>
                  setDraft({
                    settings: value,
                    selection,
                    version: snapshot.version,
                  })
                }
              >
                保留当前选择
              </button>
              <button
                type="button"
                className={WRITING_BUTTON}
                disabled={saving}
                onClick={clearDraft}
              >
                恢复已保存设置
              </button>
            </div>
          </div>
        )}
        {hasModel && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">{modelTitle}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <ModelSelector
                category="LLM"
                value={model.configId}
                placeholder={`选择${modelTitle}`}
                disabled={disabled || saving}
                onChange={(configId, modelId) => {
                  if (modelId) update({ model: { configId, modelId } });
                }}
              />
              {value.model && (
                <button
                  type="button"
                  className={WRITING_BUTTON}
                  disabled={disabled || saving}
                  onClick={() => update({ model: undefined })}
                >
                  沿用作品模型
                </button>
              )}
            </div>
            <p className="text-muted-foreground text-xs break-all">
              {model.modelId
                ? `${value.model ? modelTitle : "沿用作品模型"} · ${model.modelId}`
                : `选择可用的${modelTitle}后保存。`}
            </p>
          </div>
        )}
        <div className="space-y-2">
          <WritingSkillPicker
            scope={scope}
            selected={selected}
            medium={snapshot.settings.specification.medium}
            disabled={disabled || saving}
            onChange={(id, checked) => {
              if (planning) {
                if (PLANNING_SKILL_IDS.some((option) => option === id))
                  update(
                    { skillId: id as PlanningSkillId },
                    { builtinIds: undefined }
                  );
                else update({ skillId: undefined }, { builtinIds: [id] });
                return;
              }
              update(
                {},
                {
                  builtinIds: checked
                    ? [...selected, id]
                    : selected.filter((option) => option !== id),
                }
              );
            }}
          />
          <PersonalWritingSkills
            selected={selection?.personalSkills ?? []}
            disabled={disabled || saving}
            onChange={(personalSkills) => update({}, { personalSkills })}
          />
        </div>
      </section>
    </details>
  );
}
