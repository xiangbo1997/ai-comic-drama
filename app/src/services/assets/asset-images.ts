import {
  approvedImage,
  baseVariant,
  candidateImages,
  variantState,
} from "@/lib/assets/episode-progress";
import { ASSET_FRAMINGS } from "@/lib/assets/image-options";
import {
  CHARACTER_SHEET_INTENT,
  CHARACTER_SHEET_RATIOS,
} from "@/lib/assets/character-sheet";
import {
  LOOK_CHOICES,
  lookAxes,
  lookName,
  lookNeedsText,
  type LookKind,
} from "@/lib/assets/looks";
import { requestedAssetRatios } from "@/lib/assets/storyboard-intake";
import type { AssetSnapshot, AssetVariantSnapshot } from "@/lib/assets/types";
import { prisma } from "@/lib/prisma";
import { VISUAL_STYLES } from "@/lib/screenplay/visual-styles";
import { stableHash } from "@/lib/stable-hash";
import { getSystemConfigs } from "@/lib/system-config";
import type { ImageQuote } from "./episode-make";
import {
  createAssetGenerationPlan,
  defaultAssetImageModel,
  queueAssetMainImage,
} from "./generation";
import { assetImageOptions } from "./generation-provider";
import {
  assetCandidateHash,
  AssetStoreError,
  confirmAssetPlan,
  createAssetVariant,
  readAsset,
} from "./store";

function variantOf(asset: AssetSnapshot, variantId?: string) {
  const variant = variantId
    ? asset.revision.variants.find(({ id }) => id === variantId)
    : baseVariant(asset);
  if (!variant) throw new AssetStoreError("样子改过了，请刷新后再出图。", 409);
  return variant;
}

/** 出图跟着作品的画风走。 */
async function styleOf(userId: string, asset: AssetSnapshot) {
  const { workspaceId } = asset.revision.source;
  if (typeof workspaceId !== "string") return "";
  const work = await prisma.writingWorkspace.findFirst({
    where: { id: workspaceId, userId },
    select: { settings: true },
  });
  const { style } = (work?.settings ?? {}) as { style?: string };
  return VISUAL_STYLES.find(({ value }) => value === style)?.label ?? "";
}

async function prepare(userId: string, assetId: string, variantId?: string) {
  const asset = await readAsset(userId, assetId);
  const variant = variantOf(asset, variantId);
  const state = variantState(asset, variant);
  if (state === "drawing")
    throw new AssetStoreError("这张正在出图，等它出来再说。", 409);
  if (state === "unknown")
    throw new AssetStoreError("上次出图没收到结果，先核对，免得花两次。", 409);
  const [{ configId, config }, prices, user] = await Promise.all([
    defaultAssetImageModel(userId),
    getSystemConfigs(),
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { credits: true },
    }),
  ]);
  const price =
    variant.role === "base"
      ? prices.COST_IMAGE_NORMAL
      : prices.COST_IMAGE_WITH_REF;
  const redraw = variant.media.some(
    ({ technicalStatus }) => technicalStatus === "valid"
  );
  const hash = redraw ? assetCandidateHash(variant, variant.media) : undefined;
  const quote: ImageQuote = {
    token: stableHash([
      asset.id,
      asset.version,
      variant.id,
      hash ?? "",
      configId,
      config.model,
      price,
    ]),
    items: [
      {
        id: variant.id,
        name: variant.role === "base" ? asset.name : variant.name,
        redraw,
      },
    ],
    model: config.model,
    price,
    total: price,
    credits: user.credits,
  };
  return { asset, variant, quote, configId, config, hash };
}

/** 给一样素材的主图或某个样子报价，不花积分。 */
export const quoteAssetImage = async (
  userId: string,
  assetId: string,
  variantId?: string
) => (await prepare(userId, assetId, variantId)).quote;

/** 作者同意报价后出一张。 */
export async function makeAssetImage(
  userId: string,
  assetId: string,
  input: { variantId?: string; token: string; operationId: string }
) {
  const { asset, variant, quote, configId, config, hash } = await prepare(
    userId,
    assetId,
    input.variantId
  );
  if (quote.token !== input.token)
    throw new AssetStoreError("样子、价格或模型变了，请重新报价。", 409);
  if (quote.credits < quote.total)
    throw new AssetStoreError(
      `要花 ${quote.total} 积分，现在只有 ${quote.credits} 积分。还没有提交，也没有扣积分。`,
      402
    );
  const style = await styleOf(userId, asset);
  if (variant.role === "base")
    return queueAssetMainImage(userId, asset.id, {
      expectedVersion: asset.version,
      operationId: input.operationId,
      quote: {
        configId,
        model: quote.model,
        price: quote.price,
        style,
        redrawCandidateHash: hash,
        ...(asset.kind === "character" && { layout: "sheet" as const }),
      },
    });
  const sheet = variant.axes.intent === CHARACTER_SHEET_INTENT;
  const options = assetImageOptions(config);
  const wanted: readonly string[] = sheet
    ? CHARACTER_SHEET_RATIOS
    : asset.kind === "character" && variant.axes.axis === "造型"
      ? ["9:16", "2:3", "4:7"]
      : requestedAssetRatios(
          asset.kind,
          asset.name,
          asset.revision.definition,
          !!asset.projectId
        );
  const option =
    wanted
      .map((ratio) => options.find(({ value }) => value === ratio))
      .find(Boolean) ?? (sheet ? undefined : options[0]);
  if (!option)
    throw new AssetStoreError(
      "现在的图片模型画不了横图，请换一个图片模型。",
      400
    );
  const plan = await createAssetGenerationPlan(userId, asset.id, {
    variantId: variant.id,
    expectedVersion: asset.version,
    configId,
    modelId: config.model,
    count: 1,
    aspectRatio: option.value,
    framing: framingOf(asset, variant),
    ...(style && { additionalPrompt: `全剧风格：${style}` }),
  });
  if (plan.request.maxCredits !== quote.price)
    throw new AssetStoreError("图像单价已变化，请重新报价。", 409);
  return confirmAssetPlan(
    userId,
    plan.id,
    {
      expectedVersion: plan.version,
      planHash: plan.planHash,
      idempotencyKey: `look:${variant.id}:${input.operationId}`,
    },
    hash ? { candidateHash: hash } : "missing"
  );
}

/** 视角和四栏图的取景由出图服务按说明定，这里不再指定。 */
function framingOf(asset: AssetSnapshot, variant: AssetVariantSnapshot) {
  const { intent } = variant.axes;
  if (intent === "prop-hold") return "持握尺度";
  if (intent === "prop-view") return "指定视角";
  if (intent === "character-view" || intent === CHARACTER_SHEET_INTENT) return;
  return ASSET_FRAMINGS[asset.kind][0];
}

/** 在主图基础上加一个样子：换装、换角度、换时间、变样之后。 */
export async function addAssetLook(
  userId: string,
  asset: AssetSnapshot,
  input: { kind: LookKind; text: string; name?: string; operationId: string }
) {
  if (!LOOK_CHOICES[asset.kind].some(({ value }) => value === input.kind))
    throw new AssetStoreError("这一样不能做这种样子。", 400);
  if (lookNeedsText(input.kind) && !input.text.trim())
    throw new AssetStoreError("写一句要变成什么样。", 400);
  const main = approvedImage(asset);
  if (!main)
    throw new AssetStoreError(
      candidateImages(asset).length
        ? "先在主图上点“就用这张”，再加别的样子，这样才认得出是同一个。"
        : "先有主图，再加别的样子，这样才认得出是同一个。",
      409
    );
  return createAssetVariant(userId, asset.id, {
    expectedVersion: asset.version,
    revisionId: asset.currentRevisionId,
    name: input.name?.trim() || lookName(input.kind, input.text),
    axes: lookAxes(input.kind, input.text),
    parentMediaIds: [main.id],
    operationId: input.operationId,
  });
}
