import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseTraditionalScript,
} from "@/lib/timed-storyboard";
import { personalStoryboardReferences } from "@/services/screenplay/storyboard-references";
import { openEpisodeWorkbench } from "@/services/episode-workbench";
import {
  readVideoBoardWorkspace,
  validateVideoBoardReferences,
} from "@/services/video-board-store";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
afterAll(() => prisma.$disconnect());

async function fixture(userId: string, projectId?: string) {
  const assetId = randomUUID(),
    revisionId = randomUUID(),
    mediaId = randomUUID();
  await prisma.libraryAsset.create({
    data: {
      id: assetId,
      userId,
      projectId,
      kind: "character",
      name: "周敏",
      currentRevisionId: revisionId,
      operationId: randomUUID(),
      revisions: {
        create: {
          id: revisionId,
          number: 1,
          definition: {},
          source: {},
          contentHash: "rev",
        },
      },
    },
  });
  const variant = await prisma.libraryAssetVariant.create({
    data: {
      userId,
      assetId,
      revisionId,
      name: "主参考",
      role: "base",
      axes: {},
      selectedMediaId: mediaId,
    },
  });
  await prisma.libraryAssetMedia.create({
    data: {
      id: mediaId,
      userId,
      variantId: variant.id,
      contentHash: "hash",
      technicalStatus: "valid",
      source: "fixture",
      objectKey: "fixture",
      mimeType: "image/png",
      width: 50,
      height: 50,
      byteSize: 30,
      reviews: {
        create: {
          userId,
          contentHash: "hash",
          scope: { purpose: variant.name },
          status: "approved",
          note: "验收",
        },
      },
    },
  });
  return { assetId, revisionId, mediaId, variantId: variant.id };
}
it("整集入口复用个人已审图，排除同名项目和异主图，撤审后拒绝复用", async () => {
  const owner = await prisma.user.create({
    data: { email: randomUUID() + "@episode.test" },
  });
  const stranger = await prisma.user.create({
    data: { email: randomUUID() + "@episode.test" },
  });
  const standalone = await prisma.project.create({
    data: {
      id: "video-generation-" + randomUUID(),
      title: "文件画板",
      userId: owner.id,
    },
  });
  const mine = await fixture(owner.id);
  await prisma.libraryAssetMedia.update({
    where: { id: mine.mediaId },
    data: { source: "creation_series_sheet" },
  });
  const project = await fixture(owner.id, standalone.id);
  await fixture(stranger.id);
  const source = "第1集\n1-1 内 日 茶馆\n周敏：坐稳了。";
  const board = buildTimedEpisode(
    parseTraditionalScript(source).episodes[0],
    emptyTimedDocument.options
  );
  const scope = "standalone:" + randomUUID();
  await prisma.timedStoryboardRevision.create({
    data: {
      userId: owner.id,
      scope,
      version: 1,
      document: JSON.parse(
        JSON.stringify({ ...emptyTimedDocument, source, boards: [board] })
      ),
    },
  });
  const { projectId } = await openEpisodeWorkbench(owner.id, scope, {
    episodeId: board.episodeId,
    expectedVersion: 1,
  });
  const { document } = await readVideoBoardWorkspace(owner.id, projectId);
  const first = document.cards[0].references;
  expect(first).toMatchObject([
    { ...mine, manual: true, imageLayout: "character-sheet" },
  ]);
  const catalog = await readVideoBoardWorkspace(owner.id, standalone.id);
  expect(
    catalog.assets.find((a) => a.assetId === mine.assetId)?.images[0]
  ).toMatchObject({ imageLayout: "character-sheet", autoBind: true });
  await expect(
    validateVideoBoardReferences(owner.id, standalone.id, {
      ...document,
      cards: [{ ...document.cards[0], startImageReferenceId: first[0].id }],
    })
  ).rejects.toThrow("四栏图");
  await expect(
    validateVideoBoardReferences(owner.id, standalone.id, {
      ...document,
      cards: [
        {
          ...document.cards[0],
          references: [{ ...first[0], imageLayout: undefined }],
        },
      ],
    })
  ).rejects.toThrow("请重新选择");

  await expect(
    validateVideoBoardReferences(owner.id, standalone.id, document)
  ).resolves.toEqual([]);
  const saved = first[0];
  first[0] = { ...saved, ...project };
  await expect(
    validateVideoBoardReferences(owner.id, projectId, document)
  ).rejects.toMatchObject({ status: 403 });
  first[0] = saved;
  await prisma.libraryAssetReview.updateMany({
    where: { mediaId: mine.mediaId },
    data: { revokedAt: new Date() },
  });
  await expect(
    validateVideoBoardReferences(owner.id, projectId, document)
  ).rejects.toMatchObject({ status: 409 });
});

it("场头的内外与时段不影响同名场景绑定，不能自动改绑近似名称", async () => {
  const { id } = await prisma.user.create({
    data: { email: randomUUID() + "@episode.test" },
  });
  const one = await fixture(id);
  await prisma.libraryAsset.update({
    where: { id: one.assetId },
    data: { name: "客厅", kind: "location" },
  });
  const match = async () =>
    (
      await personalStoryboardReferences(
        id,
        [
          {
            sceneId: "s",
            requested: [
              { kind: "location", name: "内 日 客厅" },
              { kind: "location", name: "内 日 邻居家客厅" },
            ],
          },
        ],
        prisma,
        "bind"
      )
    )[0].entries;
  expect(await match()).toMatchObject([
    { assetId: one.assetId, assetName: "客厅" },
    { issue: "缺素材" },
  ]);
  const another = await fixture(id);
  await prisma.libraryAsset.update({
    where: { id: another.assetId },
    data: { name: "客厅", kind: "location" },
  });
  expect((await match())[0]).toMatchObject({ issue: "有同名素材，请核对" });
});
