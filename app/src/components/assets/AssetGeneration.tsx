"use client";
import { UNKNOWN_REVIEW_HOURS } from "@/lib/billing";
import { useCallback, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ImageAspectOptions } from "./ImageAspectOptions";
import { requestedAssetRatios } from "@/lib/assets/storyboard-intake";
import {
  CHARACTER_SHEET_INTENT,
  CHARACTER_SHEET_LABEL,
  CHARACTER_SHEET_RATIOS,
} from "@/lib/assets/character-sheet";
import { Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModelSelector } from "@/components/ai-models/model-selector";
import {
  ASSET_FRAMINGS,
  characterViewFraming,
  type AssetImageOption,
  type AssetImageRatio,
} from "@/lib/assets/image-options";
import type {
  AssetPlanSnapshot,
  AssetSnapshot,
  AssetVariantSnapshot,
} from "@/lib/assets/types";
import {
  ASSET_INPUT,
  ASSET_PANEL,
  assetRequest,
  assetStatus,
  assetUrl,
} from "./asset-api";

export function AssetGeneration({
  asset,
  variant,
  disabled,
  onRefresh,
  uploadFirst = false,
}: {
  asset: AssetSnapshot;
  variant: AssetVariantSnapshot;
  disabled: boolean;
  onRefresh: () => Promise<void>;
  uploadFirst?: boolean;
}) {
  const characterSheet = variant.axes.intent === CHARACTER_SHEET_INTENT;
  const [model, setModel] = useState({ configId: "", modelId: "" });
  const chooseModel = useCallback(
    (configId: string, modelId: string) => setModel({ configId, modelId }),
    []
  );
  const [count, setCount] = useState(1);
  const [requestedRatio, setRequestedRatio] = useState<AssetImageRatio>();
  const [framing, setFraming] = useState<string>(
    characterSheet
      ? CHARACTER_SHEET_LABEL
      : variant.axes.intent === "character-view"
        ? characterViewFraming(String(variant.axes.view ?? ""))
        : variant.axes.intent === "prop-hold"
          ? "持握尺度"
          : variant.axes.intent === "prop-view"
            ? "指定视角"
            : ASSET_FRAMINGS[asset.kind][0]
  );
  const [additionalPrompt, setAdditionalPrompt] = useState("");
  const [referenceMediaId, setReferenceMediaId] = useState("");
  const optionsQuery = useQuery({
    queryKey: ["asset-image-options", model.configId, model.modelId],
    queryFn: () =>
      assetRequest<{ options: AssetImageOption[]; maxReferences: number }>(
        `/api/assets/image-options?${new URLSearchParams(model)}`
      ),
    enabled: !!model.configId && !!model.modelId,
    retry: false,
  });
  const options = (optionsQuery.data?.options ?? []).filter(
    ({ value }) =>
      !characterSheet || CHARACTER_SHEET_RATIOS.some((ratio) => ratio === value)
  );
  const prefer = characterSheet
    ? CHARACTER_SHEET_RATIOS
    : !asset.projectId &&
        asset.kind === "character" &&
        variant.axes.axis === "造型"
      ? ["9:16", "2:3", "4:7"]
      : requestedAssetRatios(
          asset.kind,
          asset.name,
          asset.revision.definition,
          !!asset.projectId
        );
  const option =
    options.find((item) => item.value === requestedRatio) ??
    prefer
      .map((ratio) => options.find((item) => item.value === ratio))
      .find(Boolean) ??
    options[0];
  const uploadReferences =
    variant.role === "base"
      ? variant.media.filter(
          (m) => m.source === "upload" && m.technicalStatus === "valid"
        )
      : [];
  const requiredReferences =
    variant.parentMediaIds.length + Number(!!referenceMediaId);
  const incompatible =
    optionsQuery.data && requiredReferences > optionsQuery.data.maxReferences;
  const [preview, setPreview] = useState<AssetPlanSnapshot | null>(null);
  const [error, setError] = useState("");
  const [action, setAction] = useState<
    "preview" | "confirm" | "pause" | "resolve" | null
  >(null);
  const busy = action !== null;
  const submitting = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const keys = useRef(new Map<string, string>());
  const [resolveNotes, setResolveNotes] = useState<Record<string, string>>({});
  const plans = asset.plans.filter(
    (p) => p.variantId === variant.id && p.request.target !== "scene"
  );
  const visiblePlans =
    preview && !plans.some((p) => p.id === preview.id)
      ? [preview, ...plans]
      : plans;
  const active = visiblePlans.find((p) =>
    ["QUEUED", "RUNNING"].includes(p.status.toUpperCase())
  );
  const unknown = visiblePlans.find(
    (p) => p.status.toUpperCase() === "UNKNOWN"
  );
  const plan =
    active ??
    unknown ??
    (preview ? (plans.find((p) => p.id === preview.id) ?? preview) : plans[0]);
  const configChanged =
    plan?.status.toLowerCase() === "draft" &&
    (plan.request.configId !== model.configId ||
      plan.request.modelId !== model.modelId ||
      plan.request.count !== count ||
      plan.request.aspectRatio !== option?.value ||
      plan.request.framing !== framing ||
      (plan.request.additionalPrompt ?? "") !== additionalPrompt.trim() ||
      (plan.request.referenceMediaId ?? "") !== referenceMediaId);
  const locked = disabled || busy || !!active || !!unknown;
  const start = (next: NonNullable<typeof action>) => {
    if (submitting.current) return false;
    submitting.current = true;
    setAction(next);
    setError("");
    return true;
  };
  const finish = () => {
    submitting.current = false;
    setAction(null);
  };
  const createPlan = async () => {
    if (!option || !start("preview")) return;
    try {
      const p = await assetRequest<AssetPlanSnapshot>(
        assetUrl(asset.id) + "/generation-plans",
        {
          variantId: variant.id,
          expectedVersion: asset.version,
          configId: model.configId,
          modelId: model.modelId,
          count,
          aspectRatio: option.value,
          framing,
          additionalPrompt: additionalPrompt.trim(),
          ...(referenceMediaId ? { referenceMediaId } : {}),
        }
      );
      setPreview(p);
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "计划创建失败");
    } finally {
      finish();
    }
  };
  const confirm = async (p: AssetPlanSnapshot) => {
    if (configChanged || !start("confirm")) return;
    try {
      if (!keys.current.has(p.id)) keys.current.set(p.id, crypto.randomUUID());
      const result = await assetRequest<AssetPlanSnapshot>(
        `/api/asset-generation-plans/${encodeURIComponent(p.id)}/confirm`,
        {
          expectedVersion: p.version,
          planHash: p.planHash,
          idempotencyKey: keys.current.get(p.id),
        }
      );
      if (result?.id === p.id) setPreview(result);
      await onRefresh();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "未能确认计划，请核对状态后重试"
      );
    } finally {
      finish();
    }
  };
  const pause = async (p: AssetPlanSnapshot) => {
    if (!start("pause")) return;
    try {
      const result = await assetRequest<AssetPlanSnapshot>(
        `/api/asset-generation-plans/${encodeURIComponent(p.id)}/pause`,
        {}
      );
      if (result?.id === p.id) setPreview(result);
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "暂停失败，请重新读取状态");
    } finally {
      finish();
    }
  };
  const upload = async () => {
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("variantId", variant.id);
      body.set("expectedVersion", String(asset.version));
      body.set("operationId", operationId);
      await assetRequest(assetUrl(asset.id) + "/media", body);
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      setOperationId(crypto.randomUUID());
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "上传失败，请保留原文件后重试");
    } finally {
      setUploading(false);
    }
  };
  const resolve = async (
    attemptId: string,
    outcome: "keep_unknown" | "confirmed_failed"
  ) => {
    if (!start("resolve")) return;
    try {
      await assetRequest(
        `/api/asset-attempts/${encodeURIComponent(attemptId)}/resolve-unknown`,
        { outcome, note: resolveNotes[attemptId]?.trim() }
      );
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "核对记录保存失败");
    } finally {
      finish();
    }
  };
  const credits =
    plan &&
    [
      plan.request.totalCredits,
      plan.request.estimatedCredits,
      plan.request.creditCost,
    ].find((n) => typeof n === "number");
  const uploadPanel = (
    <div className="border-border space-y-3 border-t pt-4">
      <h4 className="text-sm font-medium">传自己的图</h4>
      <p className="text-muted-foreground text-xs">
        PNG、JPG 或 WebP，不超过 20 MB。传好以后在上面点“就用这张”。
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="上传参考图片"
          className="text-muted-foreground file:bg-secondary file:text-foreground min-w-0 flex-1 text-xs file:mr-3 file:rounded-md file:border-0 file:px-3 file:py-2"
          disabled={disabled || uploading}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setOperationId(crypto.randomUUID());
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || uploading || !file}
          onClick={() => void upload()}
        >
          <Upload size={14} />
          {uploading ? "正在上传…" : "上传"}
        </Button>
      </div>
    </div>
  );
  return (
    <section className={`${ASSET_PANEL} space-y-5`} aria-label="出图设置">
      {uploadFirst && uploadPanel}
      <div>
        <h3 className="font-medium">自己挑模型和张数</h3>
        <p className="text-muted-foreground mt-1 text-xs">
          出好以后在上面挑一张，点“就用这张”。
        </p>
      </div>
      <div className="grid items-end gap-4 sm:grid-cols-3">
        <div>
          <p className="mb-2 text-sm">图片模型</p>
          <ModelSelector
            category="IMAGE"
            value={model.configId}
            onChange={chooseModel}
            autoSelect
            disabled={locked}
          />
        </div>
        <label className="block text-sm">
          取景
          <select
            className={`${ASSET_INPUT} mt-1`}
            value={framing}
            disabled={locked || characterSheet}
            onChange={(event) => setFraming(event.target.value)}
          >
            {(characterSheet
              ? [CHARACTER_SHEET_LABEL]
              : variant.axes.intent === "prop-hold"
                ? ["持握尺度"]
                : ASSET_FRAMINGS[asset.kind]
            ).map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          出几张
          <select
            className={`${ASSET_INPUT} mt-1`}
            value={count}
            disabled={locked}
            onChange={(event) => setCount(Number(event.target.value))}
          >
            {[1, 2, 3, 4].map((value) => (
              <option value={value} key={value}>
                {value} 张
              </option>
            ))}
          </select>
        </label>
      </div>
      {optionsQuery.isFetching && (
        <p role="status" className="text-muted-foreground text-xs">
          正在读取这个模型能出的尺寸…
        </p>
      )}
      {optionsQuery.error && (
        <p role="alert" className="text-destructive text-xs">
          {optionsQuery.error.message}。请换一个图片模型。
        </p>
      )}
      {characterSheet && optionsQuery.data && !options.length && (
        <p role="status" className="text-sm text-amber-600">
          这个模型画不了横图，请换一个。
        </p>
      )}
      <ImageAspectOptions
        options={options}
        value={option?.value}
        disabled={locked}
        onChange={setRequestedRatio}
      />
      {uploadReferences.length > 0 && (
        <label className="block text-sm">
          照着哪张图画
          <select
            className={`${ASSET_INPUT} mt-1`}
            value={referenceMediaId}
            disabled={locked}
            onChange={(event) => setReferenceMediaId(event.target.value)}
          >
            <option value="">不照图，按文字画</option>
            {uploadReferences.map((media, index) => (
              <option key={media.id} value={media.id}>
                上传图片 {index + 1} · {media.width} × {media.height}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block text-sm">
        还有什么要求（可以不写）
        <textarea
          rows={2}
          className={`${ASSET_INPUT} mt-1`}
          maxLength={2000}
          value={additionalPrompt}
          disabled={locked}
          onChange={(event) => setAdditionalPrompt(event.target.value)}
        />
      </label>
      {incompatible && (
        <p role="alert" className="text-sm text-amber-600">
          这个模型不能照着主图画，请换一个支持参考图的。
        </p>
      )}
      <Button
        variant="outline"
        disabled={locked || !option || incompatible}
        onClick={() => void createPlan()}
      >
        {action === "preview" && <Loader2 className="animate-spin" size={15} />}
        {action === "preview" ? "正在算价钱…" : "先报价"}
      </Button>
      {configChanged && (
        <p role="status" className="text-sm text-amber-600">
          设置改过了，请重新报价。
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {plan && (
        <div
          className="border-border space-y-4 rounded-xl border p-4"
          aria-label="报价和进度"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-medium">
              {variant.role === "base" ? "主图" : variant.name}，
              {plan.request.count} 张
            </h4>
            <p
              className={
                plan.status.toLowerCase() === "unknown"
                  ? "text-sm text-amber-500"
                  : "text-primary text-sm"
              }
            >
              {assetStatus(plan.status)}
            </p>
          </div>
          <p className="text-sm">
            {typeof credits === "number" && (
              <strong>花 {credits} 积分。</strong>
            )}{" "}
            用 {plan.request.modelId}，
            {String(plan.request.aspectLabel ?? plan.request.aspectRatio)}。
            {plan.request.planned.length > 0 &&
              `照着 ${plan.request.planned.length} 张图画。`}
          </p>
          <details className="text-xs">
            <summary className="text-muted-foreground cursor-pointer">
              看看发给图片模型的原话
            </summary>
            <p className="bg-secondary mt-2 max-h-64 overflow-auto rounded-lg p-3 break-words whitespace-pre-wrap">
              {plan.request.prompt}
            </p>
          </details>
          {plan.error && <p className="text-sm text-amber-500">{plan.error}</p>}
          <div className="flex flex-wrap gap-2">
            {active && (
              <Button disabled>
                <Loader2 size={15} className="animate-spin" />
                正在出图…
              </Button>
            )}
            {plan.status.toLowerCase() === "draft" && (
              <Button
                disabled={disabled || busy || configChanged}
                onClick={() => void confirm(plan)}
              >
                {action === "confirm" && (
                  <Loader2 size={15} className="animate-spin" />
                )}
                {action === "confirm"
                  ? "正在提交…"
                  : `同意，出 ${plan.request.count} 张`}
              </Button>
            )}
            {[
              "queued",
              "claimed",
              "submitting",
              "running",
              "processing",
              "response_saved",
              "committing",
            ].includes(plan.status.toLowerCase()) && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void pause(plan)}
              >
                {action === "pause" ? "正在停…" : "剩下的先不出"}
              </Button>
            )}
          </div>
          <p className="text-muted-foreground text-xs">
            关掉页面也会接着出。点“剩下的先不出”只停还没开始的，已经在画的不退。
          </p>
          {plan.jobs.map((job) => (
            <div
              key={job.id}
              className="border-border space-y-2 border-t pt-2 text-xs"
            >
              <p>
                第 {job.ordinal + 1} 张 · {assetStatus(job.status)}
                {job.error ? ` · ${job.error}` : ""}
              </p>
              {job.attempts
                .filter((a) => a.status.toLowerCase() === "unknown")
                .map((a) => (
                  <div
                    key={a.id}
                    className="space-y-2 rounded-lg bg-amber-500/10 p-3"
                  >
                    <p className="text-amber-500">
                      图片服务没有回话，不会自动再画，积分先留着。超过
                      {UNKNOWN_REVIEW_HOURS} 小时会转人工核对。
                    </p>
                    <label className="block">
                      你查到的结果
                      <textarea
                        className={`${ASSET_INPUT} mt-1`}
                        value={resolveNotes[a.id] ?? ""}
                        onChange={(e) =>
                          setResolveNotes((v) => ({
                            ...v,
                            [a.id]: e.target.value,
                          }))
                        }
                        placeholder="先去图片服务的后台看看这张有没有画出来"
                        maxLength={1000}
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || !resolveNotes[a.id]?.trim()}
                        onClick={() => void resolve(a.id, "keep_unknown")}
                      >
                        先记下，还不确定
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || !resolveNotes[a.id]?.trim()}
                        onClick={() => void resolve(a.id, "confirmed_failed")}
                      >
                        确定没画出来
                      </Button>
                    </div>
                  </div>
                ))}
            </div>
          ))}
        </div>
      )}
      {plans.length > 1 && (
        <details className="text-xs">
          <summary className="text-muted-foreground cursor-pointer">
            以前的出图记录（{plans.length}）
          </summary>
          <div className="mt-3 space-y-2">
            {plans.map((p) => (
              <Button
                key={p.id}
                variant="ghost"
                className="flex w-full justify-between text-xs"
                onClick={() => setPreview(p)}
              >
                <span>
                  {new Date(p.createdAt).toLocaleString("zh-CN")} ·{" "}
                  {p.request.count} 张
                </span>
                <span>{assetStatus(p.status)}</span>
              </Button>
            ))}
          </div>
        </details>
      )}
      {!uploadFirst && uploadPanel}
    </section>
  );
}
