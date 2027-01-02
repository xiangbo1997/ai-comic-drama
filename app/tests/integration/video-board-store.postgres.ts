import { afterAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { emptyVideoBoardDocument } from "@/lib/video-board";
import {
  readVideoBoardWorkspace,
  saveVideoBoardWorkspace,
  validateVideoBoardReferences,
} from "@/services/video-board-store";
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
afterAll(() => prisma.$disconnect());

it("persists independent card versions, immutable history, CAS and operation replay", async () => {
  const user = await prisma.user.create({
    data: { email: `board-${randomUUID()}@test.invalid` },
  });
  const stranger = await prisma.user.create({
    data: { email: `board-other-${randomUUID()}@test.invalid` },
  });
  const project = await prisma.project.create({
    data: { userId: user.id, title: "宴会厅画板" },
  });
  const scene = await prisma.scene.create({
    data: {
      projectId: project.id,
      order: 1,
      description: "原始场景",
      duration: 8,
    },
  });
  const empty = await readVideoBoardWorkspace(user.id, project.id);
  expect(empty).toMatchObject({
    version: 0,
    document: { cards: [] },
    history: [],
  });
  expect(
    await prisma.$queryRaw`SELECT * FROM "VideoBoard" WHERE "projectId"=${project.id}`
  ).toEqual([]);
  await expect(
    readVideoBoardWorkspace(stranger.id, project.id)
  ).rejects.toMatchObject({ status: 404 });
  const card = (id: string) => ({
    id,
    title: id,
    prompt: "场景：宴会厅。林秀兰@林秀兰-1围裙立主桌边。",
    references: [],
    duration: 8,
    aspectRatio: "9:16" as const,
    sourceSceneIds: [scene.id],
  });
  const document = {
    ...emptyVideoBoardDocument(),
    cards: [card("first"), card("second")],
  };
  const firstRequest = {
    operationId: randomUUID(),
    expectedVersion: 0,
    document,
  };
  const first = await saveVideoBoardWorkspace(
    user.id,
    project.id,
    firstRequest
  );
  expect(first).toMatchObject({
    version: 1,
    document: { cards: [{ version: 1 }, { version: 1 }] },
  });
  expect(
    first.document.cards[0].sourceSnapshots?.[0].snapshot.description
  ).toBe("原始场景");
  await expect(
    saveVideoBoardWorkspace(user.id, project.id, firstRequest)
  ).resolves.toEqual(first);
  await expect(
    saveVideoBoardWorkspace(user.id, project.id, {
      ...firstRequest,
      document: { ...document, name: "不同内容" },
    })
  ).rejects.toMatchObject({ status: 409 });
  await prisma.scene.update({
    where: { id: scene.id },
    data: { description: "来源新版不覆盖卡片" },
  });
  const modified = {
    ...first.document,
    cards: first.document.cards.map((item, index) =>
      index ? item : { ...item, prompt: "新正文" }
    ),
  };
  const attempts = await Promise.allSettled(
    ["A", "B"].map((name) =>
      saveVideoBoardWorkspace(user.id, project.id, {
        operationId: randomUUID(),
        expectedVersion: 1,
        document: { ...modified, name },
      })
    )
  );
  expect(attempts.filter((item) => item.status === "fulfilled")).toHaveLength(
    1
  );
  expect(attempts.filter((item) => item.status === "rejected")).toHaveLength(1);
  const second = await readVideoBoardWorkspace(user.id, project.id);
  expect(second.version).toBe(2);
  expect(second.document.cards.map((item) => item.version)).toEqual([2, 1]);
  expect(
    second.document.cards[0].sourceSnapshots?.[0].snapshot.description
  ).toBe("原始场景");
  await expect(
    saveVideoBoardWorkspace(user.id, project.id, firstRequest)
  ).resolves.toEqual(first);
  const restored = await saveVideoBoardWorkspace(user.id, project.id, {
    action: "restore",
    operationId: randomUUID(),
    expectedVersion: 2,
    version: 1,
  });
  expect(restored.version).toBe(3);
  // 改回原样时接着用原来的编号，按那一版拍的片子还算数。
  expect(restored.document.cards.map((item) => item.version)).toEqual([1, 1]);
  expect(restored.document.cards[0].prompt).toBe(document.cards[0].prompt);
  expect(restored.history.map((item) => item.version)).toEqual([3, 2, 1]);
  const original = await prisma.$queryRaw<
    Array<{ document: typeof document }>
  >`SELECT "document" FROM "VideoBoardRevision" WHERE "boardId"=${project.id} AND "version"=1`;
  expect(original[0].document.cards[0].prompt).toBe(document.cards[0].prompt);
  const archived = await saveVideoBoardWorkspace(user.id, project.id, {
    operationId: randomUUID(),
    expectedVersion: 3,
    document: { ...restored.document, cards: restored.document.cards.slice(1) },
  });
  expect(archived.document.cards).toHaveLength(1);
  const rows = await prisma.$queryRaw<
    Array<{ archived: boolean }>
  >`SELECT "archived" FROM "VideoCard" WHERE "boardId"=${project.id} AND "id"='first'`;
  expect(rows[0].archived).toBe(true);
  await expect(
    saveVideoBoardWorkspace(stranger.id, project.id, {
      operationId: randomUUID(),
      expectedVersion: 4,
      document,
    })
  ).rejects.toMatchObject({ status: 404 });
});

it("does not accept another user's media, mismatched media hashes or unowned source scenes", async () => {
  const user = await prisma.user.create({
    data: { email: `board-ref-${randomUUID()}@test.invalid` },
  });
  const other = await prisma.user.create({
    data: { email: `board-ref-other-${randomUUID()}@test.invalid` },
  });
  const project = await prisma.project.create({
    data: { userId: user.id, title: "reference checks" },
  });
  const assetId = randomUUID(),
    revisionId = randomUUID(),
    variantId = randomUUID();
  await prisma.libraryAsset.create({
    data: {
      id: assetId,
      userId: other.id,
      name: "他人的角色",
      kind: "character",
      currentRevisionId: revisionId,
      operationId: randomUUID(),
    },
  });
  await prisma.libraryAssetRevision.create({
    data: {
      id: revisionId,
      assetId,
      number: 1,
      definition: {},
      source: {},
      contentHash: "revision",
    },
  });
  await prisma.libraryAssetVariant.create({
    data: {
      id: variantId,
      assetId,
      revisionId,
      userId: other.id,
      name: "正面",
      axes: {},
    },
  });
  const media = await prisma.libraryAssetMedia.create({
    data: {
      userId: other.id,
      variantId,
      objectKey: "not-read-during-draft-validation",
      contentHash: "real-hash",
      mimeType: "image/png",
      width: 64,
      height: 64,
      byteSize: 100,
      technicalStatus: "valid",
      source: "fixture",
    },
  });
  const card = {
    id: randomUUID(),
    title: "card",
    prompt: "@林秀兰-1",
    duration: 8,
    aspectRatio: "9:16" as const,
    sourceSceneIds: [],
    references: [
      {
        id: randomUUID(),
        type: "image" as const,
        alias: "@林秀兰-1",
        name: "林秀兰",
        assetId,
        revisionId,
        variantId,
        mediaId: media.id,
        contentHash: "real-hash",
      },
    ],
  };
  const document = { ...emptyVideoBoardDocument(), cards: [card] };
  await expect(
    validateVideoBoardReferences(user.id, project.id, document)
  ).rejects.toMatchObject({ status: 404 });
  await prisma.libraryAsset.update({
    where: { id: assetId },
    data: { userId: user.id },
  });
  await prisma.libraryAssetVariant.update({
    where: { id: variantId },
    data: { userId: user.id },
  });
  await prisma.libraryAssetMedia.update({
    where: { id: media.id },
    data: { userId: user.id },
  });
  await expect(
    validateVideoBoardReferences(user.id, project.id, {
      ...document,
      cards: [
        {
          ...card,
          references: [{ ...card.references[0], contentHash: "forged" }],
        },
      ],
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await validateVideoBoardReferences(user.id, project.id, document)
  ).toEqual([
    expect.objectContaining({
      referenceId: card.references[0].id,
      message: expect.stringContaining("审核"),
    }),
  ]);
  await expect(
    validateVideoBoardReferences(user.id, project.id, document, undefined, true)
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    validateVideoBoardReferences(user.id, project.id, {
      ...document,
      cards: [{ ...card, sourceSceneIds: ["foreign-scene"] }],
    })
  ).rejects.toMatchObject({ status: 404 });
  await prisma.libraryAsset.update({
    where: { id: assetId },
    data: { projectId: project.id },
  });
  const catalog = await readVideoBoardWorkspace(user.id, project.id);
  expect(catalog.assets).toEqual([
    expect.objectContaining({
      assetId,
      images: [
        expect.objectContaining({
          mediaId: media.id,
          contentHash: "real-hash",
        }),
      ],
    }),
  ]);
  const set = await prisma.libraryAssetSet.create({
    data: {
      userId: user.id,
      projectId: project.id,
      projectTitle: project.title,
      name: "套装",
      operationId: randomUUID(),
      members: catalog.assets as never,
    },
  });
  const saved = await saveVideoBoardWorkspace(user.id, project.id, {
    operationId: randomUUID(),
    expectedVersion: 0,
    document: { ...emptyVideoBoardDocument(), assetSetId: set.id },
  });
  expect(saved.assets).toEqual(catalog.assets);
});
