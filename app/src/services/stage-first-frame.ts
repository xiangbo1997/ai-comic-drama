import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getUserImageConfig } from "@/lib/ai-config";
import { contentSafetyMiddleware } from "@/lib/content-safety";
import { chargeCredits, InsufficientCreditsError } from "@/lib/credits";
import {
  colorName,
  directorStageSchema,
  stageSummary,
} from "@/lib/director-stage";
import { prisma } from "@/lib/prisma";
import {
  STAGE_FRAME_PURPOSE,
  stageFrameReferences,
  type StageFrameQuote,
} from "@/lib/stage-media";
import { getSystemConfigs } from "@/lib/system-config";
import { videoBoardCardSchema } from "@/lib/video-board";
import type { VideoBoardReference } from "@/lib/video-board-references";
import type { AssetReferenceEntry } from "@/lib/assets/types";
import {
  assetImageCapability,
  AssetProviderError,
  compileAssetImageRequest,
  submitAssetImageRequest,
} from "@/services/assets/generation-provider";
import {
  loadGeneratedAssetImage,
  readPrivateAssetImage,
  savePrivateAssetImage,
} from "@/services/assets/private-media";
import { WritingHttpError } from "@/services/screenplay/errors";
import {
  readVideoBoardUpload,
  resolveVideoBoardImage,
} from "@/services/video-board-media";
import { requireVideoBoardProject } from "./video-board-store";

const shared = {
  // 还没保存的改动也能先画，所以带着整张卡，素材权限在服务端重新核对。
  card: videoBoardCardSchema,
  stage: directorStageSchema,
  shot: z.number().int().min(0).max(149),
};
export const stageFrameRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("quote"), ...shared }).strict(),
  z
    .object({
      action: z.literal("create"),
      ...shared,
      operationId: z.string().uuid(),
      // 白模图先按普通图片传上来，这里只收编号。
      guideId: z.string().uuid(),
      expectedCost: z.number().int().nonnegative(),
      hash: z.string().min(1).max(200),
    })
    .strict(),
]);
type Input = z.infer<typeof stageFrameRequestSchema>;
type Create = Extract<Input, { action: "create" }>;

async function plan(
  userId: string,
  { card, stage, shot }: Pick<Input, "card" | "stage" | "shot">,
  guide: { id: string; contentHash: string }
) {
  if (!stage.shots[shot]) throw new WritingHttpError("没有这个镜头。", 400);
  const [config, prices] = await Promise.all([
    getUserImageConfig(userId),
    getSystemConfigs(),
  ]);
  if (!config)
    throw new WritingHttpError(
      "还没有配置图片模型，先去模型配置里加一个。",
      409
    );
  const cost = prices.COST_IMAGE_WITH_REF;
  if (!Number.isSafeInteger(cost) || cost < 0)
    throw new WritingHttpError("现在算不出价钱，请稍后再试。", 503);
  let capacity: number;
  try {
    capacity = assetImageCapability(config).maxReferences;
  } catch (error) {
    throw new WritingHttpError((error as Error).message, 409);
  }
  if (capacity < 2)
    throw new WritingHttpError(
      "现在用的图片模型收不了参考图，画不出照着白模的首帧。请换一个能带参考图的图片模型。",
      409
    );
  const inside = new Set(stage.shots[shot].people.map(({ id }) => id));
  const people = stage.people.filter(({ id }) => inside.has(id));
  const { used, skipped } = stageFrameReferences(
    card,
    people.map(({ name }) => name),
    capacity - 1
  );
  const mapped = (ref: VideoBoardReference, order: number) =>
    `图${order + 2} 是${ref.kind === "location" ? "场景" : ref.kind === "prop" ? "道具" : ""}${ref.name}`;
  const summary = stageSummary(stage, shot, card.aspectRatio);
  const direction = card.direction?.shots[shot];
  const prompt = [
    "制作一张真人实拍电影的起始画面，定格在动作开始之前。",
    "图1 是灰模构图。严格照它的镜头角度、远近、透视，以及每个人的位置、大小、姿势和朝向。灰色房间和彩色假人只是占位，成图里不能出现假人、纯色皮肤、网格地面和灰色背景。",
    used.length && used.map(mapped).join("，") + "。",
    people.length
      ? "假人对应的真人：" +
        people
          .map((person) => {
            const at = used.findIndex(
              (ref) => ref.kind === "character" && ref.name === person.name
            );
            return `${colorName(person.color)}的是${person.name}${at < 0 ? "" : `，长相、发型和衣服照图${at + 2}`}`;
          })
          .join("；") +
        "。只出现这几个人。"
      : "画面里没有人。",
    summary.people.join("。"),
    "镜头：" + summary.camera,
    direction?.stateBefore &&
      `环境：${direction.stateBefore.background}，光线：${direction.stateBefore.light}`,
    direction?.stateBefore?.props.length &&
      "道具：" +
        direction.stateBefore.props
          .map((prop) =>
            [prop.name, prop.holder && prop.holder + "拿着", prop.state]
              .filter(Boolean)
              .join(" ")
          )
          .join("，"),
    "多角度的人物图只表示一个人。不要分栏、文字、字幕和水印。",
  ]
    .filter(Boolean)
    .join("\n");
  const entry = (
    ref: VideoBoardReference,
    order: number
  ): AssetReferenceEntry => ({
    role: ref.kind!,
    mediaId: ref.mediaId!,
    assetId: ref.assetId ?? ref.mediaId!,
    variantId: ref.variantId ?? "upload",
    revisionId: ref.revisionId ?? "upload",
    contentHash: ref.contentHash!,
    purpose: ref.purpose ?? ref.name,
    order,
    required: true,
  });
  const references = [
    {
      role: "location",
      mediaId: `upload:${guide.id}`,
      assetId: `upload:${guide.id}`,
      variantId: "upload",
      revisionId: "upload",
      contentHash: guide.contentHash,
      purpose: "灰模构图",
      order: 0,
      required: true,
    } satisfies AssetReferenceEntry,
    ...used.map((ref, i) => entry(ref, i + 1)),
  ];
  const compiled = compileAssetImageRequest({
    prompt,
    config,
    references,
    aspectRatio: card.aspectRatio as Parameters<
      typeof compileAssetImageRequest
    >[0]["aspectRatio"],
  });
  return { config, cost, used, skipped, compiled };
}

// 报价时白模图还没传，先用固定的占位算。
const PENDING = { id: "pending", contentHash: "pending" };
export async function quoteStageFrame(
  userId: string,
  projectId: string,
  input: Pick<Input, "card" | "stage" | "shot">
): Promise<StageFrameQuote> {
  await requireVideoBoardProject(userId, projectId);
  const { cost, used, skipped, compiled } = await plan(userId, input, PENDING);
  return {
    cost,
    model: compiled.model,
    used: used.map(({ name }) => name),
    skipped: skipped.map(({ name }) => name),
    hash: compiled.inputHash,
  };
}

const flying = new Map<
  string,
  Promise<{ reference: VideoBoardReference; cost: number }>
>();
/** 画好、存好以后才扣积分。同一个操作编号只画一次、只扣一次。 */
export function createStageFrame(
  userId: string,
  projectId: string,
  input: Create
) {
  const key = [userId, projectId, input.operationId].join(":");
  const running = flying.get(key);
  if (running) return running;
  const job = create(userId, projectId, input).finally(() =>
    flying.delete(key)
  );
  flying.set(key, job);
  return job;
}
type Saved = { id: string; name: string; contentHash: string };
const referenceOf = (row: Saved): VideoBoardReference => ({
  id: randomUUID(),
  type: "image",
  alias: `@${row.name}-1`,
  name: row.name,
  mediaId: `upload:${row.id}`,
  contentHash: row.contentHash,
  manual: true,
  purpose: `${STAGE_FRAME_PURPOSE}，${row.name}`,
});
async function create(userId: string, projectId: string, input: Create) {
  await requireVideoBoardProject(userId, projectId);
  const id = input.operationId;
  const saved = async () =>
    (
      await prisma.$queryRaw<
        Saved[]
      >`SELECT id,name,"contentHash" FROM "VideoBoardUpload" WHERE id=${id} AND "projectId"=${projectId} AND "userId"=${userId}`
    )[0];
  const existing = await saved();
  if (existing) return { reference: referenceOf(existing), cost: 0 };
  const quoted = await plan(userId, input, PENDING);
  if (
    quoted.cost > input.expectedCost ||
    quoted.compiled.inputHash !== input.hash
  )
    throw new WritingHttpError(
      "价钱、模型或摆位变了，没有画，也没有扣积分。请重新报价。",
      409
    );
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { credits: true },
  });
  if (!user || user.credits < quoted.cost)
    throw new WritingHttpError("积分不够，请充值后再画。", 402);
  const guide = await readVideoBoardUpload(userId, projectId, input.guideId);
  if (!guide.mimeType.startsWith("image/"))
    throw new WritingHttpError("白模图不对，请重新生成。", 422);
  const { compiled, config, used, cost } = await plan(userId, input, guide);
  if (!(await contentSafetyMiddleware(compiled.prompt, "image")).safe)
    throw new WritingHttpError(
      "这一镜的文字没有通过内容检查，没有画，也没有扣积分。",
      422
    );
  // 用途和归属在服务端重新核对，别人的图和没选用的图发不出去。
  const resolved = await Promise.all(
    used.map((ref) => resolveVideoBoardImage(userId, projectId, ref))
  );
  const images = await Promise.all(
    [{ outputKey: guide.objectKey, mimeType: guide.mimeType }, ...resolved].map(
      async ({ outputKey, mimeType }, i) => ({
        entry: compiled.references[i],
        mimeType,
        bytes: await readPrivateAssetImage(
          userId,
          outputKey,
          compiled.references[i].contentHash
        ),
      })
    )
  );
  let image: Awaited<ReturnType<typeof savePrivateAssetImage>>;
  try {
    const result = await submitAssetImageRequest(compiled, config, images, {
      timeoutMs: 150_000,
    });
    image = await savePrivateAssetImage(
      userId,
      await loadGeneratedAssetImage(result.output)
    );
  } catch (error) {
    throw new WritingHttpError(
      error instanceof AssetProviderError && error.outcome === "failed_safe"
        ? `图片模型没有接这次请求，没有扣积分。${error.message}`
        : "图片没有画成，没有扣积分。可以再试一次。",
      502
    );
  }
  const name = `第 ${input.shot + 1} 镜首帧`;
  try {
    await prisma.$transaction(async (tx) => {
      const added =
        await tx.$executeRaw`INSERT INTO "VideoBoardUpload" (id,"userId","projectId",name,"objectKey","contentHash","mimeType") VALUES (${id},${userId},${projectId},${name},${image.objectKey},${image.contentHash},${image.mimeType}) ON CONFLICT (id) DO NOTHING`;
      // 并发时只有写入记录的一方扣积分。
      if (added)
        await chargeCredits(tx, {
          userId,
          amount: cost,
          type: "GENERATE_IMAGE",
          source: "stage-first-frame",
          sourceId: id,
        });
    });
  } catch (error) {
    if (error instanceof InsufficientCreditsError)
      throw new WritingHttpError("积分不够，请充值后再画。", 402);
    throw error;
  }
  const row = await saved();
  if (!row) throw new WritingHttpError("首帧没有存好，请再试一次。", 500);
  return { reference: referenceOf(row), cost };
}
