import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { draftStage } from "@/lib/director-stage";
import { prisma } from "@/lib/prisma";
import { PREVIS_FPS } from "@/lib/stage-media";
import { privateDerivedFilePath } from "@/services/assets/derived-media";
import { submitAssetImageRequest } from "@/services/assets/generation-provider";
import {
  createStageFrame,
  quoteStageFrame,
} from "@/services/stage-first-frame";
import { uploadStagePrevis } from "@/services/stage-previs";
import {
  resolveVideoBoardImage,
  uploadVideoBoardImage,
} from "@/services/video-board-media";
import { stageCard } from "../fixtures/stage-card";

vi.mock("@/lib/ai-config", () => ({
  getUserImageConfig: async () => ({
    model: "gpt-image-1",
    protocol: "openai",
    baseUrl: "https://unused.example",
    apiKey: "test",
  }),
}));
vi.mock("@/lib/content-safety", () => ({
  contentSafetyMiddleware: async () => ({ safe: true }),
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: async () => ({ COST_IMAGE_WITH_REF: 3 }),
}));
vi.mock("@/services/assets/generation-provider", async (original) => ({
  ...(await original<typeof import("@/services/assets/generation-provider")>()),
  submitAssetImageRequest: vi.fn(),
}));

const picture = (background: string, width = 400, height = 720) =>
  sharp({ create: { width, height, channels: 3, background } });
const dataUrl = async (color: string) =>
  `data:image/png;base64,${(await picture(color).png().toBuffer()).toString("base64")}`;

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "stage-desk-"));
  vi.stubEnv("ASSET_PRIVATE_MEDIA_DIR", directory);
  vi.stubEnv("ASSET_PRIVATE_DERIVED_DIR", directory);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
  await prisma.$disconnect();
});
async function project(credits: number) {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@stage.test", credits },
  });
  const { id: projectId } = await prisma.project.create({
    data: { userId, title: "导演台" },
  });
  const upload = async (color: string) =>
    (
      await uploadVideoBoardImage(
        userId,
        projectId,
        new File(
          [new Uint8Array(await picture(color).png().toBuffer())],
          color + ".png",
          { type: "image/png" }
        )
      )
    ).reference;
  const credit = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits;
  return { userId, projectId, upload, credit };
}

it("真实首帧：同意报价才画，画成才扣，重复点不重复扣", async () => {
  const { userId, projectId, upload, credit } = await project(5);
  const base = stageCard();
  const references = await Promise.all(
    base.references.map(async (ref, i) => {
      const saved = await upload(
        ["#aa2200", "#22aa00", "#0022aa", "#aaaa00"][i % 4]
      );
      return {
        ...ref,
        mediaId: saved.mediaId,
        contentHash: saved.contentHash,
        assetId: undefined,
        variantId: undefined,
        revisionId: undefined,
      };
    })
  );
  const card = { ...base, references };
  const stage = draftStage(card, undefined);
  const input = { card, stage, shot: 0 };
  const quote = await quoteStageFrame(userId, projectId, input);
  expect(quote.cost).toBe(3);
  expect(quote.used).toContain("小满");
  const guide = await upload("#dddddd");
  const create = {
    action: "create" as const,
    ...input,
    operationId: randomUUID(),
    guideId: guide.mediaId!.replace("upload:", ""),
    expectedCost: quote.cost,
    hash: quote.hash,
  };
  const provider = vi.mocked(submitAssetImageRequest);
  await expect(
    createStageFrame(userId, projectId, { ...create, expectedCost: 2 })
  ).rejects.toThrow("重新报价");
  expect(provider).not.toHaveBeenCalled();

  provider.mockRejectedValueOnce(new Error("断了"));
  await expect(createStageFrame(userId, projectId, create)).rejects.toThrow(
    "没有扣积分"
  );
  expect(await credit()).toBe(5);

  provider.mockResolvedValue({ output: await dataUrl("#553311") } as Awaited<
    ReturnType<typeof submitAssetImageRequest>
  >);
  const [one, two] = await Promise.all([
    createStageFrame(userId, projectId, create),
    createStageFrame(userId, projectId, create),
  ]);
  expect(two.reference.mediaId).toBe(one.reference.mediaId);
  expect(await credit()).toBe(2);
  expect(provider).toHaveBeenCalledTimes(2);
  const [sent, , images] = provider.mock.calls[1];
  expect(sent.prompt).toContain("不能出现假人");
  expect(images![0].entry.contentHash).toBe(guide.contentHash);
  expect(images!).toHaveLength(quote.used.length + 1);

  const again = await createStageFrame(userId, projectId, create);
  expect(again.cost).toBe(0);
  expect(provider).toHaveBeenCalledTimes(2);
  // 画好的首帧就是一张普通图片，拍视频时能直接取到。
  await resolveVideoBoardImage(userId, projectId, one.reference);

  await expect(
    createStageFrame(userId, projectId, {
      ...create,
      operationId: randomUUID(),
    })
  ).rejects.toThrow("积分不够");
  const other = await project(50);
  await expect(
    quoteStageFrame(other.userId, projectId, input)
  ).rejects.toThrow();
});

it("白模预演：逐帧图合成能播的 MP4，别的文件不收", async () => {
  const { userId, projectId } = await project(0);
  const frames = await Promise.all(
    Array.from({ length: PREVIS_FPS * 2 }, (_, i) =>
      picture(i % 2 ? "#dddddd" : "#5588ff", 720, 1280)
        .jpeg()
        .toBuffer()
    )
  );
  const file = (bytes: Buffer) =>
    new File([new Uint8Array(bytes)], "previs.mjpeg", {
      type: "video/x-motion-jpeg",
    });
  const saved = await uploadStagePrevis(
    userId,
    projectId,
    file(Buffer.concat(frames))
  );
  expect(saved.media.name).toContain("白模预演");
  const [row] = await prisma.$queryRaw<
    { objectKey: string; contentHash: string; mimeType: string }[]
  >`SELECT "objectKey","contentHash","mimeType" FROM "VideoBoardUpload" WHERE "projectId"=${projectId}`;
  expect(row.mimeType).toBe("video/mp4");
  const { file: path } = await privateDerivedFilePath(
    userId,
    row.objectKey,
    row.contentHash
  );
  const info = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-of",
      "json",
      path,
    ]).toString()
  ).streams[0];
  expect([info.codec_name, info.width, info.height]).toEqual([
    "h264",
    720,
    1280,
  ]);
  expect(Number(info.duration)).toBeCloseTo(2, 1);
  await expect(
    uploadStagePrevis(userId, projectId, file(Buffer.alloc(500, 1)))
  ).rejects.toThrow("重新导出");
});
