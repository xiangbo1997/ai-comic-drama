import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import { preparePerformanceProps } from "@/services/muse-performance-props";
import { compileMusePerformance } from "@/lib/muse-performance";
import { pilot } from "../fixtures/muse-performance";
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "muse-props-"));
  vi.stubEnv("ASSET_PRIVATE_MEDIA_DIR", root);
  const sql = await readFile(
    new URL(
      "../../prisma/migrations/20261209060000_video_board/migration.sql",
      import.meta.url
    ),
    "utf8"
  );
  for (const statement of sql
    .split(";")
    .map((x) => x.trim())
    .filter(Boolean))
    await prisma.$executeRawUnsafe(statement);
});
afterAll(async () => {
  await prisma.$disconnect();
  vi.unstubAllEnvs();
  if (root) await rm(root, { recursive: true, force: true });
});

async function setup() {
  const { cards, lines, sheet } = pilot();
  const prefix = randomUUID();
  for (const c of cards) {
    const shot = c.direction!.shots[0];
    for (const r of c.references) r.assetId = prefix + r.assetId;
    for (const st of [shot.stateBefore!, shot.stateAfter!]) {
      st.locationId = prefix + st.locationId;
      for (const actor of st.characters)
        actor.characterId = prefix + actor.characterId;
    }
    for (const actor of shot.continuityPlan!.cast) actor.id = prefix + actor.id;
    if (shot.continuityPlan!.speakerId)
      shot.continuityPlan!.speakerId = prefix + shot.continuityPlan!.speakerId;
  }
  for (const line of Object.values(lines).flat())
    line.speakerId = prefix + line.speakerId;
  cards[0].direction!.shots[0].stateAfter!.props[0].position = "兄妹之间";
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@muse.test" },
  });
  const { id: projectId } = await prisma.project.create({
    data: { userId, title: "九镜" },
  });
  await prisma.$executeRaw`INSERT INTO "VideoBoard" ("id","projectId","userId","version","document") VALUES (${projectId},${projectId},${userId},5,'{}')`;
  const { id: workspaceId } = await prisma.writingWorkspace.create({
    data: { userId, title: "首场", operationId: randomUUID(), settings: {} },
  });
  const { id: artifactId } = await prisma.writingArtifact.create({
    data: { workspaceId, kind: "script", unitKey: "episode-1" },
  });
  const { id: scriptId } = await prisma.writingRevision.create({
    data: {
      artifactId,
      number: 1,
      source: "test",
      content: {},
      text: "剧本",
      contentHash: "test",
      dependenciesHash: "test",
      inputManifest: {},
    },
  });
  await prisma.writingArtifact.update({
    where: { id: artifactId },
    data: { currentRevisionId: scriptId },
  });
  const scope = "standalone:script-" + scriptId;
  const { id: revisionId } = await prisma.timedStoryboardRevision.create({
    data: { scope, userId, version: 6, document: {} },
  });
  const currentRevisionId = randomUUID();
  const asset = await prisma.libraryAsset.create({
    data: {
      userId,
      operationId: randomUUID(),
      name: "缴费单",
      kind: "prop",
      currentRevisionId,
      revisions: {
        create: {
          id: currentRevisionId,
          number: 1,
          contentHash: "rev",
          definition: {},
          source: {},
        },
      },
    },
  });
  const variant = await prisma.libraryAssetVariant.create({
    data: {
      userId,
      assetId: asset.id,
      revisionId: currentRevisionId,
      role: "base",
      name: "道具定稿",
      axes: {},
    },
  });
  const file = await savePrivateAssetImage(
    userId,
    await sharp({
      create: { width: 64, height: 64, channels: 3, background: "#eeefff" },
    })
      .png()
      .toBuffer()
  );
  const media = await prisma.libraryAssetMedia.create({
    data: { userId, variantId: variant.id, source: "test", ...file },
  });
  for (const c of cards)
    for (const r of c.references) {
      if (await prisma.libraryAsset.findUnique({ where: { id: r.assetId } }))
        continue;
      await prisma.libraryAsset.create({
        data: {
          userId,
          id: r.assetId,
          currentRevisionId: randomUUID(),
          kind: r.kind!,
          name: r.name,
          operationId: randomUUID(),
        },
      });
    }
  const ctx = {
    recheckReferences: async () => {},
    userId,
    projectId,
    boardVersion: 5,
    workspaceId,
    workspaceVersion: 1,
    scope,
    scriptId,
    revisionId,
    assets: [asset],
    cards,
    compile: (input: typeof cards) =>
      compileMusePerformance(input, lines, sheet),
  };
  return { ctx, media, variant };
}
it("只读时不选图。确认的并发请求只成功一次，保留导演稿及画板，刷新恢复引用，撤审后不可复用", async () => {
  const { ctx, media, variant } = await setup();
  const before = structuredClone(ctx.cards);
  const result = await preparePerformanceProps(ctx);
  expect(result.images).toMatchObject([
    { name: "缴费单", purpose: "道具定稿" },
  ]);
  expect(result.key).toMatch(/^[a-f0-9]{64}$/);
  const selected = () =>
    prisma.libraryAssetSelection.count({ where: { variantId: variant.id } });
  expect(await selected()).toBe(0);
  await expect(preparePerformanceProps(ctx, "0".repeat(64))).rejects.toThrow();
  const attempts = await Promise.allSettled([
    preparePerformanceProps(ctx, result.key),
    preparePerformanceProps(ctx, result.key),
  ]);
  expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await selected()).toBe(1);
  const refreshed = await preparePerformanceProps(ctx);
  expect(refreshed.key).toBeUndefined();
  expect(refreshed.plan.missingProps).toEqual([]);
  expect(
    refreshed.plan.segments.every((s) =>
      s.references.some((r) => r.mediaId === media.id)
    )
  ).toBe(true);
  expect(
    refreshed.plan.segments.flatMap((s) => s.shots.map((b) => b.director))
  ).toEqual(before.map((c) => c.direction!.shots[0]));
  expect(ctx.cards).toEqual(before);
  const board =
    await prisma.$queryRaw`SELECT version,document FROM "VideoBoard" WHERE id=${ctx.projectId}`;
  expect(board).toEqual([{ version: 5, document: {} }]);
  await prisma.libraryAssetReview.updateMany({
    where: { mediaId: media.id },
    data: { revokedAt: new Date() },
  });
  const revoked = await preparePerformanceProps(ctx);
  expect(revoked.key).toBeUndefined();
  expect(revoked.images).toEqual([]);
  expect(revoked.plan.missingProps[0].required).toBe(true);
});
it("过期的剧本、画板或主图不能继续确认，非本人和重名不提供按钮", async () => {
  const { ctx, variant } = await setup();
  const { key } = await preparePerformanceProps(ctx);
  expect(key).toBeTruthy();
  for (const diff of [
    { userId: "other" },
    { assets: [...ctx.assets, ...ctx.assets] },
  ]) {
    expect(
      (await preparePerformanceProps({ ...ctx, ...diff })).key
    ).toBeUndefined();
  }
  await expect(
    preparePerformanceProps({ ...ctx, boardVersion: 4 }, key)
  ).rejects.toThrow();
  await prisma.writingWorkspace.update({
    where: { id: ctx.workspaceId },
    data: { version: 2 },
  });
  await expect(preparePerformanceProps(ctx, key)).rejects.toThrow();
  expect(
    await prisma.libraryAssetSelection.count({
      where: { variantId: variant.id },
    })
  ).toBe(0);
});
it("确认后编译失败时原子回滚审核与选图", async () => {
  const { ctx, variant, media } = await setup();
  const { key } = await preparePerformanceProps(ctx);
  await expect(
    preparePerformanceProps(
      {
        ...ctx,
        compile: (cards) => {
          if (
            cards.some((c) => c.references.some((r) => r.mediaId === media.id))
          )
            throw Error("演练编译失败");
          return ctx.compile(cards);
        },
      },
      key
    )
  ).rejects.toThrow("演练编译失败");
  expect(
    await prisma.libraryAssetSelection.count({
      where: { variantId: variant.id },
    })
  ).toBe(0);
  expect(
    await prisma.libraryAssetReview.count({ where: { mediaId: media.id } })
  ).toBe(0);
});
