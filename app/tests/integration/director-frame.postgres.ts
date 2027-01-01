import { afterAll, it, vi, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import {
  savePrivateAssetImage,
  readPrivateAssetImage,
} from "@/services/assets/private-media";
import {
  generateStartFrame,
  quoteStartFrame,
} from "@/services/director-first-frame";
import { auditConfig } from "@/services/director-audit-config";
import { submitAssetImageRequest } from "@/services/assets/generation-provider";
import { pilot } from "../fixtures/muse-performance";
vi.mock("@/lib/ai-config", () => ({
  getUserImageConfig: async () => ({
    model: "gpt-image-1",
    protocol: "openai",
    baseUrl: "https://unused.example",
    apiKey: "test",
  }),
  getUserLLMConfig: async () => ({
    model: "vision",
    protocol: "openai",
    baseUrl: "https://unused.example",
    apiKey: "test",
  }),
}));
vi.mock("@/services/ai/vision-chat", () => ({
  supportsVisionChat: () => true,
  visionChat: async () =>
    JSON.stringify({
      people: true,
      identity: true,
      costume: true,
      room: true,
      props: true,
      placement: true,
      light: true,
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
afterAll(() => prisma.$disconnect());
it("起画报价绑定素材，失去租约不调用，保存私有图片与实际核对结果", async () => {
  const directory = await mkdtemp(join(tmpdir(), "director-frames-"));
  vi.stubEnv("ASSET_PRIVATE_MEDIA_DIR", directory);
  try {
    const { id: userId } = await prisma.user.create({
      data: { email: randomUUID() + "@frame.test" },
    });
    const { id: projectId } = await prisma.project.create({
      data: { userId, title: "首帧" },
    });
    const group = randomUUID(),
      candidateId = randomUUID(),
      token = randomUUID();
    const card = pilot().cards[0];
    const resolved = [];
    for (const [i, ref] of card.references.entries()) {
      const data = await sharp({
        create: {
          width: 400,
          height: 600,
          channels: 3,
          background: i ? "#ff2233" : "#8899ee",
        },
      })
        .png()
        .toBuffer();
      const media = await savePrivateAssetImage(userId, data);
      ref.contentHash = media.contentHash;
      resolved.push({
        id: ref.mediaId!,
        name: ref.name,
        kind: ref.kind!,
        assetId: ref.assetId!,
        variantId: ref.variantId!,
        revisionId: ref.revisionId!,
        instanceId: ref.assetId!,
        outputKey: media.objectKey,
        outputHash: media.contentHash,
        mimeType: media.mimeType,
      });
    }
    const plan = await quoteStartFrame(userId, card, card.references);
    expect(plan.cost).toBe(3);
    const sample = {
      id: randomUUID(),
      name: "声音样本",
      contentHash: "b".repeat(64),
    };
    // 声音样本不影响起画图，参考视频仍需作者指定起画。
    expect(
      await quoteStartFrame(
        userId,
        { ...card, muse: { media: [{ ...sample, kind: "audio" }] } },
        card.references
      )
    ).toEqual(plan);
    await expect(
      quoteStartFrame(
        userId,
        { ...card, muse: { media: [{ ...sample, kind: "video" }] } },
        card.references
      )
    ).rejects.toThrow("起画图需要");
    await prisma.$executeRaw`INSERT INTO "VideoBoardGeneration"(id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot) VALUES (${group},${userId},${projectId},'test','request','card',1,${JSON.stringify({ framePlan: plan })}::jsonb)`;
    await prisma.$executeRaw`INSERT INTO "VideoBoardCandidate"(id,"groupId",ordinal,status,"leaseToken","leaseUntil",cost) VALUES (${candidateId},${group},0,'PROCESSING',${token},now()+interval '1 minute',13)`;
    const args = {
      userId,
      card,
      refs: card.references,
      resolved,
      candidateId,
      token,
      plan,
      auditHash: (await auditConfig(userId))!.hash,
    };
    await expect(
      generateStartFrame({ ...args, token: "lost" })
    ).rejects.toThrow(/核对/);
    await expect(
      generateStartFrame({ ...args, refs: [...card.references].reverse() })
    ).rejects.toThrow(/重新核价/);
    expect(submitAssetImageRequest).not.toHaveBeenCalled();
    const data = await sharp({
      create: { width: 540, height: 960, channels: 3, background: "#336699" },
    })
      .png()
      .toBuffer();
    vi.mocked(submitAssetImageRequest).mockImplementation(async (request) => ({
      output: "data:image/png;base64," + data.toString("base64"),
      receipt: {
        requestId: "img",
        actualSent: request.references,
        accepted: null,
        model: request.model,
        protocol: request.protocol,
        inputHash: request.inputHash,
        compilerVersion: request.compilerVersion,
      },
    }));
    const frame = await generateStartFrame(args);
    expect(
      await readPrivateAssetImage(userId, frame.outputKey, frame.outputHash)
    ).toEqual(data);
    expect(frame.check).toBe("passed");
    await expect(generateStartFrame(args)).rejects.toThrow(/核对/);
    expect(submitAssetImageRequest).toHaveBeenCalledTimes(1);
    const [saved] = await prisma.$queryRaw<
      { hash: string }[]
    >`SELECT snapshot#>>'{startFrame,outputHash}' hash FROM "VideoBoardGeneration" WHERE id=${group}`;
    expect(saved.hash).toBe(frame.outputHash);
  } finally {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
});
