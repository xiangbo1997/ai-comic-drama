import { afterAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { encrypt } from "@/lib/encryption";
import {
  emptyTimedDocument,
  parseBoardTable,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import {
  assetJson,
  createAsset,
  readSceneAssetBindings,
  registerAssetMedia,
  reviewAssetMedia,
} from "@/services/assets/store";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import { saveProjectAssetSet } from "@/services/assets/sets";
import {
  readProjectStoryboard,
  resolveStoryboardVoice,
  saveProjectStoryboard,
} from "@/services/video-storyboard";
import {
  listTimedStoryboardSources,
  readTimedStoryboardSource,
} from "@/services/timed-storyboard-sources";
import { savedProjectSource } from "@/services/assets/scene-generation";
import { readProductionPromptPreview } from "@/services/storyboard-prompt-preview";
import { storyboardReferenceBlock } from "@/lib/video-storyboard";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

afterAll(() => prisma.$disconnect());

it("导入各集并跨项目冻结套装引用，保留审核与角色音色", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-storyboard-"));
  const previousDirectory = process.env.ASSET_PRIVATE_MEDIA_DIR;
  process.env.ASSET_PRIVATE_MEDIA_DIR = directory;
  try {
    const key = randomUUID();
    const user = await prisma.user.create({
      data: { email: `video-${key}@test.invalid` },
    });
    const outsider = await prisma.user.create({
      data: { email: `other-video-${key}@test.invalid` },
    });
    const origin = await prisma.project.create({
      data: { userId: user.id, title: "剧内资产" },
    });
    const project = await prisma.project.create({
      data: { userId: user.id, title: "视频制作" },
    });
    const makeBoard = (episode: string) => ({
      ...parseBoardTable(
        "集,场次,场景,开始,结束,画面,说话人,台词\n1,1,后厨,0,8,秀兰回到后厨,秀兰,回来啦"
      )[0],
      episodeId: episode,
      title: `第 ${episode} 集`,
    });
    const document: TimedDocument = {
      ...emptyTimedDocument,
      mode: "table",
      filename: "剧集",
      boards: [makeBoard("1"), makeBoard("2")],
    };
    const scope = `project:${origin.id}`;
    await prisma.timedStoryboardRevision.create({
      data: {
        userId: user.id,
        scope,
        version: 1,
        document: assetJson(document),
      },
    });
    expect(await listTimedStoryboardSources(user.id)).toEqual([
      expect.objectContaining({ scope, title: origin.title, version: 1 }),
    ]);
    await expect(
      readTimedStoryboardSource(outsider.id, scope, 1)
    ).rejects.toMatchObject({ status: 404 });
    const importInput = {
      action: "import",
      source: { kind: "internal", scope, version: 1 },
    } as const;
    await expect(
      saveProjectStoryboard(user.id, project.id, {
        ...importInput,
        episodeIds: ["1"],
      })
    ).resolves.toMatchObject({ imported: 1 });
    await expect(
      saveProjectStoryboard(user.id, project.id, importInput)
    ).resolves.toMatchObject({ imported: 1 });
    await expect(
      saveProjectStoryboard(user.id, project.id, importInput)
    ).resolves.toMatchObject({ imported: 0 });
    await expect(
      saveProjectStoryboard(outsider.id, project.id, {
        action: "import",
        source: { kind: "file", document },
      })
    ).rejects.toMatchObject({ status: 404 });

    const changed = {
      ...document,
      boards: [makeBoard("1")],
    };
    changed.boards[0].scenes[0].segments[0].shots[0].visual =
      "后厨换了一个机位";
    await prisma.timedStoryboardRevision.create({
      data: {
        userId: user.id,
        scope,
        version: 2,
        document: assetJson(changed),
      },
    });
    const revisedInput = {
      ...importInput,
      source: { ...importInput.source, version: 2 },
    };
    const preview = await saveProjectStoryboard(user.id, project.id, {
      ...revisedInput,
      preview: true,
    });
    expect(preview.importPreview).toMatchObject({
      added: 0,
      changed: 1,
      removed: 0,
      protectedCount: 1,
    });
    await expect(
      saveProjectStoryboard(user.id, project.id, {
        ...revisedInput,
        token: preview.importPreview?.token,
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(
      (await readProjectStoryboard(user.id, project.id)).shots[0].source
        ?.version
    ).toBe(1);

    const image = await savePrivateAssetImage(
      user.id,
      await sharp({
        create: { width: 64, height: 64, channels: 3, background: "gray" },
      })
        .png()
        .toBuffer()
    );
    const character = await createAsset(user.id, {
      projectId: origin.id,
      kind: "character",
      name: "秀兰",
      definition: {
        voiceId: "test-voice",
        voiceProvider: "volcano",
        voiceName: "秀兰音色",
      },
      operationId: `${key}-character`,
    });
    const location = await createAsset(user.id, {
      projectId: origin.id,
      kind: "location",
      name: "后厨",
      definition: {},
      operationId: `${key}-location`,
    });
    const prop = await createAsset(user.id, {
      projectId: origin.id,
      kind: "prop",
      name: "手表",
      definition: {},
      operationId: `${key}-prop`,
    });
    for (const asset of [character, location]) {
      const variant = asset.revision.variants[0];
      const media = await registerAssetMedia(user.id, {
        ...image,
        variantId: variant.id,
        source: "test-fixture",
      });
      if (asset.kind === "character")
        await reviewAssetMedia(user.id, asset.id, {
          mediaId: media.id,
          scope: { purpose: variant.name },
          status: "approved",
          note: "测试参考图",
          viewed: true,
        });
    }
    const set = await saveProjectAssetSet(user.id, origin.id, {
      name: "视频套装",
      operationId: `${key}-set`,
    });
    const matchInput = { action: "match", assetSetId: set.id } as const;
    const matched = await saveProjectStoryboard(
      user.id,
      project.id,
      matchInput
    );
    expect(matched.shots).toHaveLength(2);
    const shot = matched.shots[0];
    expect(shot.selectedIds.sort()).toEqual([character.id, location.id].sort());
    expect(shot.unavailableIds).toEqual([location.id]);
    const getParams = async () =>
      (
        await prisma.project.findUniqueOrThrow({
          where: { id: project.id },
          select: { generationParams: true },
        })
      ).generationParams;
    expect(storyboardReferenceBlock(await getParams(), shot.sceneId)).toContain(
      "待生成或审核"
    );
    expect(shot.source).toEqual({ scope, version: 1, episodeId: "1" });
    const tasksBefore = await prisma.generationTask.count({
      where: { projectId: project.id },
    });
    const previewInput = { sceneId: shot.sceneId };
    const inputPreview = await readProductionPromptPreview(
      user.id,
      project.id,
      previewInput
    );
    expect(inputPreview).toMatchObject({
      sourceVersion: 1,
      originMs: 0,
      shots: [
        {
          sceneId: shot.sceneId,
          slots: [],
          issue: expect.stringContaining("请选择"),
        },
      ],
    });
    expect(
      (await readProductionPromptPreview(user.id, project.id, previewInput))
        .sourceFingerprint
    ).toBe(inputPreview.sourceFingerprint);
    await expect(
      readProductionPromptPreview(outsider.id, project.id, previewInput)
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await prisma.generationTask.count({ where: { projectId: project.id } })
    ).toBe(tasksBefore);
    const binding = await readSceneAssetBindings(user.id, shot.sceneId);
    expect(binding.binding?.items).toHaveLength(1);
    expect(binding.binding?.items[0].revisionId).toBe(character.revision.id);
    expect(binding.binding?.scriptRevisionId).toBe(
      (await savedProjectSource(user.id, project.id)).sourceRevisionId
    );
    await expect(
      resolveStoryboardVoice(user.id, project.id, shot.sceneId)
    ).resolves.toEqual({
      id: "test-voice",
      provider: "volcano",
      name: "秀兰音色",
    });
    await saveProjectStoryboard(user.id, project.id, {
      action: "references",
      assetSetId: set.id,
      sceneId: shot.sceneId,
      selectedIds: [character.id, prop.id],
    });
    await saveProjectStoryboard(user.id, project.id, matchInput);
    const persisted = (await readProjectStoryboard(user.id, project.id))
      .shots[0];
    expect(persisted.selectedIds.sort()).toEqual(
      [character.id, prop.id].sort()
    );
    expect(persisted.unavailableIds).toEqual([prop.id]);
    await saveProjectStoryboard(user.id, project.id, {
      action: "references",
      assetSetId: set.id,
      sceneId: shot.sceneId,
      selectedIds: [character.id],
    });
    expect(
      storyboardReferenceBlock(await getParams(), shot.sceneId)
    ).toBeNull();
    await saveProjectStoryboard(user.id, project.id, {
      action: "video-input",
      sceneId: shot.sceneId,
      mode: "asset-references",
    });
    const provider = await prisma.aIProvider.create({
      data: {
        name: "测试 Muse",
        slug: `muse-${key}`,
        category: "VIDEO",
        apiProtocol: "muse2api",
        models: [],
      },
    });
    const keyInput = encrypt("local-provider-test");
    const config = await prisma.userAIConfig.create({
      data: {
        userId: user.id,
        providerId: provider.id,
        selectedModel: "muse-video",
        apiKey: keyInput.encrypted,
        apiKeyIv: keyInput.iv,
      },
    });
    const ready = await readProductionPromptPreview(user.id, project.id, {
      ...previewInput,
      videoConfigId: config.id,
    });
    expect(ready.shots[0]).toMatchObject({
      model: "muse-video",
      slots: [{ slot: "[图1]", name: "秀兰", purpose: "角色参考" }],
    });
    expect(ready.shots[0].issue).toBeUndefined();
    expect(ready.sourceFingerprint).not.toBe(inputPreview.sourceFingerprint);
    expect(JSON.stringify(ready)).not.toMatch(
      /local-provider-test|\/api\/asset-media|objectKey/
    );
    expect(
      await prisma.generationTask.count({ where: { projectId: project.id } })
    ).toBe(tasksBefore);
  } finally {
    if (previousDirectory === undefined)
      delete process.env.ASSET_PRIVATE_MEDIA_DIR;
    else process.env.ASSET_PRIVATE_MEDIA_DIR = previousDirectory;
    await rm(directory, { recursive: true, force: true });
  }
});
