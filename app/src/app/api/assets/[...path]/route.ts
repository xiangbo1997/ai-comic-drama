import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ReviseAssetVoiceZ } from "@/lib/assets/voice";
import {
  AdoptAssetZ,
  AssetGenerationInputZ,
  CopyAssetZ,
  CreateAssetVariantZ,
  ReviewAssetMediaZ,
  ReviseAssetZ,
  SelectAssetMediaZ,
} from "@/lib/assets/contracts";
import {
  adoptAsset,
  assetUsage,
  createAssetVariant,
  readAsset,
  registerAssetMedia,
  reviseAsset,
  reviseAssetVoice,
  reviewAssetMedia,
  selectAssetMedia,
  revokeAssetReview,
  copyAsset,
} from "@/services/assets/store";
import {
  assetApi,
  assetBody,
  assetBytes,
  AssetHttpError,
} from "@/services/assets/http";
import {
  createAssetGenerationPlan,
  queueAssetMainImage,
} from "@/services/assets/generation";
import { extractAssetCandidates } from "@/services/assets/extraction";
import {
  ASSET_IMAGE_MAX_BYTES,
  savePrivateAssetImage,
} from "@/services/assets/private-media";

type Context = { params: Promise<{ path: string[] }> };
const ExtractZ = z
  .object({
    projectId: z.string().min(1).max(160),
    llmConfigId: z.string().min(1).max(160),
  })
  .strict();
const UploadZ = z
  .object({
    variantId: z.string().min(1).max(160),
    expectedVersion: z.coerce.number().int().positive(),
    operationId: z.string().min(1).max(160),
  })
  .strict();

export async function GET(request: NextRequest, context: Context) {
  return assetApi(request, async (userId) => {
    const [id, action, extra] = (await context.params).path;
    if (!id || extra) throw new AssetHttpError("接口不存在", 404);
    if (!action) return readAsset(userId, id);
    if (action === "usage") return assetUsage(userId, id);
    if (action === "revisions") return (await readAsset(userId, id)).revisions;
    throw new AssetHttpError("接口不存在", 404);
  });
}
export async function PATCH(request: NextRequest, context: Context) {
  return assetApi(request, async (userId) => {
    const [id, action, extra] = (await context.params).path;
    if (!id || extra) throw new AssetHttpError("接口不存在", 404);
    if (action === "voice")
      return reviseAssetVoice(
        userId,
        id,
        ReviseAssetVoiceZ.parse(await assetBody(request))
      );
    if (action) throw new AssetHttpError("接口不存在", 404);
    return reviseAsset(
      userId,
      id,
      ReviseAssetZ.parse(await assetBody(request))
    );
  });
}
export async function POST(request: NextRequest, context: Context) {
  return assetApi(request, async (userId) => {
    const path = (await context.params).path;
    const [id, action, extra] = path;
    if (
      id &&
      action === "reviews" &&
      extra &&
      path[3] === "revoke" &&
      path.length === 4
    )
      return revokeAssetReview(userId, id, extra);
    if (!id || extra) throw new AssetHttpError("接口不存在", 404);
    if (id === "extract" && !action)
      return extractAssetCandidates(
        userId,
        ExtractZ.parse(await assetBody(request))
      );
    if (action === "media") {
      // 身份和版本先核对，再读取有界multipart；客户端不能选择存储路径或审核状态。
      const asset = await readAsset(userId, id);
      const raw = await assetBytes(request, ASSET_IMAGE_MAX_BYTES + 64 * 1024);
      if (
        !request.headers.get("content-type")?.startsWith("multipart/form-data;")
      )
        throw new AssetHttpError("请上传图片文件", 415);
      let form: FormData;
      try {
        form = await new NextResponse(new Uint8Array(raw), {
          headers: { "content-type": request.headers.get("content-type")! },
        }).formData();
      } catch {
        throw new AssetHttpError("上传格式无效");
      }
      const input = UploadZ.parse({
        variantId: form.get("variantId"),
        expectedVersion: form.get("expectedVersion"),
        operationId: form.get("operationId"),
      });
      if (asset.version !== input.expectedVersion)
        throw new AssetHttpError("资产已有新版本，请保留修改并重新读取", 409);
      if (!asset.revision.variants.some((v) => v.id === input.variantId))
        throw new AssetHttpError("变体不属于当前资产版本", 409);
      const file = form.get("file");
      if (
        !(file instanceof Blob) ||
        file.size > ASSET_IMAGE_MAX_BYTES ||
        !file.type.startsWith("image/")
      )
        throw new AssetHttpError("请上传大小合适的PNG、JPEG或WebP图片");
      let media;
      try {
        media = await savePrivateAssetImage(
          userId,
          Buffer.from(await file.arrayBuffer()),
          file.type
        );
      } catch {
        throw new AssetHttpError("图片无法解码、类型不符或超出尺寸限制");
      }
      return registerAssetMedia(userId, id, {
        ...input,
        ...media,
        source: "upload",
        receipt: { kind: "user-upload", aiStatus: "unknown" },
      });
    }
    const body = await assetBody(request);
    switch (action) {
      case "variants":
        return createAssetVariant(userId, id, CreateAssetVariantZ.parse(body));
      case "generate-main":
        return queueAssetMainImage(
          userId,
          id,
          z
            .object({
              expectedVersion: z.number().int().positive(),
              operationId: z.uuid(),
            })
            .strict()
            .parse(body)
        );
      case "generation-plans":
        return createAssetGenerationPlan(
          userId,
          id,
          AssetGenerationInputZ.parse(body)
        );
      case "select-media":
        return selectAssetMedia(userId, id, SelectAssetMediaZ.parse(body));
      case "reviews":
        return reviewAssetMedia(userId, id, ReviewAssetMediaZ.parse(body));
      case "adopt":
        return adoptAsset(userId, id, AdoptAssetZ.parse(body));
      case "copy":
        return copyAsset(userId, id, CopyAssetZ.parse(body));
      default:
        throw new AssetHttpError("接口不存在", 404);
    }
  });
}
