"use client";
import {
  assetVariantScope,
  assetQuickVariant,
  scopeCovers,
} from "@/lib/assets/authoring";
import { AssetAttemptResolution } from "./AssetAttemptResolution";

import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Box, ChevronDown, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModelSelector } from "@/components/ai-models/model-selector";
import type {
  AssetBindingItem,
  AssetBindingSnapshot,
  AssetInstanceSnapshot,
  AssetMediaSnapshot,
  AssetPlanSnapshot,
  AssetScope,
  AssetSnapshot,
  AssetStateSnapshot,
  AssetVariantSnapshot,
} from "@/lib/assets/types";
import {
  ASSET_INPUT,
  ASSET_LABEL,
  assetRequest,
  assetStatus,
  assetOutputSize,
} from "./asset-api";

interface SceneAssetContext {
  sourceRevisionId: string;
  instances: AssetInstanceSnapshot[];
  assets: AssetSnapshot[];
}
interface BindingResponse {
  version: number;
  epoch: number;
  currentBindingId: string | null;
  binding: AssetBindingSnapshot | null;
  history: AssetBindingSnapshot[];
}
interface BindingDraft {
  expectedVersion: number;
  scriptRevisionId: string;
  occurrenceId: string;
  storyBranchId: string;
  storyTime: string;
  items: AssetBindingItem[];
}
// 切镜保留当前页内草稿；轮询只更新远端快照，不把用户正在编辑的绑定覆盖掉。
const sceneDrafts = new Map<string, BindingDraft>();
function approvedScopes(media?: AssetMediaSnapshot) {
  return media?.technicalStatus === "valid"
    ? media.reviews
        .filter(
          (r) =>
            r.status === "approved" &&
            !r.revokedAt &&
            r.contentHash === media.contentHash
        )
        .map((r) => r.scope)
    : [];
}
function matchingScopes(
  media?: AssetMediaSnapshot,
  variant?: AssetVariantSnapshot
) {
  const scopes = approvedScopes(media);
  const intent = variant?.axes.intent;
  return variant && typeof intent === "string" && assetQuickVariant(intent)
    ? scopes.filter((scope) =>
        scopeCovers(scope, {
          ...assetVariantScope(variant),
          style: scope.style,
        })
      )
    : scopes;
}
function variantsFor(
  context: SceneAssetContext,
  instance: AssetInstanceSnapshot,
  revisionId = instance.revisionId
) {
  return (
    context.assets
      .find((a) => a.id === instance.assetId)
      ?.revisions.find((r) => r.id === revisionId)?.variants ?? []
  );
}
function initialItem(
  context: SceneAssetContext,
  instance: AssetInstanceSnapshot
): AssetBindingItem {
  const variants = variantsFor(context, instance);
  const variant =
    variants.find((v) =>
      v.media.some((m) => !m.lateCandidate && matchingScopes(m, v).length)
    ) ?? variants[0];
  const media =
    variant?.media.find(
      (m) =>
        !m.lateCandidate &&
        m.id === variant.selectedMediaId &&
        matchingScopes(m, variant).length
    ) ??
    variant?.media.find(
      (m) => !m.lateCandidate && matchingScopes(m, variant).length
    );
  return {
    instanceId: instance.id,
    revisionId: instance.revisionId,
    variantId: variant?.id ?? "",
    mediaId: media?.id ?? "",
    contentHash: media?.contentHash ?? "",
    startStateRevisionId: instance.states[0]?.id ?? "",
    endStateRevisionId: instance.states[0]?.id ?? "",
    required: true,
    scope: matchingScopes(media, variant)[0] ?? {
      purpose: variant?.name ?? "主参考",
    },
  };
}
export function SceneAssetPanel({
  sceneId,
  projectId,
  sceneNumber,
  aspectRatio,
  showPlan = false,
  onBoundChange,
}: {
  sceneId: string;
  projectId: string;
  sceneNumber: number;
  aspectRatio: string;
  showPlan?: boolean;
  onBoundChange?: (bound: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const binding = useQuery({
    queryKey: ["scene-asset-bindings", sceneId],
    queryFn: () =>
      assetRequest<BindingResponse>(
        `/api/scenes/${encodeURIComponent(sceneId)}/asset-bindings`
      ),
    retry: false,
    refetchInterval: 5000,
  });
  const context = useQuery({
    queryKey: ["project-asset-context", projectId],
    queryFn: () =>
      assetRequest<SceneAssetContext>(
        `/api/projects/${encodeURIComponent(projectId)}/asset-context`
      ),
    retry: false,
    enabled: open || !!binding.data?.binding?.items.length,
  });
  const bound = !!binding.data?.binding?.items.length;
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (sceneDrafts.size) event.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, []);
  useEffect(() => {
    if (binding.data) onBoundChange?.(bound);
  }, [binding.data, bound, onBoundChange]);
  const refresh = async () => {
    await Promise.all([binding.refetch(), context.refetch()]);
  };
  const availablePlans =
    context.data?.assets
      .flatMap((asset) => asset.plans)
      .filter((plan) => plan.request.targetSceneId === sceneId) ?? [];
  return (
    <section
      className="border-border bg-card/50 mb-4 space-y-3 rounded-xl border p-3"
      aria-label="本镜资产绑定"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Box size={15} className="text-primary shrink-0" />
          <h3 className="text-sm font-medium">本镜人物 / 场景 / 道具</h3>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "收起资产绑定" : "展开资产绑定"}
        >
          <ChevronDown size={14} className={open ? "rotate-180" : ""} />
        </Button>
      </div>
      {binding.error ? (
        <p role="alert" className="text-muted-foreground text-xs">
          {binding.error.message}
        </p>
      ) : binding.isPending ? (
        <p className="text-muted-foreground text-xs">正在核对资产绑定…</p>
      ) : (
        <p className="text-muted-foreground text-xs">
          {bound
            ? `已固定 ${binding.data?.binding?.items.length} 项资产 · 绑定 v${binding.data?.version}。请使用下方资产生成入口。`
            : "未绑定资产；可从作品资产选择固定版本。"}
        </p>
      )}
      {showPlan && bound && !open && (
        <SceneAssetPlan
          sceneId={sceneId}
          bindingVersion={binding.data!.version}
          hasBindings
          aspectRatio={aspectRatio}
          disabled={context.isPending}
          plans={availablePlans}
          onRefresh={refresh}
        />
      )}
      {open && !binding.error && (
        <>
          {context.isPending ? (
            <p className="text-muted-foreground text-xs">正在读取作品资产…</p>
          ) : context.error ? (
            <p role="alert" className="text-destructive text-xs">
              {context.error.message}
            </p>
          ) : (
            binding.data &&
            context.data && (
              <SceneAssetEditor
                key={sceneId}
                sceneId={sceneId}
                projectId={projectId}
                sceneNumber={sceneNumber}
                aspectRatio={aspectRatio}
                context={context.data}
                snapshot={binding.data}
                onRefresh={refresh}
              />
            )
          )}
        </>
      )}
    </section>
  );
}

function SceneAssetEditor({
  sceneId,
  projectId,
  sceneNumber,
  aspectRatio,
  context,
  snapshot,
  onRefresh,
}: {
  sceneId: string;
  projectId: string;
  sceneNumber: number;
  aspectRatio: string;
  context: SceneAssetContext;
  snapshot: BindingResponse;
  onRefresh: () => Promise<void>;
}) {
  const makeDraft = (): BindingDraft => ({
    expectedVersion: snapshot.version,
    scriptRevisionId:
      snapshot.binding?.scriptRevisionId ?? context.sourceRevisionId,
    occurrenceId: snapshot.binding?.occurrenceId ?? sceneId,
    storyBranchId: snapshot.binding?.storyBranchId ?? "main",
    storyTime: snapshot.binding?.storyTime ?? `第${sceneNumber}镜`,
    items: snapshot.binding?.items ?? [],
  });
  const [draft, setDraft] = useState<BindingDraft>(
    () => sceneDrafts.get(sceneId) ?? makeDraft()
  );
  const [saved, setSaved] = useState(() => JSON.stringify(makeDraft()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dirty = JSON.stringify(draft) !== saved;
  const update = (next: BindingDraft) => {
    sceneDrafts.set(sceneId, next);
    setDraft(next);
    setNotice("");
  };
  const updateItem = (id: string, change: Partial<AssetBindingItem>) => {
    setDraft((current) => {
      const next = {
        ...current,
        items: current.items.map((i) =>
          i.instanceId === id ? { ...i, ...change } : i
        ),
      };
      sceneDrafts.set(sceneId, next);
      return next;
    });
    setNotice("");
  };
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [dirty]);
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await assetRequest<AssetBindingSnapshot>(
        `/api/scenes/${encodeURIComponent(sceneId)}/asset-bindings`,
        draft,
        "PUT"
      );
      const next = { ...draft, expectedVersion: result.version };
      update(next);
      setSaved(JSON.stringify(next));
      sceneDrafts.delete(sceneId);
      setNotice("已保存固定版本绑定；旧图片和旧导出继续保留。");
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "绑定保存失败，请保留本地修改");
    } finally {
      setBusy(false);
    }
  };
  const missing = draft.items.some((i) => {
    const instance = context.instances.find((s) => s.id === i.instanceId);
    const states = instance?.states ?? [];
    const matches = (id: string) =>
      states.some(
        (s) =>
          s.id === id &&
          s.scriptRevisionId === draft.scriptRevisionId &&
          s.storyBranchId === draft.storyBranchId
      );
    return (
      !i.mediaId ||
      !matches(i.startStateRevisionId) ||
      !matches(i.endStateRevisionId) ||
      (i.relation && !i.relation.targetInstanceId)
    );
  });
  return (
    <div className="space-y-4">
      <a
        className="text-primary text-xs underline"
        href={`/assets?projectId=${encodeURIComponent(projectId)}`}
        target="_blank"
        rel="noreferrer"
      >
        打开作品资产准备
      </a>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs">
          叙事分支
          <input
            aria-label="叙事分支"
            className={`${ASSET_INPUT} mt-1`}
            value={draft.storyBranchId}
            disabled={busy}
            onChange={(e) =>
              update({ ...draft, storyBranchId: e.target.value })
            }
            maxLength={160}
          />
        </label>
        <label className="block text-xs">
          叙事时间
          <input
            aria-label="叙事时间"
            className={`${ASSET_INPUT} mt-1`}
            value={draft.storyTime}
            disabled={busy}
            onChange={(e) => update({ ...draft, storyTime: e.target.value })}
            maxLength={120}
            placeholder="如正叙当天、三年前闪回"
          />
        </label>
      </div>
      {context.sourceRevisionId !== draft.scriptRevisionId && (
        <div className="space-y-2">
          <p className="text-xs text-amber-500">
            剧本来源已更新，当前绑定保留旧来源。核对后采用当前来源，并准备对应的新状态。
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              update({ ...draft, scriptRevisionId: context.sourceRevisionId })
            }
          >
            核对后采用当前剧本来源
          </Button>
        </div>
      )}
      {snapshot.version !== draft.expectedVersion && (
        <p className="text-xs text-amber-500">
          服务器绑定已有更新；本地草稿不会被轮询覆盖。
        </p>
      )}
      {!context.instances.length && (
        <p className="text-muted-foreground text-xs">
          作品尚无资产实例，请先在资产库引用人物、场景或道具。
        </p>
      )}
      {context.instances.map((instance) => {
        const item = draft.items.find((i) => i.instanceId === instance.id);
        const asset = context.assets.find((a) => a.id === instance.assetId);
        return (
          <div
            key={instance.id}
            className="border-border space-y-3 rounded-lg border p-3"
          >
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                aria-label={`使用 ${instance.name}`}
                checked={!!item}
                disabled={busy}
                onChange={(e) =>
                  update({
                    ...draft,
                    items: e.target.checked
                      ? [...draft.items, initialItem(context, instance)]
                      : draft.items.filter((i) => i.instanceId !== instance.id),
                  })
                }
              />
              {instance.name}
              <span className="text-muted-foreground font-normal">
                {asset ? ASSET_LABEL[asset.kind] : "资产"}
              </span>
            </label>
            {item && (
              <SceneAssetRow
                item={item}
                instance={instance}
                variants={variantsFor(context, instance, item.revisionId)}
                context={context}
                disabled={busy}
                onChange={(change) => updateItem(instance.id, change)}
                narrative={draft}
                onRefresh={onRefresh}
              />
            )}
          </div>
        );
      })}
      {missing && (
        <p className="text-xs text-amber-500">
          有实例缺少已批准参考或匹配当前剧本分支的起止状态，请先补齐。
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-emerald-500">
          {notice}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={
            !dirty ||
            busy ||
            missing ||
            !draft.storyBranchId.trim() ||
            !draft.storyTime.trim()
          }
          onClick={() => void save()}
        >
          保存镜头资产绑定
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !dirty}
          onClick={() => {
            const next = makeDraft();
            update(next);
            setSaved(JSON.stringify(next));
            sceneDrafts.delete(sceneId);
            setError("");
          }}
        >
          放弃修改并载入已保存绑定
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void onRefresh()}
          aria-label="刷新资产绑定"
        >
          <RefreshCw size={13} />
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        起止状态相同表示本镜不改变物件。闪回引用较早状态，不更新现在时实例。取消全部并保存可解除本镜资产绑定。
      </p>
      <SceneAssetPlan
        sceneId={sceneId}
        bindingVersion={snapshot.version}
        hasBindings={!!snapshot.binding?.items.length}
        disabled={dirty || busy}
        aspectRatio={aspectRatio}
        plans={context.assets
          .flatMap((a) => a.plans)
          .filter((p) => p.request.targetSceneId === sceneId)}
        onRefresh={onRefresh}
      />
      {!!snapshot.history.length && (
        <details className="text-xs">
          <summary className="text-muted-foreground cursor-pointer">
            历史绑定（{snapshot.history.length}）
          </summary>
          {snapshot.history.map((h) => (
            <p key={h.id} className="text-muted-foreground mt-2">
              v{h.version} · {h.items.length} 项 · {h.storyBranchId} /{" "}
              {h.storyTime}
            </p>
          ))}
        </details>
      )}
    </div>
  );
}

function SceneAssetRow({
  item,
  instance,
  variants,
  context,
  disabled,
  onChange,
  narrative,
  onRefresh,
}: {
  item: AssetBindingItem;
  instance: AssetInstanceSnapshot;
  variants: AssetVariantSnapshot[];
  context: SceneAssetContext;
  disabled: boolean;
  onChange: (change: Partial<AssetBindingItem>) => void;
  narrative: BindingDraft;
  onRefresh: () => Promise<void>;
}) {
  const variant = variants.find((v) => v.id === item.variantId);
  const media = variant?.media.find((m) => m.id === item.mediaId);
  const scopes = matchingScopes(media, variant);
  const chooseVariant = (id: string) => {
    const v = variants.find((v) => v.id === id);
    const m =
      v?.media.find(
        (m) =>
          !m.lateCandidate &&
          m.id === v.selectedMediaId &&
          matchingScopes(m, v).length
      ) ??
      v?.media.find((m) => !m.lateCandidate && matchingScopes(m, v).length);
    onChange({
      variantId: id,
      mediaId: m?.id ?? "",
      contentHash: m?.contentHash ?? "",
      scope: matchingScopes(m, v)[0] ?? { purpose: v?.name ?? "主参考" },
    });
  };
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-xs">
          视觉版本
          <select
            aria-label="绑定视觉版本"
            className={`${ASSET_INPUT} mt-1`}
            value={item.variantId}
            disabled={disabled}
            onChange={(e) => chooseVariant(e.target.value)}
          >
            {variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs">
          已审参考
          <select
            aria-label="绑定已审参考"
            className={`${ASSET_INPUT} mt-1`}
            value={item.mediaId}
            disabled={disabled}
            onChange={(e) => {
              const m = variant?.media.find((m) => m.id === e.target.value);
              onChange({
                mediaId: e.target.value,
                contentHash: m?.contentHash ?? "",
                scope: matchingScopes(m, variant)[0] ?? {
                  purpose: variant?.name ?? "主参考",
                },
              });
            }}
          >
            <option value="">选择已审图</option>
            {variant?.media
              .filter(
                (m) =>
                  (m.id === item.mediaId || !m.lateCandidate) &&
                  matchingScopes(m, variant).length
              )
              .map((m, i) => (
                <option key={m.id} value={m.id}>
                  候选 {i + 1}
                  {m.id === variant.selectedMediaId ? " · 主图" : ""}
                </option>
              ))}
          </select>
        </label>
      </div>
      {media && (
        <div className="flex items-center gap-3">
          <a href={media.contentUrl} target="_blank" rel="noreferrer">
            <img
              src={media.contentUrl}
              alt={`${instance.name}绑定参考`}
              className="bg-secondary h-16 w-16 rounded-md object-contain"
            />
          </a>
          <p className="text-muted-foreground text-xs">
            固定图像版本 · {media.width} × {media.height}
            <br />
            身份、空间和道具仍需逐镜检查
          </p>
        </div>
      )}
      <label className="block text-xs">
        批准用途
        <select
          aria-label="绑定批准用途"
          className={`${ASSET_INPUT} mt-1`}
          value={JSON.stringify(item.scope)}
          disabled={disabled}
          onChange={(e) =>
            onChange({ scope: JSON.parse(e.target.value) as AssetScope })
          }
        >
          {!scopes.length && (
            <option value={JSON.stringify(item.scope)}>无有效用途批准</option>
          )}
          {scopes.map((s, i) => (
            <option key={i} value={JSON.stringify(s)}>
              {[s.purpose, s.view, s.state, s.style]
                .filter(Boolean)
                .join(" / ")}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        {(["startStateRevisionId", "endStateRevisionId"] as const).map(
          (key, index) => (
            <label key={key} className="block text-xs">
              {index ? "结束状态" : "起始状态"}
              <select
                aria-label={index ? "结束状态" : "起始状态"}
                className={`${ASSET_INPUT} mt-1`}
                value={item[key]}
                disabled={disabled}
                onChange={(e) => onChange({ [key]: e.target.value })}
              >
                <option value="">选择状态</option>
                {instance.states
                  .filter(
                    (s) =>
                      s.scriptRevisionId === narrative.scriptRevisionId &&
                      s.storyBranchId === narrative.storyBranchId
                  )
                  .map((s, i) => (
                    <option key={s.id} value={s.id}>
                      {s.storyBranchId} / {s.storyTime} ·{" "}
                      {typeof s.data.condition === "string"
                        ? s.data.condition
                        : `状态 ${i + 1}`}
                    </option>
                  ))}
              </select>
            </label>
          )
        )}
      </div>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={item.required}
          disabled={disabled}
          onChange={(e) => onChange({ required: e.target.checked })}
        />
        本镜必需参考（不可静默省略）
      </label>
      <details className="text-xs">
        <summary className="text-muted-foreground cursor-pointer">
          持握、佩戴或场景嵌入关系
        </summary>
        <div className="mt-2 space-y-2">
          <select
            aria-label="物件关系"
            className={ASSET_INPUT}
            value={item.relation?.type ?? ""}
            onChange={(e) =>
              onChange({
                relation: e.target.value
                  ? {
                      type: e.target.value as NonNullable<
                        AssetBindingItem["relation"]
                      >["type"],
                      targetInstanceId: "",
                      placement: "",
                    }
                  : undefined,
              })
            }
          >
            <option value="">无关联</option>
            <option value="held_by">被人物持握</option>
            <option value="worn_by">被人物佩戴</option>
            <option value="attached_to">附着于另一实例</option>
            <option value="embedded_in">已经位于场景图中</option>
          </select>
          {item.relation && (
            <>
              <select
                aria-label="关系目标实例"
                className={ASSET_INPUT}
                value={item.relation.targetInstanceId}
                onChange={(e) =>
                  onChange({
                    relation: {
                      ...item.relation!,
                      targetInstanceId: e.target.value,
                    },
                  })
                }
              >
                <option value="">选择目标实例</option>
                {context.instances
                  .filter((i) => i.id !== instance.id)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
              </select>
              <input
                aria-label="接触位置"
                className={ASSET_INPUT}
                value={item.relation.placement}
                placeholder="如左手、桌面右侧"
                onChange={(e) =>
                  onChange({
                    relation: { ...item.relation!, placement: e.target.value },
                  })
                }
                maxLength={200}
              />
              {item.relation.type === "embedded_in" && (
                <select
                  aria-label="场景内物件处理"
                  className={ASSET_INPUT}
                  value={item.relation.disposition ?? "retain"}
                  onChange={(e) =>
                    onChange({
                      relation: {
                        ...item.relation!,
                        disposition: e.target.value as
                          | "retain"
                          | "remove"
                          | "add",
                      },
                    })
                  }
                >
                  <option value="retain">板中保留，不再复制</option>
                  <option value="remove">从板中移走</option>
                  <option value="add">本镜新摆入</option>
                </select>
              )}
            </>
          )}
        </div>
      </details>
      <CreateSceneAssetState
        disabled={disabled}
        instance={instance}
        narrative={narrative}
        onCreated={async (s, end) => {
          await onRefresh();
          onChange(
            end ? { endStateRevisionId: s.id } : { startStateRevisionId: s.id }
          );
        }}
      />
    </div>
  );
}

function CreateSceneAssetState({
  instance,
  narrative,
  onCreated,
  disabled,
}: {
  instance: AssetInstanceSnapshot;
  narrative: BindingDraft;
  onCreated: (state: AssetStateSnapshot, end: boolean) => Promise<void>;
  disabled: boolean;
}) {
  const [condition, setCondition] = useState("");
  const [holder, setHolder] = useState("");
  const [location, setLocation] = useState("");
  const [hand, setHand] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const create = async (end: boolean) => {
    setBusy(true);
    setError("");
    try {
      const s = await assetRequest<AssetStateSnapshot>(
        `/api/asset-instances/${encodeURIComponent(instance.id)}/states`,
        {
          scriptRevisionId: narrative.scriptRevisionId,
          occurrenceId: narrative.occurrenceId,
          storyBranchId: narrative.storyBranchId,
          storyTime: narrative.storyTime,
          data: {
            condition: condition.trim(),
            ...(holder.trim() ? { holder: holder.trim() } : {}),
            ...(location.trim() ? { location: location.trim() } : {}),
            ...(hand.trim() ? { hand: hand.trim() } : {}),
          },
          parentStateId: null,
          operationId,
        }
      );
      await onCreated(s, end);
      setOperationId(crypto.randomUUID());
      setCondition("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "状态保存失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="text-xs">
      <summary className="text-primary cursor-pointer">
        新增此实例的剧情状态
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-muted-foreground">
          本次出现：{narrative.storyBranchId} / {narrative.storyTime}
          。保存为新状态，保留原状态。
        </p>
        <label className="block">
          物件状况
          <input
            aria-label="物件状况"
            className={`${ASSET_INPUT} mt-1`}
            value={condition}
            onChange={(e) => {
              setCondition(e.target.value);
              setOperationId(crypto.randomUUID());
            }}
            placeholder="如完好、雨淋、已签字、破损"
            maxLength={1000}
          />
        </label>
        <label className="block">
          持有人
          <input
            className={`${ASSET_INPUT} mt-1`}
            value={holder}
            onChange={(e) => {
              setHolder(e.target.value);
              setOperationId(crypto.randomUUID());
            }}
            maxLength={200}
          />
        </label>
        <label className="block">
          所在位置
          <input
            className={`${ASSET_INPUT} mt-1`}
            value={location}
            onChange={(e) => {
              setLocation(e.target.value);
              setOperationId(crypto.randomUUID());
            }}
            maxLength={200}
          />
        </label>
        <label className="block">
          持握手与朝向
          <input
            className={`${ASSET_INPUT} mt-1`}
            value={hand}
            onChange={(e) => {
              setHand(e.target.value);
              setOperationId(crypto.randomUUID());
            }}
            maxLength={200}
          />
        </label>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || busy || !condition.trim()}
            onClick={() => void create(false)}
          >
            保存状态并用于起始
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || busy || !condition.trim()}
            onClick={() => void create(true)}
          >
            保存状态并用于结束
          </Button>
        </div>
      </div>
    </details>
  );
}

function SceneAssetPlan({
  sceneId,
  bindingVersion,
  hasBindings,
  disabled,
  aspectRatio,
  plans,
  onRefresh,
}: {
  sceneId: string;
  bindingVersion: number;
  hasBindings: boolean;
  disabled: boolean;
  aspectRatio: string;
  plans: AssetPlanSnapshot[];
  onRefresh: () => Promise<void>;
}) {
  const [model, setModel] = useState({ configId: "", modelId: "" });
  const chooseModel = useCallback(
    (configId: string, modelId: string) => setModel({ configId, modelId }),
    []
  );
  const [preview, setPreview] = useState<AssetPlanSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID()
  );
  const plan = preview
    ? (plans.find((p) => p.id === preview.id) ?? preview)
    : plans[0];
  const stale =
    !!plan &&
    typeof plan.request.bindingVersion === "number" &&
    plan.request.bindingVersion !== bindingVersion;
  const create = async () => {
    setBusy(true);
    setError("");
    try {
      setPreview(
        await assetRequest<AssetPlanSnapshot>(
          `/api/scenes/${encodeURIComponent(sceneId)}/asset-generation-plans`,
          {
            ...model,
            expectedBindingVersion: bindingVersion,
            aspectRatio: ["1:1", "9:16", "16:9"].includes(aspectRatio)
              ? aspectRatio
              : "9:16",
          }
        )
      );
      setIdempotencyKey(crypto.randomUUID());
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "计划创建失败，请核对资产和模型能力"
      );
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      await assetRequest(
        `/api/asset-generation-plans/${encodeURIComponent(plan.id)}/confirm`,
        {
          expectedVersion: plan.version,
          planHash: plan.planHash,
          idempotencyKey,
        }
      );
      setPreview({ ...plan, status: "queued" });
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "确认失败，请核对状态");
    } finally {
      setBusy(false);
    }
  };
  const pause = async () => {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      await assetRequest(
        `/api/asset-generation-plans/${encodeURIComponent(plan.id)}/pause`,
        {}
      );
      setPreview({ ...plan, status: "paused" });
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "暂停失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="border-border space-y-3 border-t pt-3">
      <h4 className="text-xs font-medium">按固定资产生成本镜</h4>
      <ModelSelector
        category="IMAGE"
        value={model.configId}
        onChange={chooseModel}
        autoSelect
        disabled={disabled || busy}
        size="sm"
      />
      <Button
        size="sm"
        variant="outline"
        disabled={
          disabled || busy || !hasBindings || !model.configId || !model.modelId
        }
        onClick={() => void create()}
      >
        查看资产分镜生成计划
      </Button>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      {plan && (
        <div className="bg-secondary space-y-2 rounded-lg p-3 text-xs">
          <p>{assetStatus(plan.status)}</p>
          <p className="text-muted-foreground">
            {plan.request.modelId} · {plan.maxCalls} 次调用上限 ·{" "}
            {typeof plan.request.estimatedCredits === "number"
              ? `${plan.request.estimatedCredits} 平台积分`
              : "积分待核对"}
          </p>
          <p className="text-muted-foreground">
            供应商费用按其实际计费；已确认参考不会因上限不足被静默丢弃。
          </p>
          <p className="text-muted-foreground">
            {assetOutputSize(plan.request)}
          </p>
          {plan.error && <p className="text-amber-500">{plan.error}</p>}
          <AssetAttemptResolution plan={plan} onRefresh={onRefresh} />
          {stale && (
            <p className="text-amber-500">
              镜头绑定已更新，请重新查看生成计划。
            </p>
          )}
          {plan.status.toLowerCase() === "draft" && (
            <Button
              size="sm"
              disabled={disabled || busy || stale}
              onClick={() => void confirm()}
            >
              确认生成资产分镜图
            </Button>
          )}
          {[
            "queued",
            "claimed",
            "submitting",
            "running",
            "processing",
          ].includes(plan.status.toLowerCase()) && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void pause()}
            >
              暂停本镜后续生成
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
