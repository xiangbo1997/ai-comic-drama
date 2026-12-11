"use client";

import {
  WRITING_SKILL_MODULES,
  isBundledWritingSkillId,
  writingSkillAvailable,
  writingSkillOptionAvailable,
} from "@/lib/screenplay/skills";
import { selectedWritingModuleBuiltins } from "@/lib/screenplay/settings";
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
import { WritingTagPicker } from "./WritingTagPicker";
import {
  useWritingSkillCatalog,
  WritingSkillPicker,
} from "./WritingSkillPicker";
import { PersonalWritingSkills } from "./PersonalWritingSkills";

const [shortDramaSpec, filmSpec, adSpec] = WritingSpecificationZ.options;

export function WritingSettingsForm({
  value,
  onChange,
  authors,
  references = [],
  disabled = false,
  onManageAuthors,
}: {
  value: WritingSettings;
  onChange: (settings: WritingSettings) => void;
  authors: WritingAuthorSnapshot[];
  references?: WritingReferenceSnapshot[];
  disabled?: boolean;
  onManageAuthors: () => void;
}) {
  const specialRequirements = value.specialRequirements ?? [];
  const update = (patch: Partial<WritingSettings>) =>
    onChange({ ...value, ...patch });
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
  const { data: skillCatalog } = useWritingSkillCatalog();
  const storyBuiltins = selectedWritingModuleBuiltins(value, "story");
  const updateStorySkills = (patch: WritingModuleSkills) =>
    update({
      moduleSkills: {
        ...value.moduleSkills,
        story: { ...value.moduleSkills?.story, ...patch },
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
  const updateCommerce = (
    patch: Partial<NonNullable<WritingSettings["commerceBrief"]>>
  ) => {
    if (spec.medium === "spoken_ad")
      update({ specification: { ...spec, ...patch } });
    else if (commerce) update({ commerceBrief: { ...commerce, ...patch } });
  };
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold">你想写一个什么样的故事？</h2>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          选择体裁和特别要求，导入参考资料并选择作者策略，再填写故事需求。可以先写骨架精修，也可以逐步自动完稿。
        </p>
      </div>
      <div role="group" aria-label="剧本体裁" className="flex flex-wrap gap-2">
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
        {spec.medium === "short_drama" && (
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
              label="单集目标时长（秒）"
              value={spec.targetEpisodeSeconds}
              min={shortDramaSpec.shape.targetEpisodeSeconds.minValue!}
              max={shortDramaSpec.shape.targetEpisodeSeconds.maxValue!}
              disabled={disabled}
              onChange={(n) =>
                update({ specification: { ...spec, targetEpisodeSeconds: n } })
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
          label="每单元目标字数"
          value={value.wordsPerUnit}
          min={WritingSettingsZ.shape.wordsPerUnit.minValue!}
          max={WritingSettingsZ.shape.wordsPerUnit.maxValue!}
          disabled={disabled}
          onChange={(n) => update({ wordsPerUnit: n })}
        />
      </div>
      {spec.medium === "short_drama" && (
        <label className="block space-y-1 text-sm">
          <span>创作策略</span>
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
      <WritingTagPicker
        tags={value.tags}
        onChange={(tags) => update({ tags })}
        disabled={disabled}
      />
      <details open className="border-border space-y-4 rounded-xl border p-4">
        <summary className="cursor-pointer font-medium">
          特别要求{" "}
          <span className="text-muted-foreground ml-2 text-xs">
            已选 {specialRequirements.length} 项
          </span>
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
      <WritingSkillPicker
        scope="story"
        selected={storyBuiltins}
        medium={spec.medium}
        disabled={disabled}
        onChange={(id, checked) =>
          updateStorySkills({
            builtinIds: checked
              ? [...storyBuiltins, id]
              : storyBuiltins.filter((skillId) => skillId !== id),
          })
        }
      />
      <PersonalWritingSkills
        selected={value.moduleSkills?.story?.personalSkills ?? []}
        disabled={disabled}
        onChange={(personalSkills) => updateStorySkills({ personalSkills })}
      />
      <label className="block text-sm font-medium">
        故事需求
        <textarea
          aria-label="故事需求"
          placeholder="主角是谁？想得到什么？最大的阻碍是什么？你希望怎样结束？"
          value={value.requirements}
          disabled={disabled}
          onChange={(e) => update({ requirements: e.target.value })}
          className={`${WRITING_INPUT} mt-2 min-h-44 leading-7`}
        />
      </label>
      <div className="grid gap-3 lg:grid-cols-3">
        <TextField
          label="必须保留"
          value={value.mustKeep}
          disabled={disabled}
          multiline
          onChange={(mustKeep) => update({ mustKeep })}
        />
        <TextField
          label="避免出现"
          value={value.avoid}
          disabled={disabled}
          multiline
          onChange={(avoid) => update({ avoid })}
        />
        <TextField
          label="表达与特别要求"
          value={value.expression}
          disabled={disabled}
          multiline
          onChange={(expression) => update({ expression })}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block text-sm">
          创作模式
          <select
            className={`${WRITING_INPUT} mt-2`}
            value={value.creationMode}
            disabled={disabled}
            onChange={(e) =>
              update({
                creationMode: e.target.value as WritingSettings["creationMode"],
              })
            }
          >
            <option value="original">原创写作 · 在要求内完善情节</option>
            <option value="faithful_adaptation">忠实改编 · 保留原稿事实</option>
            <option value="authorized_adaptation">
              授权改编 · 按特别要求改写
            </option>
          </select>
        </label>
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
                    : (e.target.value as WritingSettings["referenceIntent"]),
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
            value={value.authorId ?? ""}
            disabled={disabled}
            onChange={(e) => update({ authorId: e.target.value || null })}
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
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <p className="mb-2 text-sm">文字 AI 模型</p>
          <ModelSelector
            category="LLM"
            value={value.configId}
            onChange={(configId, modelId) => update({ configId, modelId })}
            disabled={disabled}
            autoSelect={!disabled}
          />
          {value.modelId && (
            <p className="text-muted-foreground mt-1 text-xs break-all">
              本作品所选模型 · {value.modelId}
            </p>
          )}
        </div>
        <label className="block text-sm">
          制作视觉风格
          <select
            className={`${WRITING_INPUT} mt-2`}
            value={value.style}
            disabled={disabled}
            onChange={(e) => update({ style: e.target.value })}
          >
            <option value="anime">日漫风格</option>
            <option value="realistic">真人写实</option>
            <option value="3d">3D 动画</option>
            <option value="chinese_anime">国漫风格</option>
          </select>
        </label>
        <label className="block text-sm">
          画幅
          <select
            className={`${WRITING_INPUT} mt-2`}
            value={value.aspectRatio}
            disabled={disabled}
            onChange={(e) =>
              update({
                aspectRatio: e.target.value as WritingSettings["aspectRatio"],
              })
            }
          >
            <option value="9:16">9:16 竖屏</option>
            <option value="16:9">16:9 横屏</option>
            <option value="1:1">1:1 方形</option>
          </select>
        </label>
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed">
        文字调用依所选模型通道计费；自动写作会逐步保存并独立审核。此处不会生成图片、配音或视频。目标字数和时长是规划参考，不代表实际成片已验证。
      </p>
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
  label,
  value,
  disabled,
  multiline = false,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  multiline?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-sm">
      {label}
      {multiline ? (
        <textarea
          aria-label={label}
          className={`${WRITING_INPUT} mt-2 min-h-24`}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          aria-label={label}
          className={`${WRITING_INPUT} mt-2`}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}
