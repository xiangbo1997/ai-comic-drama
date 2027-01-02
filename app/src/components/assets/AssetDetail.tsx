"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ExternalLink, ImageIcon, Plus, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  AssetMediaSnapshot,
  AssetBindingSnapshot,
  AssetScope,
  AssetSnapshot,
  AssetVariantSnapshot,
} from "@/lib/assets/types";
import {
  ASSET_INPUT,
  ASSET_LABEL,
  ASSET_PANEL,
  assetRequest,
  assetUrl,
  mediaIsReviewed,
  selectedAssetMedia,
  textField,
  type AssetProject,
} from "./asset-api";
import {
  ASSET_DEFINITION_FIELDS,
  assetQuickVariant,
  assetVariantScope,
  type AssetCardAction,
} from "@/lib/assets/authoring";
import { ImageName } from "./ImageName";
import { AssetDefinitionFields } from "./AssetDefinitionFields";
import { ASSET_IMAGE_RATIOS, pixelRatio } from "@/lib/assets/image-options";
import {
  CHARACTER_SHEET_INTENT,
  CHARACTER_SHEET_LABEL,
} from "@/lib/assets/character-sheet";
import { storyboardAssetRatio } from "@/lib/assets/storyboard-intake";
import { AssetVoiceSettings } from "./AssetVoicePicker";
import { AssetGeneration } from "./AssetGeneration";
import { AssetCopy } from "./AssetCopy";
import { AssetMainImageActions } from "./LibraryAssetCard";

type Tab = "definition" | "media" | "variants" | "usage" | "versions";
const tabs: [Tab, string][] = [
  ["definition", "设定"],
  ["media", "视觉候选"],
  ["variants", "变体"],
  ["usage", "使用与影响"],
  ["versions", "版本"],
];

const SETTINGS_TABS: [Tab, string][] = [
  ["media", "出图设置和记录"],
  ["definition", "细节和画幅"],
  ["usage", "用在哪部作品"],
];

export function AssetDetail({
  asset,
  projects,
  initialProjectId,
  initialMediaTab = false,
  initialAction,
  onActionComplete,
  requestedVariantId,
  onVariantChange,
  creationWorkspace = false,
  settingsOnly = false,
  onDirty,
  onRefresh,
}: {
  asset: AssetSnapshot;
  projects: AssetProject[];
  initialProjectId: string;
  initialMediaTab?: boolean;
  initialAction?: AssetCardAction;
  onActionComplete?: () => void;
  requestedVariantId?: string;
  onVariantChange?: (id: string) => void;
  creationWorkspace?: boolean;
  /** 只留出图设置和细节。看图、挑图、换装由外面的页面负责。 */
  settingsOnly?: boolean;
  onDirty: (dirty: boolean) => void;
  onRefresh: () => Promise<void>;
}) {
  const makeDraft = (a: AssetSnapshot) => ({
    name: a.name,
    description: textField(a.revision.definition.description),
    style: textField(a.revision.definition.style),
    invariants: textField(a.revision.definition.invariants),
    imageAspectRatio: textField(a.revision.definition.imageAspectRatio),
    fields:
      a.kind === "character"
        ? {}
        : Object.fromEntries(
            ASSET_DEFINITION_FIELDS[a.kind].map(([key]) => [
              key,
              textField(a.revision.definition[key]),
            ])
          ),
  });
  const [draft, setDraft] = useState(() => makeDraft(asset));
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify(makeDraft(asset))
  );
  const [editingVersion, setEditingVersion] = useState(asset.version);
  const [quickAction, setQuickAction] = useState<AssetCardAction | undefined>(
    initialAction
  );
  const target = assetQuickVariant(quickAction);
  const [tab, setTab] = useState<Tab>(
    target?.kind === asset.kind
      ? "variants"
      : initialAction === "layout"
        ? "definition"
        : initialMediaTab ||
            initialAction === "upload" ||
            initialAction === "generate"
          ? "media"
          : "definition"
  );
  const base =
    asset.revision.variants.find((entry) => entry.role === "base") ??
    asset.revision.variants[0];
  const showBase = () => {
    if (base) changeVariant(base.id);
    setTab("media");
  };
  const [variantId, setVariantId] = useState(
    requestedVariantId ??
      (creationWorkspace ? base?.id : asset.revision.variants[0]?.id) ??
      ""
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [variantDirty, setVariantDirty] = useState(false);
  const [submittingMain, setSubmittingMain] = useState(false);
  const [generationOpen, setGenerationOpen] = useState(false);
  const [advancedMounted, setAdvancedMounted] = useState(false);
  const advancedPanel = useRef<HTMLDivElement>(null);
  const openGeneration = (action: AssetCardAction, id?: string) => {
    if (id) changeVariant(id);
    setQuickAction(action);
    setAdvancedMounted(true);
    setGenerationOpen(true);
    requestAnimationFrame(() => advancedPanel.current?.focus());
  };
  const dirty = JSON.stringify(draft) !== baseline;
  const variant =
    asset.revision.variants.find((v) => v.id === variantId) ??
    asset.revision.variants[0];
  const selected = selectedAssetMedia(variant);
  const preview =
    selected ??
    variant?.media.find(
      (media) => media.technicalStatus === "valid" && !media.lateCandidate
    );
  const isMain = variant?.id === base?.id;
  const showAdvanced =
    settingsOnly || !creationWorkspace || !isMain || generationOpen;
  const changeVariant = (id: string) => {
    setVariantId(id);
    onVariantChange?.(id);
  };
  useEffect(() => {
    onDirty(dirty || variantDirty || saving || submittingMain);
    return () => onDirty(false);
  }, [dirty, variantDirty, saving, submittingMain, onDirty]);
  const reset = () => {
    const next = makeDraft(asset);
    setDraft(next);
    setBaseline(JSON.stringify(next));
    setEditingVersion(asset.version);
    setError("");
  };
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const next = await assetRequest<AssetSnapshot>(
        assetUrl(asset.id),
        {
          expectedVersion: editingVersion,
          name: draft.name.trim(),
          definition: {
            ...asset.revision.definition,
            ...((asset.projectId || creationWorkspace) &&
            (draft.imageAspectRatio ||
              "imageAspectRatio" in asset.revision.definition)
              ? { imageAspectRatio: draft.imageAspectRatio }
              : {}),
            description: draft.description.trim(),
            style: draft.style.trim(),
            invariants: draft.invariants.trim(),
            ...Object.fromEntries(
              Object.entries(draft.fields)
                .filter(
                  ([key, value]) =>
                    value.trim() || key in asset.revision.definition
                )
                .map(([key, value]) => [key, value.trim()])
            ),
          },
          source: asset.revision.source,
        },
        "PATCH"
      );
      const saved = makeDraft(next);
      setDraft(saved);
      setBaseline(JSON.stringify(saved));
      setEditingVersion(next.version);
      changeVariant(next.revision.variants[0]?.id ?? "");
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请保留当前输入");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="min-w-0 space-y-4">
      <section
        hidden={settingsOnly}
        className={`${ASSET_PANEL} min-w-0 flex-wrap items-start justify-between gap-3 ${settingsOnly ? "" : "flex"}`}
      >
        <div className="min-w-0">
          <p className="text-primary mb-1 text-xs">
            {ASSET_LABEL[asset.kind]} · 设定 v{asset.revision.number}
          </p>
          <h2 className="text-xl font-semibold break-words">{asset.name}</h2>
          <p className="text-muted-foreground mt-2 text-xs">
            {selected
              ? mediaIsReviewed(selected)
                ? "已选定 · 有用途批准"
                : "已选定 · 待用途审核"
              : asset.revision.variants.some((v) => v.media.length)
                ? "已有候选，待选主图"
                : "尚未生成参考图"}
          </p>
        </div>
        {!creationWorkspace && (
          <div className="text-muted-foreground text-xs">
            <p>
              {asset.revision.variants.length} 个视觉版本 ·{" "}
              {asset.instances.length} 个作品实例
            </p>
            <p className="mt-2">版本更新保留旧镜头和旧媒体</p>
          </div>
        )}
      </section>
      <nav
        className={`border-border flex gap-1 border-b pb-2 ${creationWorkspace ? "flex-wrap" : "overflow-x-auto"}`}
        aria-label="更多设置"
      >
        {(settingsOnly
          ? SETTINGS_TABS.filter(
              ([key]) =>
                key !== "usage" || asset.instances.length || projects.length
            )
          : creationWorkspace
            ? [tabs[1], tabs[0], ...tabs.slice(2)]
            : tabs
        ).map(([key, title]) => (
          <Button
            variant={tab === key ? "secondary" : "ghost"}
            key={key}
            size={creationWorkspace ? "sm" : "default"}
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
          >
            {settingsOnly
              ? title
              : key === "variants"
                ? asset.kind === "character"
                  ? "定妆造型"
                  : creationWorkspace
                    ? asset.kind === "location"
                      ? "机位与日夜"
                      : "视角与状态"
                    : title
                : creationWorkspace && key === "media"
                  ? "参考图"
                  : creationWorkspace &&
                      key === "definition" &&
                      asset.kind === "character"
                    ? "设定与音色"
                    : title}
            {key === "definition" && dirty ? " · 未保存" : ""}
          </Button>
        ))}
      </nav>
      {asset.version !== editingVersion && (
        <p className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-500">
          别的地方刚改过这一样。你写的还在，点“不改了”会换成最新的。
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {tab === "definition" && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <form
            className={`${ASSET_PANEL} space-y-4`}
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label className="block text-sm">
              名字
              <input
                className={`${ASSET_INPUT} mt-1`}
                aria-label="名字"
                value={draft.name}
                onChange={(e) =>
                  setDraft((v) => ({ ...v, name: e.target.value }))
                }
                maxLength={120}
                disabled={saving}
              />
            </label>
            <label className="block text-sm">
              样子
              <textarea
                className={`${ASSET_INPUT} mt-1 min-h-44`}
                aria-label="样子"
                value={draft.description}
                onChange={(e) =>
                  setDraft((v) => ({ ...v, description: e.target.value }))
                }
                maxLength={16000}
                disabled={saving}
              />
            </label>
            <label className="block text-sm">
              {asset.kind === "character"
                ? "换装也不能变的"
                : asset.kind === "location"
                  ? "不管怎么拍都不能变的"
                  : "不管怎么拍都不能变的"}
              <textarea
                className={`${ASSET_INPUT} mt-1 min-h-20`}
                value={draft.invariants}
                onChange={(e) =>
                  setDraft((v) => ({ ...v, invariants: e.target.value }))
                }
                maxLength={6000}
                disabled={saving}
                placeholder={
                  asset.kind === "character"
                    ? "比如：左眉有疤，右边分缝"
                    : asset.kind === "location"
                      ? "比如：门在左边，窗户朝南"
                      : "比如：右下角有红手印，巴掌大"
                }
              />
            </label>
            {asset.kind !== "character" && (
              <AssetDefinitionFields
                kind={asset.kind}
                value={draft.fields}
                disabled={saving}
                open={initialAction === "layout" ? true : undefined}
                onChange={(key, value) =>
                  setDraft((previous) => ({
                    ...previous,
                    fields: { ...previous.fields, [key]: value },
                  }))
                }
              />
            )}
            <label className="block text-sm">
              画风
              <input
                className={`${ASSET_INPUT} mt-1`}
                value={draft.style}
                onChange={(e) =>
                  setDraft((v) => ({ ...v, style: e.target.value }))
                }
                maxLength={200}
                disabled={saving}
              />
            </label>
            {(asset.projectId || creationWorkspace) && (
              <label className="block text-sm">
                图的尺寸
                <select
                  className={`${ASSET_INPUT} mt-1`}
                  value={draft.imageAspectRatio}
                  disabled={saving}
                  onChange={(event) =>
                    setDraft((value) => ({
                      ...value,
                      imageAspectRatio: event.target.value,
                    }))
                  }
                >
                  <option value="">
                    自动 · {storyboardAssetRatio(asset.kind, draft.name)}
                  </option>
                  {ASSET_IMAGE_RATIOS.map((ratio) => (
                    <option value={ratio} key={ratio}>
                      {ratio}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                disabled={
                  !dirty ||
                  saving ||
                  !draft.name.trim() ||
                  (!asset.projectId && !draft.description.trim())
                }
              >
                <Save size={15} />
                {saving ? "正在保存…" : "保存"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={
                  saving || (!dirty && asset.version === editingVersion)
                }
                onClick={reset}
              >
                不改了
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              改了样子，现在的图就对不上了，要重新出。以前的样子随时能用回去。
            </p>
          </form>
          <aside className={`${ASSET_PANEL} min-w-0 space-y-4`}>
            {!settingsOnly &&
              (asset.projectId || creationWorkspace) &&
              asset.kind === "character" && (
                <AssetVoiceSettings
                  key={asset.id}
                  asset={asset}
                  disabled={saving}
                  onSaved={async (next) => {
                    if (
                      next.currentRevisionId === asset.currentRevisionId &&
                      editingVersion === asset.version
                    )
                      setEditingVersion(next.version);
                    await onRefresh();
                  }}
                />
              )}
            {textField(asset.revision.source.quote) && (
              <div className="space-y-1 text-sm">
                <h3 className="font-medium">剧本里是这么写的</h3>
                <p className="text-muted-foreground break-words">
                  {textField(asset.revision.source.quote)}
                </p>
              </div>
            )}
            <AssetCopy asset={asset} disabled={dirty || saving} />
          </aside>
        </div>
      )}
      {!creationWorkspace &&
        initialProjectId &&
        !asset.instances.some(
          (instance) => instance.projectId === initialProjectId
        ) &&
        tab !== "usage" && (
          <Button variant="outline" onClick={() => setTab("usage")}>
            加入当前作品
          </Button>
        )}
      {tab === "definition" && !settingsOnly && (
        <Button variant="outline" onClick={() => setTab("media")}>
          {asset.kind === "character"
            ? "准备定妆照"
            : asset.kind === "prop"
              ? "准备道具参考图"
              : "准备场景参考图"}
        </Button>
      )}
      <div
        hidden={tab !== "media" && tab !== "variants"}
        className="min-w-0 space-y-4"
      >
        {creationWorkspace && !settingsOnly && variant && (
          <section
            hidden={tab !== "media"}
            className={`${ASSET_PANEL} space-y-3`}
            aria-label="当前参考图"
          >
            <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(12rem,14rem)]">
              <div className="bg-muted/55 order-2 grid min-h-28 min-w-0 place-items-center overflow-hidden rounded-lg xl:order-1">
                {preview ? (
                  <a
                    href={preview.contentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="block w-full"
                  >
                    <img
                      src={preview.contentUrl}
                      alt={`${asset.name}${selected ? "已选参考图" : "待选候选图"}`}
                      className="max-h-72 w-full object-contain"
                    />
                  </a>
                ) : (
                  <div className="text-muted-foreground py-7 text-center text-sm">
                    <ImageIcon size={24} className="mx-auto mb-2" />
                    暂无参考图
                  </div>
                )}
              </div>
              <div className="order-1 min-w-0 space-y-3 xl:order-2">
                <h3 className="font-semibold">
                  {variant.role === "base" ? "主图" : variant.name}
                </h3>
                {preview && (
                  <ImageName
                    asset={asset}
                    look={variant}
                    image={preview}
                    onChanged={onRefresh}
                  />
                )}
                {preview && (
                  <p className="text-muted-foreground text-xs">
                    {selected ? "当前选定参考图" : "候选图 · 待选主图"}
                  </p>
                )}
                {preview && (
                  <Button asChild variant="outline" size="sm">
                    <a
                      href={preview.contentUrl}
                      download={
                        asset.name +
                        (variant.axes.intent === CHARACTER_SHEET_INTENT
                          ? " · " + CHARACTER_SHEET_LABEL
                          : "") +
                        (preview.mimeType === "image/jpeg"
                          ? ".jpg"
                          : "." + preview.mimeType.split("/")[1])
                      }
                    >
                      {variant.axes.intent === CHARACTER_SHEET_INTENT
                        ? "下载四栏视频角色参考图"
                        : "下载参考图"}
                    </a>
                  </Button>
                )}
                <div hidden={!isMain || generationOpen}>
                  <AssetMainImageActions
                    asset={asset}
                    disabled={dirty || saving || variantDirty}
                    onOpen={openGeneration}
                    onSubmitting={setSubmittingMain}
                  />
                </div>
                {isMain && generationOpen && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setGenerationOpen(false)}
                  >
                    收起生成与上传设置
                  </Button>
                )}
              </div>
            </div>
          </section>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className="min-w-0 flex-1 text-sm">
            {settingsOnly ? "给哪个样子出图" : "当前视觉版本"}
            <select
              className={`${ASSET_INPUT} mt-1`}
              aria-label="当前视觉版本"
              value={variant?.id ?? ""}
              onChange={(e) => changeVariant(e.target.value)}
            >
              {asset.revision.variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {settingsOnly && v.role === "base" ? "主图" : v.name}
                </option>
              ))}
            </select>
          </label>
          {!settingsOnly && asset.kind === "character" && (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setQuickAction(undefined);
                  setTab("variants");
                }}
              >
                <Plus size={15} /> 新增造型
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setQuickAction("character-view");
                  setTab("variants");
                }}
              >
                补角色视角
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setQuickAction(CHARACTER_SHEET_INTENT);
                  setTab("variants");
                }}
              >
                准备四栏视频角色参考图
              </Button>
            </>
          )}
          {variant && !settingsOnly && (
            <p className="text-muted-foreground text-xs">
              {variant.parentMediaIds.length
                ? `${variant.parentMediaIds.length} 张固定父参考`
                : "独立主参考"}{" "}
              · 已选主图不等于已审核
            </p>
          )}
        </div>
        <div hidden={tab !== "variants"}>
          <AssetVariants
            asset={asset}
            disabled={dirty}
            onRefresh={onRefresh}
            quickAction={target?.kind === asset.kind ? quickAction : undefined}
            onReviewBase={showBase}
            onCreated={(id) => {
              setQuickAction(undefined);
              onActionComplete?.();
              changeVariant(id);
              setTab("media");
            }}
            onDirty={setVariantDirty}
          />
        </div>
        <div hidden={tab !== "media"} className="space-y-5">
          {variant && (
            <>
              {assetCandidateAnchor(asset, variant).staleAnchor &&
                (asset.kind !== "character" ||
                  variant.axes.intent === "character-view" ||
                  variant.axes.intent === CHARACTER_SHEET_INTENT) && (
                  <p role="status" className="text-sm text-amber-600">
                    主参考已变化。请用当前主图重新准备这个版本。
                    <Button variant="link" size="sm" onClick={showBase}>
                      去选图与审核
                    </Button>
                  </p>
                )}
              {(showAdvanced || advancedMounted) && (
                <div ref={advancedPanel} tabIndex={-1} hidden={!showAdvanced}>
                  <AssetGeneration
                    key={`generation-${variant.id}`}
                    asset={asset}
                    variant={variant}
                    uploadFirst={quickAction === "upload"}
                    disabled={
                      dirty ||
                      saving ||
                      submittingMain ||
                      assetCandidateAnchor(asset, variant).staleAnchor
                    }
                    onRefresh={onRefresh}
                  />
                </div>
              )}
              {!settingsOnly && (
                <AssetCandidates
                  key={`candidates-${variant.id}`}
                  asset={asset}
                  variant={variant}
                  disabled={dirty}
                  onRefresh={onRefresh}
                />
              )}
            </>
          )}
        </div>
        {dirty && (
          <p className="text-sm text-amber-500">
            先保存上面的修改，再出图或传图。
          </p>
        )}
      </div>
      {tab === "usage" && (
        <AssetUsage
          asset={asset}
          projects={projects}
          initialProjectId={initialProjectId}
          disabled={dirty}
          onRefresh={onRefresh}
        />
      )}
      {tab === "versions" && (
        <div className="space-y-3">
          {asset.revisions.map((r) => (
            <section key={r.id} className={`${ASSET_PANEL} space-y-3`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-medium">
                  设定 v{r.number}
                  {r.id === asset.currentRevisionId ? " · 当前" : " · 历史"}
                </h3>
                <span className="text-muted-foreground text-xs">
                  {new Date(r.createdAt).toLocaleString("zh-CN")}
                </span>
              </div>
              <p className="text-muted-foreground text-sm whitespace-pre-wrap">
                {textField(r.definition.description) ||
                  JSON.stringify(r.definition)}
              </p>
              <div className="flex flex-wrap gap-2">
                {r.variants.map((v) => {
                  const m = selectedAssetMedia(v);
                  return (
                    <div
                      className="bg-secondary max-w-40 rounded-lg p-2 text-xs"
                      key={v.id}
                    >
                      {m && (
                        <a href={m.contentUrl} target="_blank" rel="noreferrer">
                          <img
                            src={m.contentUrl}
                            alt={`${v.name}历史选图`}
                            className="mb-2 aspect-square w-full object-contain"
                          />
                        </a>
                      )}
                      <p>
                        {v.name} · {v.media.length} 张候选
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function assetCandidateAnchor(
  asset: AssetSnapshot,
  variant: AssetVariantSnapshot
) {
  const wardrobe = asset.kind === "character" && variant.axes.axis === "造型";
  const controlled =
    wardrobe || Boolean(assetQuickVariant(textField(variant.axes.intent)));
  const base = asset.revision.variants.find((v) => v.role === "base");
  const anchor = base?.media.find((m) => variant.parentMediaIds.includes(m.id));
  const staleAnchor =
    controlled &&
    (!anchor ||
      anchor.id !== base?.selectedMediaId ||
      !anchor.reviews.some(
        (review) =>
          review.status === "approved" &&
          !review.revokedAt &&
          review.contentHash === anchor.contentHash &&
          review.scope.purpose === base?.name &&
          !review.scope.view &&
          !review.scope.state &&
          !review.scope.style
      ));
  return { wardrobe, controlled, anchor, staleAnchor };
}

function AssetCandidates({
  asset,
  variant,
  disabled,
  onRefresh,
}: {
  asset: AssetSnapshot;
  variant: AssetVariantSnapshot;
  disabled: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const { wardrobe, controlled, anchor, staleAnchor } = assetCandidateAnchor(
    asset,
    variant
  );
  const select = async (media: AssetMediaSnapshot) => {
    setBusy(true);
    setError("");
    try {
      await assetRequest(assetUrl(asset.id) + "/select-media", {
        variantId: variant.id,
        mediaId: media.id,
        expectedSelectionVersion: variant.selectionVersion,
      });
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "选定失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3" aria-label="参考图候选">
      <h3 className="font-medium">候选对比与审核</h3>
      {staleAnchor && (
        <p role="alert" className="text-sm text-amber-600">
          {wardrobe
            ? "基础定妆已变更。请从当前基础定妆新增同名造型，再准备新的候选。"
            : "基础主参考待复核，请从当前主图重新准备此版本。"}
        </p>
      )}
      {controlled && anchor && (
        <details className={`${ASSET_PANEL} space-y-2`} open>
          <summary className="cursor-pointer text-sm font-medium">
            {wardrobe ? "对比基础定妆" : "对比基础主参考"}
          </summary>
          <a
            href={anchor.contentUrl}
            target="_blank"
            rel="noreferrer"
            className="block"
          >
            <img
              src={anchor.contentUrl}
              alt={wardrobe ? "基础定妆原图" : "基础主参考原图"}
              className="max-h-64 w-full rounded-lg object-contain"
            />
          </a>
          <p className="text-muted-foreground text-xs">
            {wardrobe
              ? "逐项核对五官、发型、体型、辨识点和新服装。"
              : asset.kind === "character"
                ? "核对五官、发型、体型和服装一致，并确认取景符合本视角用途。"
                : asset.kind === "prop"
                  ? "核对材质、标记、状态与可见的接触位置。"
                  : "核对门窗、固定陈设、通路与本机位可见范围。"}
          </p>
        </details>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {!variant.media.length ? (
        <div className={`${ASSET_PANEL} border-dashed py-12 text-center`}>
          <ImageIcon className="text-muted-foreground mx-auto mb-3" size={30} />
          <p className="text-muted-foreground text-sm">
            此视觉版本尚无图片候选
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {variant.media.map((m) => {
            const selected = m.id === variant.selectedMediaId;
            const approved = mediaIsReviewed(m);
            return (
              <article
                key={m.id}
                className={`${ASSET_PANEL} space-y-3 ${selected ? "ring-primary ring-1" : ""}`}
              >
                <a
                  href={m.contentUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="bg-secondary block rounded-lg"
                >
                  <img
                    src={m.contentUrl}
                    alt={`${asset.name}候选图`}
                    className="max-h-96 w-full object-contain"
                  />
                </a>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className={
                      selected ? "text-primary" : "text-muted-foreground"
                    }
                  >
                    {selected
                      ? approved
                        ? "已选定 · 有用途批准"
                        : "已选定 · 待用途审核"
                      : "未选定"}
                  </span>
                  <a
                    href={m.contentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary inline-flex items-center gap-1"
                  >
                    查看原图
                    <ExternalLink size={12} />
                  </a>
                </div>
                <ImageName
                  asset={asset}
                  look={variant}
                  image={m}
                  onChanged={onRefresh}
                />
                <p className="text-muted-foreground text-xs">
                  {m.width} × {m.height} · {pixelRatio(m.width, m.height)} ·{" "}
                  {m.source === "upload" ? "用户上传" : "生成候选"} ·{" "}
                  {m.technicalStatus === "valid"
                    ? "技术可读"
                    : "技术检查未通过"}
                </p>
                <p className="text-muted-foreground text-xs">
                  AI{" "}
                  {m.reviews.some(
                    (r) => !["unknown", "skipped"].includes(r.aiStatus)
                  )
                    ? "核验记录见下方"
                    : "未核验"}
                </p>
                {m.requestedSize &&
                  m.requestedSize !== `${m.width}x${m.height}` && (
                    <p className="text-xs text-amber-600">
                      请求 {m.requestedSize.replace("x", " × ")}
                      ，供应商成图尺寸有差异。请按实际画幅核对后选用。
                    </p>
                  )}
                {m.lateCandidate && (
                  <p className="text-xs text-amber-600">
                    晚回候选，需核对生成时的参考版本
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant={selected ? "secondary" : "default"}
                    disabled={
                      disabled ||
                      busy ||
                      staleAnchor ||
                      (controlled && m.lateCandidate) ||
                      selected ||
                      m.technicalStatus !== "valid"
                    }
                    onClick={() => void select(m)}
                  >
                    {selected ? (
                      <>
                        <Check size={14} />
                        已选主图
                      </>
                    ) : (
                      "选为主图"
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled || busy}
                    onClick={() =>
                      setReviewing(reviewing === m.id ? null : m.id)
                    }
                  >
                    审核此图
                  </Button>
                </div>
                {reviewing === m.id && (
                  <AssetMediaReview
                    key={m.id}
                    assetId={asset.id}
                    media={m}
                    {...assetVariantScope(variant)}
                    onRefresh={onRefresh}
                    disabled={disabled}
                  />
                )}
                {m.reviews.map((r) => (
                  <div
                    key={r.id}
                    className="bg-secondary space-y-1 rounded-lg p-2 text-xs"
                  >
                    <p
                      className={
                        r.status === "approved" && !r.revokedAt
                          ? "text-emerald-500"
                          : "text-muted-foreground"
                      }
                    >
                      {r.revokedAt
                        ? "批准已撤销"
                        : r.status === "approved"
                          ? "人审用途已批准"
                          : "人审未通过"}{" "}
                      · {r.scope.purpose}
                      {r.scope.view ? ` / ${r.scope.view}` : ""}
                      {r.scope.state ? ` / ${r.scope.state}` : ""}
                    </p>
                    <p className="text-muted-foreground">{r.note}</p>
                    <p className="text-muted-foreground">
                      AI{" "}
                      {r.aiStatus === "unknown" || r.aiStatus === "skipped"
                        ? "未核验"
                        : r.aiStatus}
                    </p>
                  </div>
                ))}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function AssetMediaReview({
  assetId,
  media,
  purpose,
  view = "",
  state = "",
  disabled,
  onRefresh,
}: {
  assetId: string;
  media: AssetMediaSnapshot;
  purpose: string;
  view?: string;
  state?: string;
  disabled: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [scope, setScope] = useState({
    purpose,
    view,
    state,
    style: "",
  });
  const [note, setNote] = useState("");
  const [viewed, setViewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const review = async (status: "approved" | "rejected") => {
    setBusy(true);
    setError("");
    try {
      const approvedScope: AssetScope = {
        purpose: scope.purpose.trim(),
        ...(scope.view.trim() ? { view: scope.view.trim() } : {}),
        ...(scope.state.trim() ? { state: scope.state.trim() } : {}),
        ...(scope.style.trim() ? { style: scope.style.trim() } : {}),
      };
      await assetRequest(assetUrl(assetId) + "/reviews", {
        mediaId: media.id,
        scope: approvedScope,
        status,
        note: note.trim(),
        viewed: true,
      });
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "审核保存失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="border-border space-y-3 border-t pt-3">
      <p className="text-muted-foreground text-xs">
        批准只覆盖填写的用途。限定背影不会自动成为正面身份锚。
      </p>
      <label className="block text-xs">
        用途
        <input
          aria-label="审核用途"
          className={`${ASSET_INPUT} mt-1`}
          value={scope.purpose}
          onChange={(e) => setScope((v) => ({ ...v, purpose: e.target.value }))}
          maxLength={120}
        />
      </label>
      <label className="block text-xs">
        适用视角
        <input
          aria-label="适用视角"
          className={`${ASSET_INPUT} mt-1`}
          value={scope.view}
          onChange={(e) => setScope((v) => ({ ...v, view: e.target.value }))}
          placeholder="可选，例如仅背影"
          maxLength={120}
        />
      </label>
      <label className="block text-xs">
        适用状态
        <input
          className={`${ASSET_INPUT} mt-1`}
          value={scope.state}
          onChange={(e) => setScope((v) => ({ ...v, state: e.target.value }))}
          placeholder="可选，例如完整、雨淋"
          maxLength={120}
        />
      </label>
      <label className="block text-xs">
        适用画风
        <input
          className={`${ASSET_INPUT} mt-1`}
          value={scope.style}
          onChange={(e) => setScope((v) => ({ ...v, style: e.target.value }))}
          maxLength={120}
        />
      </label>
      <label className="block text-xs">
        审核说明
        <textarea
          aria-label="审核说明"
          className={`${ASSET_INPUT} mt-1 min-h-20`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          placeholder="核对身份、布局或物件状态，记录限制"
        />
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={viewed}
          onChange={(e) => setViewed(e.target.checked)}
        />
        我已打开并查看原图
      </label>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={
            disabled ||
            busy ||
            !viewed ||
            !note.trim() ||
            !scope.purpose.trim() ||
            media.technicalStatus !== "valid"
          }
          onClick={() => void review("approved")}
        >
          批准此用途
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={
            disabled || busy || !viewed || !note.trim() || !scope.purpose.trim()
          }
          onClick={() => void review("rejected")}
        >
          标记不合格
        </Button>
      </div>
    </div>
  );
}

function AssetVariants({
  asset,
  disabled,
  onRefresh,
  onCreated,
  onDirty,
  quickAction,
  onReviewBase,
}: {
  asset: AssetSnapshot;
  disabled: boolean;
  onRefresh: () => Promise<void>;
  onCreated: (id: string) => void;
  onDirty: (dirty: boolean) => void;
  quickAction?: AssetCardAction;
  onReviewBase: () => void;
}) {
  const quick = assetQuickVariant(quickAction);
  const characterView = quickAction === "character-view";
  const characterSheet = quickAction === CHARACTER_SHEET_INTENT;
  const [name, setName] = useState("");
  const variantName =
    name.trim() || (characterSheet ? CHARACTER_SHEET_LABEL : "");
  const [axis, setAxis] = useState(
    quick?.axis ??
      (asset.kind === "character"
        ? "造型"
        : asset.kind === "location"
          ? "时段"
          : "状态")
  );
  const [detail, setDetail] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const submitting = useRef(false);
  const [draftBase, setDraftBase] = useState({
    version: asset.version,
    revisionId: asset.currentRevisionId,
  });
  const hasDraft =
    !!name.trim() ||
    !!detail.trim() ||
    Object.values(fields).some((value) => value.trim());
  if (
    !hasDraft &&
    (draftBase.version !== asset.version ||
      draftBase.revisionId !== asset.currentRevisionId)
  )
    setDraftBase({
      version: asset.version,
      revisionId: asset.currentRevisionId,
    });
  useEffect(() => {
    onDirty(hasDraft);
    return () => onDirty(false);
  }, [hasDraft, onDirty]);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const staleDraft =
    draftBase.version !== asset.version ||
    draftBase.revisionId !== asset.currentRevisionId;
  const parents = (
    asset.revisions.find((r) => r.id === draftBase.revisionId)?.variants ?? []
  )
    .filter((v) => v.role === "base" || (!v.role && !v.parentMediaIds.length))
    .flatMap((v) =>
      v.media
        .filter(
          (m) =>
            m.id === v.selectedMediaId &&
            m.technicalStatus === "valid" &&
            m.reviews.some(
              (r) =>
                !r.revokedAt &&
                r.status === "approved" &&
                r.contentHash === m.contentHash &&
                r.scope.purpose === v.name &&
                !r.scope.view &&
                !r.scope.state &&
                !r.scope.style
            )
        )
        .map((m) => ({ ...m, variantName: v.name }))
    );
  const create = async () => {
    if (
      submitting.current ||
      disabled ||
      staleDraft ||
      !parents.length ||
      !variantName
    )
      return;
    if (
      quick
        ? quick.fields.some(([key]) => !fields[key]?.trim())
        : !detail.trim()
    )
      return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await assetRequest<
        AssetSnapshot & { createdVariantId?: string }
      >(assetUrl(asset.id) + "/variants", {
        expectedVersion: draftBase.version,
        revisionId: draftBase.revisionId,
        name: variantName,
        axes: {
          axis: quick?.axis ?? axis,
          description: detail.trim(),
          ...(quick
            ? {
                intent: quickAction,
                ...Object.fromEntries(
                  quick.fields.map(([key]) => [key, fields[key].trim()])
                ),
                ...(quickAction === "prop-state" && fields.displayText?.trim()
                  ? { displayText: fields.displayText.trim() }
                  : {}),
              }
            : {}),
        },
        parentMediaIds: parents.slice(0, 1).map((parent) => parent.id),
        operationId,
      });
      setName("");
      setDetail("");
      setFields({});
      setOperationId(crypto.randomUUID());
      await onRefresh();
      if (result.createdVariantId) onCreated(result.createdVariantId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "变体保存失败");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <form
        className={`${ASSET_PANEL} space-y-4`}
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <h3 className="font-medium">
          {quick?.label ??
            (asset.kind === "character" ? "新增定妆造型" : "新增受控变体")}
        </h3>
        {characterSheet && (
          <p className="text-muted-foreground text-xs">
            使用已审核的基础定妆。生成后可下载单张横图，在视频画板上传为角色参考。
          </p>
        )}
        {characterView && (
          <div className="space-y-2">
            <p className="text-muted-foreground text-xs">
              沿用已审核基础定妆的身份与服装，每个视角单独出图、审核和选用。
            </p>
            <div className="flex flex-wrap gap-2" aria-label="常用角色视角">
              {["正脸特写", "正面全身", "侧面全身", "背面全身", "半身"].map(
                (view) => (
                  <Button
                    key={view}
                    size="sm"
                    type="button"
                    variant={fields.view === view ? "secondary" : "outline"}
                    disabled={busy}
                    onClick={() => {
                      setFields((before) => ({ ...before, view }));
                      if (!name.trim()) setName(view);
                    }}
                  >
                    {view}
                  </Button>
                )
              )}
            </div>
          </div>
        )}
        <label className="block text-sm">
          变体名称
          <input
            className={`${ASSET_INPUT} mt-1`}
            aria-label="变体名称"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            placeholder={
              quick?.example ??
              (asset.kind === "character"
                ? "雨中深蓝外套"
                : asset.kind === "location"
                  ? "后厨夜景"
                  : "合同撕裂后")
            }
          />
        </label>
        {quick ? (
          quick.fields.map(([key, label]) => (
            <label key={key} className="block text-sm">
              {label}
              {key === "hand" ? (
                <select
                  className={`${ASSET_INPUT} mt-1`}
                  value={fields[key] ?? ""}
                  disabled={busy}
                  onChange={(event) =>
                    setFields((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                >
                  <option value="">选择手别</option>
                  <option>左手</option>
                  <option>右手</option>
                </select>
              ) : (
                <input
                  className={`${ASSET_INPUT} mt-1`}
                  value={fields[key] ?? ""}
                  maxLength={300}
                  disabled={busy}
                  onChange={(event) =>
                    setFields((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                />
              )}
            </label>
          ))
        ) : (
          <label className="block text-sm">
            变化维度
            <select
              className={`${ASSET_INPUT} mt-1`}
              value={axis}
              onChange={(e) => setAxis(e.target.value)}
            >
              {(asset.kind === "character"
                ? ["造型", "角度", "表情", "年龄阶段", "损伤状态"]
                : asset.kind === "location"
                  ? ["时段", "机位", "天气", "灯光", "布置"]
                  : ["状态", "视角", "内容物", "持握尺度"]
              ).map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
        )}
        {quickAction === "prop-state" && (
          <label className="block text-sm">
            该状态可见文字（选填）
            <textarea
              className={ASSET_INPUT}
              value={fields.displayText ?? ""}
              maxLength={500}
              disabled={busy}
              onChange={(event) =>
                setFields((before) => ({
                  ...before,
                  displayText: event.target.value,
                }))
              }
            />
          </label>
        )}
        <label className="block text-sm">
          {quick ? "补充说明（可选）" : "变化说明"}
          <textarea
            className={`${ASSET_INPUT} mt-1 min-h-24`}
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            maxLength={4000}
            placeholder={
              axis === "造型"
                ? "填写服装层次、颜色、材质、鞋帽与配饰"
                : "明确只改变什么、哪些特征必须保留"
            }
          />
        </label>
        {parents[0] && (
          <figure className="bg-secondary flex items-center gap-3 rounded-lg p-2">
            <img
              src={parents[0].contentUrl}
              alt="固定基础参考"
              className="h-20 w-20 object-contain"
            />
            <figcaption className="text-sm">
              固定基础参考 · {parents[0].variantName}
            </figcaption>
          </figure>
        )}
        {(!parents.length || staleDraft) && (
          <div className="space-y-2">
            <p className="text-xs text-amber-500">
              {staleDraft
                ? "基础定妆或设定已更新，当前输入已保留。请核对当前基础图，再按当前版本重新保存。"
                : "先选定主参考并审核其主图用途，再准备这个版本。"}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onReviewBase}
            >
              去选图与审核
            </Button>
            {staleDraft && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setDraftBase({
                    version: asset.version,
                    revisionId: asset.currentRevisionId,
                  })
                }
              >
                已核对，沿用输入并载入当前版本
              </Button>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <Button
          type="submit"
          disabled={
            disabled ||
            busy ||
            staleDraft ||
            !variantName ||
            (quick
              ? quick.fields.some(([key]) => !fields[key]?.trim())
              : !detail.trim()) ||
            !parents.length
          }
        >
          {characterSheet
            ? busy
              ? "保存四栏设定中…"
              : "保存四栏设定并准备候选"
            : busy
              ? characterView
                ? "保存角色视角中…"
                : "保存变体设定中…"
              : characterView
                ? "保存角色视角并准备候选"
                : "保存变体设定"}
        </Button>
        <p className="text-muted-foreground text-xs">
          保存后进入此视觉版本的候选设置。
        </p>
      </form>
      <div className="space-y-3">
        {asset.revision.variants.map((v) => (
          <section className={`${ASSET_PANEL} space-y-2`} key={v.id}>
            <h3 className="font-medium">{v.name}</h3>
            {textField(v.axes.description) && (
              <p className="text-muted-foreground text-sm break-words whitespace-pre-wrap">
                {textField(v.axes.description)}
              </p>
            )}
            <Button size="sm" variant="outline" onClick={() => onCreated(v.id)}>
              {v.axes.intent === "character-view"
                ? "准备此视角参考图"
                : asset.kind === "character"
                  ? "准备这套定妆照"
                  : "准备此版本参考图"}
            </Button>
            <p className="text-muted-foreground text-xs">
              {v.parentMediaIds.length ? "固定父参考派生" : "主参考"} ·{" "}
              {v.media.length} 张候选 ·{" "}
              {v.selectedMediaId ? "已选主图" : "待选定"}
            </p>
          </section>
        ))}
      </div>
    </div>
  );
}

function AssetUsage({
  asset,
  projects,
  initialProjectId,
  disabled,
  onRefresh,
}: {
  asset: AssetSnapshot;
  projects: AssetProject[];
  initialProjectId: string;
  disabled: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [projectId, setProjectId] = useState(initialProjectId);
  const [name, setName] = useState(asset.name);
  const [revisionId, setRevisionId] = useState(asset.currentRevisionId);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const usage = useQuery({
    queryKey: ["asset-usage", asset.id, asset.version, asset.instances.length],
    queryFn: () =>
      assetRequest<{
        instances: unknown[];
        bindings: AssetBindingSnapshot[];
        renders: {
          id: string;
          sceneId: string;
          bindingId: string;
          kind: string;
          createdAt: string;
        }[];
      }>(assetUrl(asset.id) + "/usage"),
    retry: false,
  });
  const adopt = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await assetRequest(assetUrl(asset.id) + "/adopt", {
        projectId,
        revisionId,
        name: name.trim(),
        operationId,
      });
      setNotice("放进去了。以后这边改样子，那部作品不会跟着变。");
      setOperationId(crypto.randomUUID());
      await onRefresh();
      void usage.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "采用失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className={`${ASSET_PANEL} space-y-4`}>
        <h3 className="font-medium">放进一部作品</h3>
        <label className="block text-sm">
          哪部作品
          <select
            className={`${ASSET_INPUT} mt-1`}
            aria-label="哪部作品"
            value={projectId}
            onChange={(e) => {
              setProjectId(e.target.value);
              setOperationId(crypto.randomUUID());
            }}
          >
            <option value="">选择作品</option>
            {projects.map((p) => (
              <option value={p.id} key={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          用哪一版样子
          <select
            className={`${ASSET_INPUT} mt-1`}
            value={revisionId}
            onChange={(e) => {
              setRevisionId(e.target.value);
              setOperationId(crypto.randomUUID());
            }}
          >
            {asset.revisions.map((r) => (
              <option value={r.id} key={r.id}>
                设定 v{r.number}
                {r.id === asset.currentRevisionId ? " · 当前" : " · 历史"}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          在作品里叫什么
          <input
            className={`${ASSET_INPUT} mt-1`}
            aria-label="在作品里叫什么"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setOperationId(crypto.randomUUID());
            }}
            maxLength={120}
          />
        </label>
        <p className="text-muted-foreground text-xs">
          放进去以后，这边再改样子不会动到那部作品。剧里有两件一样的东西，就放两次、起两个名字。
        </p>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm text-emerald-500">
            {notice}
          </p>
        )}
        <Button
          disabled={disabled || busy || !projectId || !name.trim()}
          onClick={() => void adopt()}
        >
          {busy ? "正在放…" : "放进去"}
        </Button>
      </section>
      <section className={`${ASSET_PANEL} space-y-3`}>
        <h3 className="font-medium">已经用在这些作品</h3>
        {!asset.instances.length && (
          <p className="text-muted-foreground text-sm">还没有放进哪部作品。</p>
        )}
        {asset.instances.map((i) => (
          <div
            key={i.id}
            className="bg-secondary space-y-2 rounded-lg p-3 text-sm"
          >
            <p className="font-medium">{i.name}</p>
            <p className="text-muted-foreground text-xs">
              {projects.find((p) => p.id === i.projectId)?.title ?? i.projectId}{" "}
              · 设定 v
              {asset.revisions.find((r) => r.id === i.revisionId)?.number ??
                "历史"}
            </p>
            <p className="text-muted-foreground text-xs">
              {i.states.length > 0 && `${i.states.length} 个剧情里的状态`}
            </p>
            {i.states.map((s) => (
              <details key={s.id} className="text-xs">
                <summary className="cursor-pointer">
                  {s.storyBranchId} · {s.storyTime} · {s.occurrenceId}
                </summary>
                <p className="text-muted-foreground mt-2 break-words">
                  {Object.values(s.data)
                    .filter((v) => typeof v === "string")
                    .join("，")}
                </p>
              </details>
            ))}
            {i.revisionId !== asset.currentRevisionId && (
              <AssetRevisionAdoption
                asset={asset}
                instance={i}
                bindings={usage.data?.bindings ?? []}
                disabled={disabled || usage.isPending || !!usage.error}
                onRefresh={onRefresh}
              />
            )}
          </div>
        ))}
        <h4 className="pt-3 text-sm font-medium">用过它的镜头</h4>
        {usage.isPending ? (
          <p className="text-muted-foreground text-xs">正在读取…</p>
        ) : usage.error ? (
          <p role="alert" className="text-destructive text-xs">
            {usage.error.message}
          </p>
        ) : (
          <div className="space-y-2 text-xs">
            <p className="text-muted-foreground">
              {usage.data?.bindings.length ?? 0} 个镜头用了它，{" "}
              {usage.data?.renders.length ?? 0} 份图和视频
            </p>
            {usage.data?.bindings.map((b) => (
              <div className="bg-secondary space-y-1 rounded-lg p-3" key={b.id}>
                <a
                  className="text-primary"
                  href={`/editor/${encodeURIComponent(b.projectId)}`}
                >
                  去看这个镜头
                </a>
                <p>
                  {b.storyBranchId} · {b.storyTime} · {b.occurrenceId}
                </p>
                <p className="text-muted-foreground">
                  用了 {b.items.length} 样素材
                </p>
              </div>
            ))}
            {usage.data?.renders.map((r) => (
              <p className="text-muted-foreground" key={r.id}>
                {r.kind === "image"
                  ? "分镜图"
                  : r.kind === "video"
                    ? "视频"
                    : r.kind}{" "}
                · {new Date(r.createdAt).toLocaleString("zh-CN")}
              </p>
            ))}
          </div>
        )}
        <p className="text-muted-foreground text-xs">
          换成新样子，不会自动重做以前的图和视频，也不花积分。
        </p>
      </section>
    </div>
  );
}

function AssetRevisionAdoption({
  asset,
  instance,
  bindings,
  disabled,
  onRefresh,
}: {
  asset: AssetSnapshot;
  instance: AssetSnapshot["instances"][number];
  bindings: AssetBindingSnapshot[];
  disabled: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [operationId] = useState(() => crypto.randomUUID());
  const used = bindings.filter((b) =>
    b.items.some((i) => i.instanceId === instance.id)
  );
  const adopt = async () => {
    setBusy(true);
    setError("");
    try {
      await assetRequest(
        `/api/asset-instances/${encodeURIComponent(instance.id)}/adopt-revision`,
        {
          revisionId: asset.currentRevisionId,
          expectedVersion: instance.version,
          operationId,
        }
      );
      await onRefresh();
      setPreview(false);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "采用新版失败，请重新核对实例版本"
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="border-border space-y-2 border-t pt-2">
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || busy}
        onClick={() => setPreview((v) => !v)}
      >
        换成现在的样子
      </Button>
      {preview && (
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs">
            有 {new Set(used.map((b) => b.sceneId)).size}{" "}
            个镜头用的是旧样子。换了以后，新做的用新样子，做好的不变，也不花积分。
          </p>
          <p className="text-muted-foreground text-xs">
            新样子也要先有选好的图。
          </p>
          <Button
            size="sm"
            disabled={disabled || busy}
            onClick={() => void adopt()}
          >
            {busy ? "正在换…" : "换"}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  );
}
