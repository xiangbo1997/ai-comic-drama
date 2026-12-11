import { afterAll, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { auth } from "@/lib/auth";
import { encrypt } from "@/lib/encryption";
import { prisma } from "@/lib/prisma";
import { emptyTimedDocument, parseBoardTable } from "@/lib/timed-storyboard";
import { generateMuseVideoToFile } from "@/services/ai/providers/muse2api";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import { saveProjectAssetSet } from "@/services/assets/sets";
import {
  createAsset,
  registerAssetMedia,
  reviewAssetMedia,
} from "@/services/assets/store";
import { saveProjectStoryboard } from "@/services/video-storyboard";
import {
  GET,
  POST,
} from "@/app/api/projects/[id]/storyboard-segment-video/route";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/content-safety", () => ({
  contentSafetyMiddleware: vi.fn(async () => ({ safe: true })),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: {
    default: vi.fn(async () => ({ success: true })),
    videoGeneration: vi.fn(async () => ({ success: true })),
  },
  rateLimitHeaders: () => ({}),
}));
vi.mock("@/services/ai/providers/muse2api", () => ({
  generateMuseVideoToFile: vi.fn(),
}));

afterAll(() => prisma.$disconnect());

it("整段接口一次下单，刷新恢复并隔离单镜，拒绝使用过时分镜结算", async () => {
  const directory = await mkdtemp(join(tmpdir(), "segment-video-pg-"));
  vi.stubEnv("ASSET_PRIVATE_MEDIA_DIR", directory);
  vi.stubEnv("ENCRYPTION_KEY", randomBytes(32).toString("hex"));
  const releaseProvider: Array<() => void> = [];
  try {
    const sourceFile = join(directory, "fixture.mp4");
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=size=108x192:r=10:d=8",
      "-an",
      "-c:v",
      "libx264",
      sourceFile,
    ]);
    vi.mocked(generateMuseVideoToFile).mockImplementation(
      async (options, _config, file) => {
        await options.onTaskSubmitted?.("isolated-provider-task");
        await new Promise<void>((resolve) => releaseProvider.push(resolve));
        await copyFile(sourceFile, file);
      }
    );

    const key = randomUUID();
    const user = await prisma.user.create({
      data: { email: `${key}@segment.test`, credits: 5_000 },
    });
    const outsider = await prisma.user.create({
      data: { email: `outside-${key}@segment.test` },
    });
    const project = await prisma.project.create({
      data: { userId: user.id, title: "连续生成测试" },
    });
    const boards = parseBoardTable(
      "集,场次,场景,开始,结束,画面,说话人,台词\n1,1,后厨,0,4,秀兰走进后厨,秀兰,回来了\n1,1,后厨,4,8,秀兰轻轻关门,,"
    );
    const firstScene = boards[0].scenes[0];
    const originalShots = firstScene.segments.flatMap(
      (segment) => segment.shots
    );
    firstScene.segments = originalShots.map((shot, index) => ({
      id: `1-1/G${index + 1}`,
      startMs: shot.startMs,
      endMs: shot.endMs,
      shots: [shot],
    }));
    const imported = await saveProjectStoryboard(user.id, project.id, {
      action: "import",
      source: {
        kind: "file",
        document: {
          ...emptyTimedDocument,
          mode: "table",
          filename: "连续分镜",
          boards,
        },
      },
    });
    const shotIds = imported.shots.map((shot) => shot.sceneId);
    const character = await createAsset(user.id, {
      projectId: project.id,
      kind: "character",
      name: "秀兰",
      definition: {},
      operationId: `${key}-character`,
    });
    const variant = character.revision.variants[0];
    const image = await savePrivateAssetImage(
      user.id,
      await sharp({
        create: { width: 64, height: 64, channels: 3, background: "gray" },
      })
        .png()
        .toBuffer()
    );
    const media = await registerAssetMedia(user.id, {
      ...image,
      variantId: variant.id,
      source: "segment-pg-fixture",
    });
    await reviewAssetMedia(user.id, character.id, {
      mediaId: media.id,
      scope: { purpose: variant.name },
      status: "approved",
      note: "测试参考图",
      viewed: true,
    });
    const assetSet = await saveProjectAssetSet(user.id, project.id, {
      name: "整段测试套装",
      operationId: `${key}-set`,
    });
    await saveProjectStoryboard(user.id, project.id, {
      action: "match",
      assetSetId: assetSet.id,
    });
    for (const sceneId of shotIds) {
      await saveProjectStoryboard(user.id, project.id, {
        action: "references",
        sceneId,
        assetSetId: assetSet.id,
        selectedIds: [character.id],
      });
      await saveProjectStoryboard(user.id, project.id, {
        action: "video-input",
        sceneId,
        mode: "asset-references",
      });
    }
    const provider = await prisma.aIProvider.create({
      data: {
        name: "整段测试 Muse",
        slug: `segment-${key}`,
        category: "VIDEO",
        apiProtocol: "muse2api",
        models: [],
      },
    });
    const secrets = encrypt("isolated-provider-key");
    const config = await prisma.userAIConfig.create({
      data: {
        userId: user.id,
        providerId: provider.id,
        selectedModel: "muse-video",
        apiKey: secrets.encrypted,
        apiKeyIv: secrets.iv,
      },
    });

    const endpoint = `https://test.invalid/api/projects/${project.id}/storyboard-segment-video`;
    const context = { params: Promise.resolve({ id: project.id }) };
    const scenes = () =>
      prisma.scene.findMany({
        where: { projectId: project.id },
        orderBy: { order: "asc" },
      });
    const before = await scenes();
    const get = (sceneId: string) =>
      GET(
        new NextRequest(
          `${endpoint}?sceneId=${sceneId}&videoConfigId=${config.id}`
        ),
        context
      );
    const post = (sceneId: string, sourceFingerprint: string, prompt: string) =>
      POST(
        new NextRequest(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sceneId,
            sourceFingerprint,
            prompt,
            videoConfigId: config.id,
          }),
        }),
        context
      );

    vi.mocked(auth).mockResolvedValue({ user: { id: outsider.id } } as never);
    expect((await get(shotIds[0])).status).toBe(404);
    expect((await post(shotIds[0], "unowned", "测试整段生成")).status).toBe(
      404
    );
    vi.mocked(auth).mockResolvedValue({ user: { id: user.id } } as never);
    const { plan, task: absent } = await (await get(shotIds[1])).json();
    expect(plan).toMatchObject({ duration: 8, sceneIds: shotIds });
    expect(plan.issue).toBeUndefined();
    expect(absent).toBeUndefined();
    const { sourceFingerprint, prompt } = plan;
    expect((await post(shotIds[0], "stale", prompt)).status).toBe(409);

    const first = await post(shotIds[0], sourceFingerprint, prompt);
    expect(first.status).toBe(202);
    const { task } = await first.json();
    expect(task.status).toBe("PROCESSING");
    const duplicate = await post(shotIds[1], sourceFingerprint, prompt);
    expect((await duplicate.json()).task.id).toBe(task.id);
    expect((await (await get(shotIds[1])).json()).task.id).toBe(task.id);
    await vi.waitFor(() => expect(releaseProvider).toHaveLength(1));
    releaseProvider.shift()?.();
    await vi.waitFor(
      async () => {
        expect((await (await get(shotIds[0])).json()).task).toMatchObject({
          id: task.id,
          status: "COMPLETED",
          duration: 8,
          videoUrl: expect.stringMatching(/^\/api\/asset-renders\//),
        });
      },
      { timeout: 10_000 }
    );
    expect(await scenes()).toEqual(before);
    expect(
      await prisma.libraryAssetRender.findFirst({ where: { jobId: task.id } })
    ).toMatchObject({ kind: "segment-video", sceneId: shotIds[0] });
    expect(
      await prisma.creditTransaction.count({
        where: { userId: user.id, sourceId: task.id },
      })
    ).toBe(1);

    const second = await post(shotIds[0], sourceFingerprint, prompt);
    const { task: secondTask } = await second.json();
    expect(secondTask.id).not.toBe(task.id);
    await vi.waitFor(() => expect(releaseProvider).toHaveLength(1));
    await prisma.scene.update({
      where: { id: shotIds[1] },
      data: { description: "秀兰推开另一扇门" },
    });
    releaseProvider.shift()?.();
    await vi.waitFor(
      async () => {
        expect((await (await get(shotIds[0])).json()).task).toMatchObject({
          id: secondTask.id,
          status: "FAILED",
        });
      },
      { timeout: 10_000 }
    );
    expect(
      await prisma.libraryAssetRender.count({ where: { jobId: secondTask.id } })
    ).toBe(0);
    expect(
      await prisma.creditTransaction.count({
        where: { sourceId: secondTask.id },
      })
    ).toBe(0);
    expect(vi.mocked(generateMuseVideoToFile)).toHaveBeenCalledTimes(2);
    expect(
      await prisma.generationTask.count({ where: { projectId: project.id } })
    ).toBe(2);
  } finally {
    releaseProvider.splice(0).forEach((release) => release());
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
});
