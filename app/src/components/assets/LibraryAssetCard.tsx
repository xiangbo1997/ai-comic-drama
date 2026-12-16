import Link from "next/link";
import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ImageIcon, Loader2, Upload, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ASSET_QUICK_VARIANTS,
  type AssetCardAction,
} from "@/lib/assets/authoring";
import { requestedAssetRatios } from "@/lib/assets/storyboard-intake";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";
import type { AssetPlanSnapshot, AssetSnapshot } from "@/lib/assets/types";
import {
  ASSET_LABEL,
  assetRequest,
  assetStatus,
  assetUrl,
  mediaIsReviewed,
  selectedAssetMedia,
  textField,
} from "./asset-api";

export function LibraryAssetCard({
  asset,
  onOpen,
  quickGenerate = false,
}: {
  asset: AssetSnapshot;
  quickGenerate?: boolean;
  onOpen: (action?: AssetCardAction, variantId?: string) => void;
}) {
  const variants = asset.revision.variants;
  const base =
    variants.find((variant) => variant.role === "base") ?? variants[0];
  const selected = selectedAssetMedia(base);
  const candidate = quickGenerate
    ? base?.media.find(
        (image) => image.technicalStatus === "valid" && !image.lateCandidate
      )
    : undefined;
  const media = candidate ?? selected;
  const active = asset.plans.find((plan) =>
    ["queued", "running", "unknown"].includes(plan.status.toLowerCase())
  );
  const quick = Object.entries(ASSET_QUICK_VARIANTS).filter(
    ([, option]) => option.kind === asset.kind
  );
  const summary =
    textField(
      asset.revision.definition[asset.kind === "prop" ? "material" : "layout"]
    ) || textField(asset.revision.definition.description);
  const primary =
    asset.kind === "prop"
      ? "生成道具主图"
      : asset.kind === "location"
        ? "生成主空景"
        : "生成角色定妆图";
  const isVisualLibrary = asset.kind !== "character";
  const derived = variants.filter((variant) => variant.id !== base?.id);

  return (
    <article className="border-border bg-card min-w-0 overflow-hidden rounded-xl border">
      <button
        type="button"
        aria-label={`打开${asset.name}`}
        onClick={() => onOpen()}
        className="bg-secondary hover:bg-accent flex aspect-[4/3] w-full items-center justify-center overflow-hidden"
      >
        {media ? (
          <img
            src={media.contentUrl}
            alt={`${asset.name}${media.id === selected?.id ? "选定参考" : "主图候选"}`}
            className="h-full w-full object-contain"
          />
        ) : (
          <span className="text-muted-foreground px-3 text-center text-xs">
            <ImageIcon className="mx-auto mb-2" size={26} />
            {base?.media.length
              ? `${base.media.length} 张主图候选，待选定`
              : "仅文字设定，尚未生成参考图"}
          </span>
        )}
      </button>
      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 font-semibold break-words">{asset.name}</h3>
          <span className="text-muted-foreground shrink-0 text-xs">
            {ASSET_LABEL[asset.kind]} · v{asset.revision.number}
          </span>
        </div>
        {summary && (
          <p className="text-muted-foreground line-clamp-2 text-sm wrap-break-word">
            {summary}
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          {media && media.id !== selected?.id
            ? "主图候选已生成 · 待选定"
            : selected
              ? mediaIsReviewed(selected)
                ? "主图已选 · 有用途批准"
                : "主图已选 · 待用途审核"
              : "主图未选"}
          {!quickGenerate && ` · ${asset.instances.length} 个作品实例`}
        </p>
        {!quickGenerate && active && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onOpen("generate", active.variantId)}
          >
            {assetStatus(active.status)} · 查看任务
          </Button>
        )}
        {quickGenerate && (
          <AssetMainImageActions asset={asset} onOpen={onOpen} />
        )}
        {asset.kind === "character" && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOpen("character-view")}
            >
              补角色视角
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOpen(CHARACTER_SHEET_INTENT)}
            >
              {ASSET_QUICK_VARIANTS[CHARACTER_SHEET_INTENT].label}
            </Button>
          </div>
        )}
        {isVisualLibrary && (
          <>
            {!quickGenerate && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => onOpen("generate", base?.id)}>
                  <Wand2 size={15} />
                  {primary}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onOpen("upload", base?.id)}
                >
                  <Upload size={15} />
                  上传参考图
                </Button>
              </div>
            )}
            <div className="flex flex-wrap gap-1">
              {quick.map(([action, { label }]) => (
                <Button
                  key={action}
                  size="sm"
                  variant="ghost"
                  onClick={() => onOpen(action as AssetCardAction)}
                >
                  {label}
                </Button>
              ))}
              {asset.kind === "location" && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onOpen("layout")}
                >
                  查看布局
                </Button>
              )}
            </div>
            {derived.length > 0 && (
              <div className="flex flex-wrap gap-1" aria-label="已建视觉版本">
                {derived.slice(0, 4).map((variant) => (
                  <Button
                    key={variant.id}
                    size="sm"
                    variant="outline"
                    className="max-w-full truncate"
                    onClick={() => onOpen("generate", variant.id)}
                  >
                    {variant.name}
                  </Button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </article>
  );
}

export function AssetMainImageActions({
  asset,
  disabled = false,
  onOpen,
  onSubmitting,
}: {
  asset: AssetSnapshot;
  disabled?: boolean;
  onOpen: (action: AssetCardAction, variantId?: string) => void;
  onSubmitting?: (submitting: boolean) => void;
}) {
  const base =
    asset.revision.variants.find((variant) => variant.role === "base") ??
    asset.revision.variants[0];
  const primary =
    asset.kind === "prop"
      ? "生成道具主图"
      : asset.kind === "location"
        ? "生成主空景"
        : "生成角色定妆图";
  const client = useQueryClient();
  const operation = useRef<string>(null);
  const [submitted, setSubmitted] = useState<AssetPlanSnapshot>();
  const generate = useMutation({
    mutationFn: () => {
      operation.current ??= crypto.randomUUID();
      return assetRequest<AssetPlanSnapshot>(
        `${assetUrl(asset.id)}/generate-main`,
        {
          expectedVersion: asset.version,
          operationId: operation.current,
        }
      );
    },
    onSuccess: (plan) => {
      operation.current = null;
      setSubmitted(plan);
    },
    onMutate: () => onSubmitting?.(true),
    onSettled: async () => {
      try {
        await Promise.all([
          client.invalidateQueries({ queryKey: ["assets"] }),
          client.invalidateQueries({ queryKey: ["asset", asset.id] }),
        ]);
      } finally {
        onSubmitting?.(false);
      }
    },
  });
  const mainPlans = asset.plans.filter(
    (plan) =>
      plan.variantId === base?.id &&
      plan.request.target !== "scene" &&
      plan.status !== "DRAFT"
  );
  const main =
    mainPlans.find((plan) =>
      ["QUEUED", "RUNNING", "UNKNOWN"].includes(plan.status)
    ) ??
    (submitted && !mainPlans.some(({ id }) => id === submitted.id)
      ? submitted
      : mainPlans[0]);
  const generating =
    generate.isPending || ["QUEUED", "RUNNING"].includes(main?.status ?? "");
  const unknown = main?.status === "UNKNOWN";
  const failed = ["FAILED", "NEEDS_REVIEW", "PAUSED", "CANCELLED"].includes(
    main?.status ?? ""
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={disabled || !base || generating || unknown}
          onClick={() => generate.mutate()}
        >
          {generating ? (
            <Loader2 size={15} className="animate-spin" />
          ) : (
            <Wand2 size={15} />
          )}
          {generating ? `正在${primary}…` : failed ? `重试${primary}` : primary}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || generating}
          onClick={() => onOpen("upload", base?.id)}
        >
          <Upload size={15} /> 上传参考图
        </Button>
      </div>
      {generating && (
        <p role="status" className="text-muted-foreground text-xs">
          {main?.status === "QUEUED"
            ? "正在排队，出图后可在参考图中查看。"
            : "图片生成中，刷新后可继续查看。"}
        </p>
      )}
      {!generating && main?.status === "COMPLETED" && (
        <p role="status" className="text-muted-foreground text-xs">
          出图完成，可查看候选并选为主图。
        </p>
      )}
      {generate.error && (
        <p role="alert" className="text-destructive text-sm">
          {generate.error.message}{" "}
          {generate.error.message.includes("图像模型") && (
            <Link href="/settings/ai-models" className="underline">
              打开模型设置
            </Link>
          )}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-destructive text-sm">
          {main?.error ||
            main?.jobs.find((job) => job.error)?.error ||
            `${assetStatus(main!.status)}，可在此重试。`}
        </p>
      )}
      {unknown && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => onOpen("generate", base?.id)}
        >
          结果待核对 · 查看任务
        </Button>
      )}
      {!generating && !unknown && (
        <p className="text-muted-foreground text-xs">
          默认图像模型 · 1 张 · 建议{" "}
          {
            requestedAssetRatios(
              asset.kind,
              asset.name,
              asset.revision.definition,
              !!asset.projectId
            )[0]
          }
        </p>
      )}
      <Button
        size="sm"
        variant="ghost"
        disabled={generating}
        onClick={() => onOpen("generate", base?.id)}
      >
        生成设置与历史
      </Button>
    </div>
  );
}
