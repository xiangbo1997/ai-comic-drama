import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  createAsset,
  readAsset,
  requireAssetMedia,
} from "@/services/assets/store";
import { archiveSeriesImage } from "@/services/creation-series-assets";

const oldRoot = process.env.ASSET_PRIVATE_MEDIA_DIR;
let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "series-asset-"));
  process.env.ASSET_PRIVATE_MEDIA_DIR = root;
});
afterAll(async () => {
  if (oldRoot === undefined) delete process.env.ASSET_PRIVATE_MEDIA_DIR;
  else process.env.ASSET_PRIVATE_MEDIA_DIR = oldRoot;
  await prisma.$disconnect();
  if (root) await rm(root, { recursive: true, force: true });
});

it("作品内定妆照只入库一次，保留选图和使用审核，禁止跨用户、跨作品或冒用回执", async () => {
  const user = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const runId = randomUUID(),
    name = "林桂芳";
  const asset = await createAsset(user.id, {
    kind: "character",
    name,
    definition: { description: "母亲" },
    source: { kind: "creation_agent", runId },
    operationId:
      "creation:" + runId + ":asset:" + stableHash("character:" + name),
  });
  const project = await prisma.project.create({
    data: {
      title: "测试作品",
      userId: user.id,
      generationParams: { creationRunId: runId, assetIds: [asset.id] },
    },
  });
  const actor = await prisma.character.create({
    data: {
      name,
      userId: user.id,
      referenceImages: [],
      projects: { create: { projectId: project.id } },
    },
  });
  const data = async (color: string) =>
    "data:image/png;base64," +
    (
      await sharp({
        create: { width: 64, height: 36, channels: 3, background: color },
      })
        .png()
        .toBuffer()
    ).toString("base64");
  const task = async (color: string) =>
    prisma.generationTask.create({
      data: {
        projectId: project.id,
        type: "IMAGE_GENERATE",
        status: "COMPLETED",
        input: {
          userId: user.id,
          operationKey:
            "series-cast:" + runId + ":" + actor.id + ":" + randomUUID(),
        },
        output: { imageUrl: await data(color) },
      },
    });
  const card = await task("blue");
  const args = {
    userId: user.id,
    runId,
    taskId: card.id,
    projectId: project.id,
    characterId: actor.id,
  };
  await expect(
    archiveSeriesImage({ ...args, userId: "other" })
  ).rejects.toThrow();
  await expect(
    archiveSeriesImage({ ...args, runId: "other" })
  ).rejects.toThrow();
  await expect(
    archiveSeriesImage({ ...args, characterId: "other" })
  ).rejects.toThrow();
  await Promise.all([archiveSeriesImage(args), archiveSeriesImage(args)]);
  const base = async () =>
    (await readAsset(user.id, asset.id)).revision.variants[0];
  const first = await base();
  expect(first.media).toHaveLength(1);
  expect(first.selectedMediaId).toBe(first.media[0].id);
  expect(first.media[0].source).toBe("creation_series_sheet");
  expect(first.media[0].reviews).toHaveLength(0);
  await requireAssetMedia(user.id, first.media[0].id);
  await expect(
    requireAssetMedia(user.id, first.media[0].id, { purpose: "主参考" })
  ).rejects.toThrow("审核");
  const other = await task("red");
  await archiveSeriesImage({ ...args, taskId: other.id });
  expect((await base()).selectedMediaId).toBe(first.selectedMediaId);
  expect((await base()).media).toHaveLength(2);
  expect(
    await prisma.libraryAssetSelection.count({ where: { variantId: first.id } })
  ).toBe(1);
});

it("只有当前项目仍在使用的已生成场景主图会入库，失效图片不再同步", async () => {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const runId = randomUUID(),
    name = "桂芳家客厅";
  const asset = await createAsset(userId, {
    kind: "location",
    name,
    definition: { description: "客厅" },
    source: { kind: "creation_agent", runId },
    operationId:
      "creation:" + runId + ":asset:" + stableHash("location:" + name),
  });
  const { id: projectId } = await prisma.project.create({
    data: {
      title: "测试作品",
      userId,
      generationParams: { creationRunId: runId, assetIds: [asset.id] },
    },
  });
  const imageUrl =
    "data:image/png;base64," +
    (
      await sharp({
        create: { width: 64, height: 36, channels: 3, background: "gray" },
      })
        .png()
        .toBuffer()
    ).toString("base64");
  const { id: locationId } = await prisma.projectLocation.create({
    data: { projectId, locationKey: name, imageUrl },
  });
  const { id: taskId } = await prisma.generationTask.create({
    data: {
      projectId,
      type: "IMAGE_GENERATE",
      status: "COMPLETED",
      input: { userId, kind: "assistant_location" },
      output: { artifact: { imageUrl, locationId, selected: true } },
    },
  });
  const args = { userId, projectId, taskId, runId };
  await prisma.projectLocation.update({
    where: { id: locationId },
    data: { imageUrl: "manual.png" },
  });
  expect(await archiveSeriesImage(args)).toBeNull();
  await prisma.projectLocation.update({
    where: { id: locationId },
    data: { imageUrl },
  });
  const saved = await archiveSeriesImage(args);
  expect(saved).toBeTruthy();
  expect(
    (await readAsset(userId, asset.id)).revision.variants[0].selectedMediaId
  ).toBe(saved);
});
