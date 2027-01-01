"use client";

import { useState, type ReactNode } from "react";

import {
  WRITING_SKILL_MODULES,
  isBundledWritingSkillId,
  writingSkillAvailable,
  writingSkillOptionAvailable,
} from "@/lib/screenplay/skills";
import { selectedWritingModuleBuiltins } from "@/lib/screenplay/settings";
import {
  STORY_BRIEF_FIELDS,
  STORY_CREATIVE_FIELDS,
  STORY_CONSTRAINT_FIELDS,
  upgradeWritingRequirements,
} from "@/lib/screenplay/story-requirements";
import {
  getWritingAgentProfile,
  WRITING_AGENT_PROFILES,
} from "@/lib/screenplay/writing-agents";
import type {
  WritingAuthorSnapshot,
  WritingMedium,
  WritingModuleSkills,
  WritingReferenceSnapshot,
  WritingSettings,
} from "@/lib/screenplay/types";
import {
  defaultWritingSettings,
  WritingSpecificationZ,
  WritingSettingsZ,
} from "@/lib/screenplay/contracts";
import {
  DRAMA_TECHNIQUE_IDS,
  WRITING_TECHNIQUES,
} from "@/lib/screenplay/techniques";
import {
  WRITING_LOCATION_REQUIREMENTS,
  WRITING_REQUIREMENT_GROUPS,
  WRITING_SPECIAL_REQUIREMENTS,
  type WritingSpecialRequirement,
} from "@/lib/screenplay/tags";
import { ModelSelector } from "@/components/ai-models/model-selector";
import { WRITING_BUTTON, WRITING_INPUT } from "./writing-api";
import { WritingCategorizedTags } from "./WritingCategorizedTags";
import {
  categorizedWritingTag,
  writingTagCategory,
} from "@/lib/screenplay/tags";
import type { WritingRequirementsAnalysis } from "@/lib/screenplay/requirements-suggestions";
import { WritingTagPicker } from "./WritingTagPicker";
import {
  useWritingSkillCatalog,
  WritingSkillPicker,
} from "./WritingSkillPicker";
import { PersonalWritingSkills } from "./PersonalWritingSkills";

const [shortDramaSpec, filmSpec, adSpec] = WritingSpecificationZ.options;
const constraintFields = Object.keys(
  STORY_CONSTRAINT_FIELDS
) as (keyof typeof STORY_CONSTRAINT_FIELDS)[];
export const VISUAL_STYLES = [
  { value: "anime", label: "日漫风格" },
  { value: "realistic", label: "真人写实" },
  { value: "3d", label: "3D 动画" },
  { value: "chinese_anime", label: "国漫风格" },
];

export const writingRequirementsFieldId = (field: string) =>
  `writing-requirements-${field}`;

export function WritingSettingsForm({
  value,
  onChange,
  authors,
  references = [],
  disabled = false,
  onManageAuthors,
  research,
  titleField,
  ideaActions,
  analysis,
  referenceControls,
  reviewControls,
  productionOpen,
  onProductionToggle,
  autoSelectModel = false,
  productionValue = value,
  onProductionChange = onChange,
  productionFooter,
  productionDisabled = disabled,
  quickStart = false,
}: {
  value: WritingSettings;
  onChange: (settings: WritingSettings) => void;
  authors: WritingAuthorSnapshot[];
  references?: WritingReferenceSnapshot[];
  disabled?: boolean;
  onManageAuthors: () => void;
  research?: ReactNode;
  titleField: ReactNode;
  ideaActions?: ReactNode;
  analysis?: WritingRequirementsAnalysis;
  referenceControls?: ReactNode;
  reviewControls?: ReactNode;
  productionOpen: boolean;
  onProductionToggle: (open: boolean) => void;
  autoSelectModel?: boolean;
  productionValue?: WritingSettings;
  onProductionChange?: (settings: WritingSettings) => void;
  productionFooter?: ReactNode;
  productionDisabled?: boolean;
  quickStart?: boolean;
}) {
  const specialRequirements = value.specialRequirements ?? [];
  const creative = upgradeWritingRequirements(value);
  const update = (patch: Partial<WritingSettings>) =>
    onChange({ ...creative, ...patch });
  const updateProduction = (patch: Partial<WritingSettings>) =>
    onProductionChange({ ...productionValue, ...patch });
  const modelPicker = (
    <div>
      <p className="mb-2 text-sm">文字 AI 模型</p>
      <ModelSelector
        category="LLM"
        value={productionValue.configId}
        onChange={(configId, modelId) =>
          updateProduction({ configId, modelId })
        }
        disabled={productionDisabled}
        autoSelect={autoSelectModel && !productionDisabled}
      />
      {productionValue.modelId && (
        <p className="text-muted-foreground mt-1 text-xs break-all">
          本作品所选模型 · {productionValue.modelId}
        </p>
      )}
    </div>
  );
  const toggleRequirement = (id: WritingSpecialRequirement) => {
    const isLocation = WRITING_LOCATION_REQUIREMENTS.some(
      (location) => location === id
    );
    const next = specialRequirements.includes(id)
      ? specialRequirements.filter((item) => item !== id)
      : [
          ...specialRequirements.filter(
            (item) =>
              !isLocation ||
              !WRITING_LOCATION_REQUIREMENTS.some(
                (location) => location === item
              )
          ),
          id,
        ];
    update({ specialRequirements: next.length ? next : undefined });
  };
  const spec = value.specification;
  const selectedAgent = getWritingAgentProfile(value.writingAgentId);
  const { data: skillCatalog } = useWritingSkillCatalog();
  const storyBuiltins = selectedWritingModuleBuiltins(productionValue, "story");
  const updateStorySkills = (patch: WritingModuleSkills) =>
    updateProduction({
      moduleSkills: {
        ...productionValue.moduleSkills,
        story: { ...productionValue.moduleSkills?.story, ...patch },
      },
    });
  const switchMedium = (medium: WritingMedium) => {
    if (medium === spec.medium) return;
    const moduleSkills = value.moduleSkills
      ? { ...value.moduleSkills }
      : undefined;
    for (const skillModule of WRITING_SKILL_MODULES) {
      const selection = moduleSkills?.[skillModule];
      if (moduleSkills && selection?.builtinIds) {
        moduleSkills[skillModule] = {
          ...selection,
          builtinIds: selection.builtinIds.filter((id) => {
            if (isBundledWritingSkillId(id))
              return writingSkillAvailable(id, skillModule, medium);
            const skill = skillCatalog?.find((entry) => entry.id === id);
            return (
              !skill || writingSkillOptionAvailable(skill, skillModule, medium)
            );
          }),
        };
      }
    }
    update({
      specification: defaultWritingSettings(medium).specification,
      skillIds: medium === "short_drama" ? value.skillIds : undefined,
      writingAgentId:
        medium === "short_drama" ? value.writingAgentId : undefined,
      moduleSkills,
      ...(medium !== "short_drama" && value.planSettings
        ? { planSettings: { ...value.planSettings, skillId: undefined } }
        : {}),
    });
  };
  const commerce =
    spec.medium === "spoken_ad"
      ? spec
      : value.technique === "commerce_story" && spec.medium === "short_drama"
        ? (value.commerceBrief ?? {
            audience: "",
            productClaims: [],
            callToAction: "",
          })
        : null;
  const creativeFields =
    spec.medium === "spoken_ad"
      ? STORY_CREATIVE_FIELDS
      : (["audience", ...STORY_CREATIVE_FIELDS] as const);
  const filledCreative = creativeFields
    .filter((key) => value.storyBrief?.[key]?.trim())
    .map((key) => STORY_BRIEF_FIELDS[key]);
  const filledConstraints = constraintFields
    .filter((key) => creative[key]?.trim())
    .map((key) => STORY_CONSTRAINT_FIELDS[key]);
  const updateCommerce = (
    patch: Partial<NonNullable<WritingSettings["commerceBrief"]>>
  ) => {
    if (spec.medium === "spoken_ad")
      update({ specification: { ...spec, ...patch } });
    else if (commerce) update({ commerceBrief: { ...commerce, ...patch } });
  };

  const sections = [
    ["specification", quickStart ? "作品类型和字数" : "01 项目规格"],
    ["idea", quickStart ? "编剧方向" : "02 故事创意"],
    ["constraints", quickStart ? "题材标签和限制" : "03 创作要求"],
    ["references", "04 参考资料"],
    ["review", "05 需求审核与确认"],
  ].slice(0, reviewControls ? 5 : 3);
  const [expanded, setExpanded] = useState<string[]>(() =>
    quickStart ? [] : sections.map(([id]) => id)
  );
  const renderSection = (id: string, body: ReactNode) => (
    <details
      id={`story-${id}`}
      open={expanded.includes(id)}
      onToggle={(event) => {
        const open = event.currentTarget.open;
        setExpanded((current) =>
          open === current.includes(id)
            ? current
            : open
              ? [...current, id]
              : current.filter((section) => section !== id)
        );
      }}
      className="border-border scroll-mt-28 rounded-xl border"
    >
      <summary className="text-primary cursor-pointer p-4 font-medium">
        {sections.find(([key]) => key === id)?.[1]}
      </summary>
      <div className="space-y-4 px-4 pb-4">{body}</div>
    </details>
  );
  const onAddTag = (tag: string) => {
    if (!value.tags.includes(tag) && value.tags.length < 50)
      update({ tags: [...value.tags, tag] });
  };
  return (
    <div className="space-y-4">
      {!quickStart && (
        <nav
          aria-label="故事需求区域"
          className="flex flex-wrap gap-x-3 gap-y-2 text-sm"
        >
          {sections.map(([id, label]) => (
            <a
              className="text-primary hover:underline"
              href={`#story-${id}`}
              key={id}
              onClick={(event) => {
                event.preventDefault();
                const panel = document.getElementById(`story-${id}`);
                if (panel instanceof HTMLDetailsElement) {
                  panel.open = true;
                  panel.scrollIntoView({ block: "start" });
                  panel
                    .querySelector("summary")
                    ?.focus({ preventScroll: true });
                }
              }}
            >
              {label}
            </a>
          ))}
        </nav>
      )}
      {renderSection(
        "specification",
        <>
          {titleField}
          <div
            role="group"
            aria-label="作品类型"
            className="flex flex-wrap gap-2"
          >
            {(
              [
                ["short_drama", "短剧"],
                ["film", "电影"],
                ["spoken_ad", "广告口播"],
              ] as const
            ).map(([medium, label]) => (
              <button
                key={medium}
                type="button"
                aria-pressed={spec.medium === medium}
                disabled={disabled}
                className={`${WRITING_BUTTON} ${spec.medium === medium ? "border-primary bg-primary/10 text-primary" : ""}`}
                onClick={() => switchMedium(medium)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {!quickStart && spec.medium === "short_drama" && (
              <>
                <NumberField
                  label="全剧集数"
                  value={spec.episodeCount}
                  min={shortDramaSpec.shape.episodeCount.minValue!}
                  max={shortDramaSpec.shape.episodeCount.maxValue!}
                  disabled={disabled}
                  onChange={(n) =>
                    update({ specification: { ...spec, episodeCount: n } })
                  }
                />
                <NumberField
                  label={
                    spec.secondsRange
                      ? "参考秒数（修改后改用固定目标）"
                      : "单集目标时长（秒）"
                  }
                  value={spec.targetEpisodeSeconds}
                  min={shortDramaSpec.shape.targetEpisodeSeconds.minValue!}
                  max={shortDramaSpec.shape.targetEpisodeSeconds.maxValue!}
                  disabled={disabled}
                  onChange={(n) =>
                    update({
                      specification: {
                        ...spec,
                        targetEpisodeSeconds: n,
                        secondsRange: undefined,
                      },
                    })
                  }
                />
              </>
            )}
            {spec.medium === "film" && (
              <>
                <NumberField
                  label="目标片长（分钟）"
                  value={spec.targetRuntimeSeconds / 60}
                  min={filmSpec.shape.targetRuntimeSeconds.minValue! / 60}
                  max={filmSpec.shape.targetRuntimeSeconds.maxValue! / 60}
                  disabled={disabled}
                  onChange={(n) =>
                    update({
                      specification: {
                        ...spec,
                        targetRuntimeSeconds: Math.round(n * 60),
                      },
                    })
                  }
                />
                <NumberField
                  label="规划场次数"
                  value={spec.sceneCount}
                  min={filmSpec.shape.sceneCount.minValue!}
                  max={filmSpec.shape.sceneCount.maxValue!}
                  disabled={disabled}
                  onChange={(n) =>
                    update({ specification: { ...spec, sceneCount: n } })
                  }
                />
              </>
            )}
            {spec.medium === "spoken_ad" && (
              <>
                <NumberField
                  label="口播总时长（秒）"
                  value={spec.targetSeconds}
                  min={adSpec.shape.targetSeconds.minValue!}
                  max={adSpec.shape.targetSeconds.maxValue!}
                  disabled={disabled}
                  onChange={(n) =>
                    update({ specification: { ...spec, targetSeconds: n } })
                  }
                />
                <NumberField
                  label="口播段数"
                  value={spec.segmentCount}
                  min={adSpec.shape.segmentCount.minValue!}
                  max={adSpec.shape.segmentCount.maxValue!}
                  disabled={disabled}
                  onChange={(n) =>
                    update({ specification: { ...spec, segmentCount: n } })
                  }
                />
              </>
            )}
            <NumberField
              label={
                spec.medium === "short_drama"
                  ? "单集目标字数"
                  : "每场或每段目标字数"
              }
              value={value.wordsPerUnit}
              min={WritingSettingsZ.shape.wordsPerUnit.minValue!}
              max={WritingSettingsZ.shape.wordsPerUnit.maxValue!}
              disabled={disabled}
              onChange={(n) => update({ wordsPerUnit: n })}
            />
          </div>
        </>
      )}
      {renderSection(
        "idea",
        <>
          {spec.medium === "short_drama" && (
            <label className="block text-sm font-medium">
              编剧 Agent
              <select
                aria-label="编剧 Agent"
                className={`${WRITING_INPUT} mt-2`}
                value={selectedAgent?.id ?? ""}
                aria-describedby={
                  selectedAgent ? "writing-agent-purpose" : undefined
                }
                disabled={disabled}
                onChange={(event) =>
                  update({
                    writingAgentId: getWritingAgentProfile(event.target.value)
                      ?.id,
                  })
                }
              >
                <option value="">通用编剧</option>
                {WRITING_AGENT_PROFILES.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              {selectedAgent && (
                <span
                  id="writing-agent-purpose"
                  className="text-muted-foreground mt-2 block text-xs font-normal"
                >
                  {selectedAgent.description}
                </span>
              )}
            </label>
          )}
          {!quickStart && (
            <>
              <label className="block text-sm font-medium">
                故事梗概
                <textarea
                  id={writingRequirementsFieldId("requirements")}
                  aria-label="故事需求"
                  aria-describedby={
                    value.requirements.trim() ? undefined : "writing-brief-hint"
                  }
                  placeholder="主角面对什么处境？想达成什么？什么人或力量阻碍了主角？"
                  value={value.requirements}
                  maxLength={20000}
                  disabled={disabled}
                  onChange={(event) =>
                    update({ requirements: event.target.value })
                  }
                  className={`${WRITING_INPUT} mt-2 min-h-32 leading-7`}
                />
              </label>
              {!value.requirements.trim() && (
                <p
                  id="writing-brief-hint"
                  className="text-muted-foreground text-xs"
                >
                  先写一段故事梗概。受众、人物目标和创作约束可按需补充。
                </p>
              )}
              <details className="border-border rounded-lg border p-3">
                <summary className="cursor-pointer text-sm font-medium">
                  细化故事创意
                  {filledCreative.length > 0 && (
                    <span className="text-muted-foreground ml-2 text-xs font-normal">
                      {filledCreative.join("、")}
                    </span>
                  )}
                </summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {creativeFields.map((key) => (
                    <TextField
                      key={key}
                      id={writingRequirementsFieldId(key)}
                      label={STORY_BRIEF_FIELDS[key]}
                      multiline
                      maxLength={2000}
                      disabled={disabled}
                      value={value.storyBrief?.[key] ?? ""}
                      onChange={(field) =>
                        update({
                          storyBrief: { ...value.storyBrief, [key]: field },
                        })
                      }
                    />
                  ))}
                </div>
              </details>
            </>
          )}
          {ideaActions}
          {analysis && (
            <section
              aria-label="AI 创意分析结果"
              className="border-border rounded-lg border p-3 text-sm"
            >
              <h3 className="font-medium">创意分析结果</h3>
              <p className="mt-2 break-words whitespace-pre-wrap">
                {analysis.analysis}
              </p>
            </section>
          )}
          {research}
        </>
      )}
      {renderSection(
        "constraints",
        <>
          <WritingCategorizedTags
            tags={value.tags}
            recommended={
              analysis?.tags.map(({ category, label }) =>
                categorizedWritingTag(category, label)
              ) ?? []
            }
            disabled={disabled}
            onAdd={onAddTag}
            onRemove={(tag) =>
              update({
                tags: value.tags.filter((entry) => entry !== tag),
                ...(tag === value.primaryConflictTag
                  ? { primaryConflictTag: undefined }
                  : {}),
              })
            }
          />
          <details className="text-sm">
            <summary className="text-muted-foreground cursor-pointer">
              标签库与模板
            </summary>
            <WritingTagPicker
              tags={value.tags.filter((tag) => !writingTagCategory(tag))}
              primaryConflictTag={value.primaryConflictTag}
              currentTemplate={{
                technique:
                  spec.medium === "short_drama" ? value.technique : undefined,
                storyPositioning: value.tagStoryPositioning,
              }}
              onChange={(tags, primaryConflictTag) =>
                update({
                  tags: [
                    ...value.tags.filter((tag) => writingTagCategory(tag)),
                    ...tags,
                  ],
                  primaryConflictTag,
                  ...(tags.length ? {} : { tagStoryPositioning: undefined }),
                })
              }
              onApplyTemplate={(template) =>
                update({
                  tags: [
                    ...value.tags.filter((tag) => writingTagCategory(tag)),
                    ...template.tags,
                  ],
                  primaryConflictTag:
                    template.primaryConflictTag ??
                    (value.primaryConflictTag === undefined ? undefined : null),
                  tagStoryPositioning: template.storyPositioning,
                  ...(spec.medium === "short_drama" && template.technique
                    ? { technique: template.technique }
                    : {}),
                })
              }
              disabled={disabled}
            />
            {value.tagStoryPositioning !== undefined && (
              <TextField
                label="模板故事定位"
                value={value.tagStoryPositioning}
                disabled={disabled}
                multiline
                maxLength={5000}
                onChange={(tagStoryPositioning) =>
                  update({ tagStoryPositioning })
                }
              />
            )}
          </details>
          {spec.medium === "short_drama" && (
            <label className="block space-y-1 text-sm">
              <span>创作方向</span>
              <select
                className={WRITING_INPUT}
                value={value.technique ?? "live_drama"}
                disabled={disabled}
                onChange={(event) =>
                  update({
                    technique: DRAMA_TECHNIQUE_IDS.find(
                      (id) => id === event.target.value
                    ),
                  })
                }
              >
                {DRAMA_TECHNIQUE_IDS.map((id) => (
                  <option key={id} value={id}>
                    {WRITING_TECHNIQUES[id].label}
                  </option>
                ))}
              </select>
              <span className="text-muted-foreground block text-xs">
                {WRITING_TECHNIQUES[value.technique ?? "live_drama"].draft}
              </span>
            </label>
          )}
          {commerce && (
            <div className="border-border space-y-3 rounded-xl border p-4">
              <TextField
                label="目标受众"
                value={commerce.audience}
                disabled={disabled}
                onChange={(audience) => updateCommerce({ audience })}
              />
              <TextField
                label="行动引导（CTA）"
                value={commerce.callToAction}
                disabled={disabled}
                onChange={(callToAction) => updateCommerce({ callToAction })}
              />
              <p className="text-muted-foreground text-xs">
                卖点和效果主张需要对应资料依据，缺失时标为待核实。
              </p>
              {commerce.productClaims.map((claim, index) => (
                <div
                  key={claim.id}
                  className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
                >
                  <input
                    aria-label={`卖点${index + 1}`}
                    placeholder="卖点或产品主张"
                    className={WRITING_INPUT}
                    value={claim.claim}
                    disabled={disabled}
                    onChange={(e) =>
                      updateCommerce({
                        productClaims: commerce.productClaims.map((entry) =>
                          entry.id === claim.id
                            ? { ...entry, claim: e.target.value }
                            : entry
                        ),
                      })
                    }
                  />
                  <input
                    aria-label={`卖点${index + 1}依据`}
                    placeholder="资料来源或依据"
                    className={WRITING_INPUT}
                    value={claim.evidence}
                    disabled={disabled}
                    onChange={(e) =>
                      updateCommerce({
                        productClaims: commerce.productClaims.map((entry) =>
                          entry.id === claim.id
                            ? { ...entry, evidence: e.target.value }
                            : entry
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    disabled={disabled}
                    className={WRITING_BUTTON}
                    onClick={() =>
                      updateCommerce({
                        productClaims: commerce.productClaims.filter(
                          (entry) => entry.id !== claim.id
                        ),
                      })
                    }
                  >
                    移除
                  </button>
                </div>
              ))}
              <button
                type="button"
                className={WRITING_BUTTON}
                disabled={disabled || commerce.productClaims.length >= 20}
                onClick={() =>
                  updateCommerce({
                    productClaims: [
                      ...commerce.productClaims,
                      { id: crypto.randomUUID(), claim: "", evidence: "" },
                    ],
                  })
                }
              >
                添加卖点及依据
              </button>
            </div>
          )}

          <details className="border-border rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              创作约束
              {filledConstraints.length > 0 && (
                <span className="text-muted-foreground ml-2 text-xs font-normal">
                  {filledConstraints.join("、")}
                </span>
              )}
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {constraintFields.map((key) => (
                <TextField
                  key={key}
                  id={writingRequirementsFieldId(key)}
                  label={STORY_CONSTRAINT_FIELDS[key]}
                  value={creative[key] ?? ""}
                  disabled={disabled}
                  multiline
                  maxLength={key === "expression" ? 7002 : 5000}
                  onChange={(field) => update({ [key]: field })}
                />
              ))}
            </div>
          </details>
          <details className="border-border space-y-4 rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              表达要求预设
              {specialRequirements.length > 0 && (
                <span className="text-muted-foreground ml-2 text-xs">
                  {specialRequirements
                    .map((id) => WRITING_SPECIAL_REQUIREMENTS[id][0])
                    .join("、")}
                </span>
              )}
            </summary>
            {WRITING_REQUIREMENT_GROUPS.map((group) => (
              <fieldset key={group.label} disabled={disabled}>
                <legend className="text-sm font-medium">{group.label}</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {group.ids.map((id) => (
                    <label
                      key={id}
                      className="border-border has-checked:border-primary/40 has-checked:bg-primary/10 flex items-center gap-2 rounded-full border px-3 py-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={specialRequirements.includes(id)}
                        onChange={() => toggleRequirement(id)}
                        className="accent-primary"
                      />
                      {WRITING_SPECIAL_REQUIREMENTS[id][0]}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </details>
        </>
      )}
      {reviewControls &&
        renderSection(
          "references",
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                参考资料用途
                <select
                  className={`${WRITING_INPUT} mt-2`}
                  value={value.referenceIntent ?? "reference"}
                  disabled={disabled}
                  onChange={(e) =>
                    update({
                      referenceIntent:
                        e.target.value === "reference"
                          ? undefined
                          : (e.target
                              .value as WritingSettings["referenceIntent"]),
                      ...(e.target.value === "reference"
                        ? { referencePrimaryId: undefined }
                        : {}),
                    })
                  }
                >
                  <option value="reference">作为参考</option>
                  <option value="rewrite">重写参考原稿</option>
                  <option value="continue">从参考原稿结尾续写</option>
                </select>
              </label>
              {value.referenceIntent &&
                value.referenceIntent !== "reference" &&
                references.length > 1 && (
                  <label className="block text-sm">
                    参考主稿
                    <select
                      className={`${WRITING_INPUT} mt-2`}
                      value={value.referencePrimaryId ?? value.referenceIds[0]}
                      disabled={disabled}
                      onChange={(event) =>
                        update({ referencePrimaryId: event.target.value })
                      }
                    >
                      {references
                        .filter((ref) => value.referenceIds.includes(ref.id))
                        .map((ref) => (
                          <option key={ref.id} value={ref.id}>
                            {ref.title}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
            </div>
            {referenceControls}
          </>
        )}
      {reviewControls && renderSection("review", reviewControls)}
      {/* 新建时直接露出模型，没有配置时能马上看到去哪里配。 */}
      {quickStart && modelPicker}
      <details
        id="writing-production-settings"
        open={productionOpen}
        onToggle={(event) => onProductionToggle(event.currentTarget.open)}
        className="border-border rounded-xl border p-4"
      >
        <summary className="cursor-pointer text-sm font-medium">
          {quickStart ? "作者和写作方法" : "高级生产设置"}
        </summary>
        {productionOpen && (
          <div className="mt-4 space-y-4" aria-label="高级生产设置">
            <div className="grid gap-4 sm:grid-cols-3">
              {!quickStart && modelPicker}
              {!quickStart && (
                <>
                  <label className="block text-sm">
                    制作视觉风格
                    <select
                      className={`${WRITING_INPUT} mt-2`}
                      value={productionValue.style}
                      disabled={productionDisabled}
                      onChange={(e) =>
                        updateProduction({ style: e.target.value })
                      }
                    >
                      {!VISUAL_STYLES.some(
                        ({ value }) => value === productionValue.style
                      ) && (
                        <option value={productionValue.style}>
                          {productionValue.style}
                        </option>
                      )}
                      {VISUAL_STYLES.map(({ value, label }) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm">
                    画幅
                    <select
                      className={`${WRITING_INPUT} mt-2`}
                      value={productionValue.aspectRatio}
                      disabled={productionDisabled}
                      onChange={(e) =>
                        updateProduction({
                          aspectRatio: e.target
                            .value as WritingSettings["aspectRatio"],
                        })
                      }
                    >
                      <option value="9:16">9:16 竖屏</option>
                      <option value="16:9">16:9 横屏</option>
                      <option value="1:1">1:1 方形</option>
                    </select>
                  </label>
                </>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                创作模式
                <select
                  className={`${WRITING_INPUT} mt-2`}
                  value={productionValue.creationMode}
                  disabled={productionDisabled}
                  onChange={(e) =>
                    updateProduction({
                      creationMode: e.target
                        .value as WritingSettings["creationMode"],
                    })
                  }
                >
                  <option value="original">原创写作 · 在要求内完善情节</option>
                  <option value="faithful_adaptation">
                    忠实改编 · 保留原稿事实
                  </option>
                  <option value="authorized_adaptation">
                    授权改编 · 按特别要求改写
                  </option>
                </select>
              </label>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label htmlFor="writing-author" className="text-sm">
                    作者策略
                  </label>
                  <button
                    className="text-primary text-xs underline"
                    type="button"
                    onClick={onManageAuthors}
                  >
                    管理我的作者
                  </button>
                </div>
                <select
                  id="writing-author"
                  className={WRITING_INPUT}
                  value={productionValue.authorId ?? ""}
                  disabled={productionDisabled}
                  onChange={(e) =>
                    updateProduction({ authorId: e.target.value || null })
                  }
                >
                  <option value="">不指定，由 AI 判断</option>
                  {authors.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <label className="block text-sm">
              内置 Skill 匹配方式
              <select
                className={WRITING_INPUT}
                value={
                  productionValue.moduleSkills?.story?.builtinIds === undefined
                    ? "auto"
                    : "manual"
                }
                onChange={(event) =>
                  updateStorySkills({
                    builtinIds:
                      event.target.value === "auto" ? undefined : storyBuiltins,
                  })
                }
                disabled={productionDisabled}
              >
                <option value="auto">按题材与任务自动匹配</option>
                <option value="manual">手动配置</option>
              </select>
            </label>
            {productionValue.moduleSkills?.story?.builtinIds !== undefined && (
              <WritingSkillPicker
                scope="story"
                selected={storyBuiltins}
                medium={spec.medium}
                disabled={productionDisabled}
                onChange={(id, checked) =>
                  updateStorySkills({
                    builtinIds: checked
                      ? [...storyBuiltins, id]
                      : storyBuiltins.filter((skillId) => skillId !== id),
                  })
                }
              />
            )}
            <PersonalWritingSkills
              selected={
                productionValue.moduleSkills?.story?.personalSkills ?? []
              }
              disabled={productionDisabled}
              onChange={(personalSkills) =>
                updateStorySkills({ personalSkills })
              }
            />

            {productionFooter}
          </div>
        )}
      </details>
    </div>
  );
}
function NumberField({
  label,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block text-sm">
      {label}
      <input
        aria-label={label}
        className={`${WRITING_INPUT} mt-2`}
        type="number"
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
function TextField({
  id,
  label,
  value,
  disabled,
  multiline = false,
  maxLength,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  id?: string;
  multiline?: boolean;
  maxLength?: number;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-sm">
      {label}
      {multiline ? (
        <textarea
          id={id}
          aria-label={label}
          className={`${WRITING_INPUT} mt-2 min-h-24`}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          aria-label={label}
          className={`${WRITING_INPUT} mt-2`}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}
