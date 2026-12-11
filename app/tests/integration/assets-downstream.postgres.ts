import { randomUUID } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeAll, afterAll, expect, it } from "vitest";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import {
  createAsset,
  adoptAsset,
  createAssetState,
  registerAssetMedia,
  reviewAssetMedia,
  bindSceneAssets,
  recordAssetRender,
} from "@/services/assets/store";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import { privateDerivedFilePath } from "@/services/assets/derived-media";
import {
  adoptAssetProjectCover,
  createAssetMediaDownloader,
  privateRenderId,
  readAssetPipelineImage,
  saveAssetDerivedResult,
  snapshotAssetDownstream,
} from "@/services/assets/downstream";
import { generateProjectCover } from "@/services/cover";
import { assembleJianyingDraft } from "@/services/jianying-draft";
import { synthesizeVideoToPath } from "@/services/video-synthesis";
let owner = "",
  other = "",
  project = "",
  scene = "",
  url = "",
  bindingId = "",
  parentId = "",
  dir = "",
  bytes: Buffer;
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "asset-downstream-"));
  process.env.ASSET_PRIVATE_MEDIA_DIR = path.join(dir, "images");
  process.env.ASSET_PRIVATE_DERIVED_DIR = path.join(dir, "derived");
  owner = `downstream-owner-${randomUUID()}`;
  other = `downstream-other-${randomUUID()}`;
  await prisma.user.createMany({
    data: [
      { id: owner, email: `${owner}@test.invalid` },
      { id: other, email: `${other}@test.invalid` },
    ],
  });
  project = (
    await prisma.project.create({ data: { userId: owner, title: "私有成片" } })
  ).id;
  scene = (
    await prisma.scene.create({
      data: {
        projectId: project,
        order: 0,
        description: "测试参考",
        duration: 1,
      },
    })
  ).id;
  const asset = await createAsset(owner, {
    kind: "prop",
    name: "红箱子",
    definition: { color: "red" },
    operationId: randomUUID(),
  });
  bytes = await sharp({
    create: { width: 128, height: 128, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const media = await registerAssetMedia(owner, {
    variantId: asset.revision.variants[0].id,
    ...(await savePrivateAssetImage(owner, bytes)),
    source: "test_fixture",
  });
  await reviewAssetMedia(owner, asset.id, {
    mediaId: media.id,
    scope: { purpose: "reference" },
    status: "approved",
    viewed: true,
    note: "只检查测试色块",
  });
  const i = await adoptAsset(owner, asset.id, {
    projectId: project,
    revisionId: asset.currentRevisionId,
    name: "箱子",
    operationId: randomUUID(),
  });
  const s = await createAssetState(owner, i.id, {
    scriptRevisionId: "source-fixture",
    occurrenceId: "one",
    storyBranchId: "main",
    storyTime: "1",
    data: {},
    operationId: randomUUID(),
  });
  const binding = await bindSceneAssets(owner, scene, {
    expectedVersion: 0,
    scriptRevisionId: "source-fixture",
    occurrenceId: "one",
    storyBranchId: "main",
    storyTime: "1",
    items: [
      {
        instanceId: i.id,
        revisionId: i.revisionId,
        variantId: media.variantId,
        mediaId: media.id,
        contentHash: media.contentHash,
        startStateRevisionId: s.id,
        endStateRevisionId: s.id,
        required: true,
        scope: { purpose: "reference" },
      },
    ],
  });
  bindingId = binding.id;
  const r = await recordAssetRender(owner, {
    sceneId: scene,
    bindingId: binding.id,
    kind: "image",
    inputManifest: { fixture: true },
    inputHash: assetHash(binding),
    outputKey: media.objectKey,
    outputHash: media.contentHash,
    scope: { mimeType: "image/png" },
  });
  parentId = r.id;
  url = `/api/asset-renders/${r.id}/content`;
  await prisma.libraryShotPointer.update({
    where: { sceneId: scene },
    data: { currentRenderId: r.id },
  });
  await prisma.scene.update({ where: { id: scene }, data: { imageUrl: url } });
});
afterAll(async () => {
  await prisma.$disconnect();
});
it("私有管线解析精确内部URL，跨owner/作品不能借URL读取", async () => {
  expect(privateRenderId(url)).toBe(parentId);
  expect(privateRenderId("https://example.test/image.png")).toBeNull();
  expect(() => privateRenderId("/api/asset-renders/../content")).toThrow();
  await expect(
    snapshotAssetDownstream(other, project, {}, [url])
  ).rejects.toThrow(/作品不存在/);
  const ownOtherProject = await prisma.project.create({
    data: { userId: owner, title: "其他作品" },
  });
  await expect(
    snapshotAssetDownstream(owner, ownOtherProject.id, {}, [url])
  ).rejects.toThrow(/不属于本作品/);
});
it("owner读取及FFmpeg下载器使用固定文件hash，不发无会话HTTP", async () => {
  const fixed = await snapshotAssetDownstream(owner, project, { url }, [url]);
  expect(await readAssetPipelineImage(owner, project, url, fixed)).toEqual(
    bytes
  );
  const file = await createAssetMediaDownloader(owner, fixed)(
    url,
    "input.png",
    dir
  );
  expect(await readFile(file)).toEqual(bytes);
  await expect(
    createAssetMediaDownloader(owner, fixed)(url, "../escape.png", dir)
  ).rejects.toThrow(/路径/);
  await expect(
    createAssetMediaDownloader(other, fixed)(url, "steal.png", dir)
  ).rejects.toThrow(/权限/);
});
it("真实FFmpeg：私有图片生成可解码MP4，固定父Render且输出仍私有", async () => {
  const scenes = [{ id: scene, order: 0, duration: 1, imageUrl: url }];
  const options = {
    format: "mp4" as const,
    quality: "480p" as const,
    aspectRatio: "1:1" as const,
    includeSubtitles: false,
    includeAudio: false,
    autoBgmSegments: false,
    aiDisclosure: { enabled: false },
  };
  const fixed = await snapshotAssetDownstream(
    owner,
    project,
    { scenes, options },
    [url]
  );
  const result = await synthesizeVideoToPath(
    scenes,
    options,
    (p) =>
      saveAssetDerivedResult(owner, fixed, {
        kind: "export",
        path: p,
        mimeType: "video/mp4",
      }),
    undefined,
    createAssetMediaDownloader(owner, fixed)
  );
  expect(result.url).toMatch(/^\/api\/asset-renders\//);
  const render = await prisma.libraryAssetRender.findUniqueOrThrow({
    where: { id: result.renderId },
  });
  expect(render.parentRenderIds).toEqual([parentId]);
  const stored = await privateDerivedFilePath(
    owner,
    render.outputKey,
    render.outputHash
  );
  expect(stored.size).toBeGreaterThan(1000);
  expect(render.outputKey).toMatch(/^derived\//);
});
it("真实FFmpeg：封面保留源版本与1080x1920图片，当前指针CAS不抢晚结果", async () => {
  const coverUrl = await generateProjectCover({
    userId: owner,
    projectId: project,
    sourceUrl: url,
    text: { projectName: "私有资产测试" },
  });
  const cover = await prisma.libraryAssetRender.findUniqueOrThrow({
    where: { id: privateRenderId(coverUrl)! },
  });
  expect(cover.kind).toBe("cover");
  const coverBytes = await readAssetPipelineImage(owner, project, coverUrl);
  const info = await sharp(coverBytes!).metadata();
  expect([info.width, info.height]).toEqual([1080, 1920]);
  expect(await adoptAssetProjectCover(owner, project, coverUrl, null)).toBe(
    true
  );
  expect(await adoptAssetProjectCover(owner, project, coverUrl, null)).toBe(
    false
  );
  await prisma.libraryShotPointer.update({
    where: { sceneId: scene },
    data: { currentBindingId: "later-binding", epoch: { increment: 1 } },
  });
  expect(await adoptAssetProjectCover(owner, project, coverUrl, coverUrl)).toBe(
    false
  );
  await prisma.libraryShotPointer.update({
    where: { sceneId: scene },
    data: { currentBindingId: bindingId },
  });
});
it("真实剪映ZIP：素材从owner私有读取，包内保留资产版本清单，旧导出可重读", async () => {
  const result = await assembleJianyingDraft({
    userId: owner,
    projectId: project,
    projectTitle: "私有剪映",
    aspectRatio: "1:1",
    scenes: [
      {
        id: scene,
        order: 0,
        duration: 1,
        imageUrl: url,
        videoUrl: null,
        audioUrl: null,
        dialogue: null,
        narration: null,
      },
    ],
  });
  const render = await prisma.libraryAssetRender.findUniqueOrThrow({
    where: { id: privateRenderId(result.zipUrl)! },
  });
  expect(render.kind).toBe("draft");
  const zip = await privateDerivedFilePath(
    owner,
    render.outputKey,
    render.outputHash
  );
  const content = await readFile(zip.file);
  expect(content.includes(Buffer.from("资产版本清单.json"))).toBe(true);
  expect(render.parentRenderIds).toEqual([parentId]);
  await prisma.scene.update({ where: { id: scene }, data: { imageUrl: null } });
  expect(
    (await privateDerivedFilePath(owner, render.outputKey, render.outputHash))
      .size
  ).toBe(result.sizeBytes);
  expect(
    (
      await prisma.libraryAssetRender.findUniqueOrThrow({
        where: { id: render.id },
      })
    ).inputHash
  ).toBe(render.inputHash);
});
