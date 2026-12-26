import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  snapshotWritingWorkspace,
  computeWritingDependencies,
} from "@/services/screenplay/store";
import { stableHash } from "@/lib/stable-hash";
import type { CreationRun } from "@/lib/creation-agent";
import { MUSE_MAX_SECONDS } from "@/lib/muse2api-settings";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import {
  buildTimedEpisode,
  parseTraditionalScript,
  timedDefaults,
  timedDocumentSchema,
} from "@/lib/timed-storyboard";
import { persistCreationArtifacts } from "@/services/creation-agent-artifacts";
import {
  boardScenes,
  prepareSeriesSource,
  assertSeriesSource,
} from "@/services/creation-series-source";

afterAll(() => prisma.$disconnect());

const dialogue = "我亲手收回钥匙。";
const latest =
  "1-1 内 日 桂芳家客厅\n△ 6 月 28 日上午。卷尺刚拉过桌边，林桂芳收起钥匙。\n林桂芳：今天谁也不许拿我的房本。";

async function fixture(
  long: boolean | number = false,
  speaker = "林桂芳",
  extras: string[] = [],
  clipSec = timedDefaults.clipSec
) {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const run: CreationRun = {
    id: randomUUID(),
    status: "ready",
    modelId: "model",
    configId: "config",
    error: null,
    brief: {
      title: "房子",
      requirements: "主人公守住自己的房子并重建家庭边界。",
      audience: "都市短剧",
      style: "写实",
      aspectRatio: "9:16",
      seconds: typeof long === "number" ? long : 30,
      episodeCount: 1,
    },
  };
  const result = await prisma.$transaction((tx) =>
    persistCreationArtifacts(
      tx,
      userId,
      run.id,
      run.brief,
      {
        episodes: [
          {
            title: "取回钥匙",
            shots: Array.from({ length: long ? 1 : 3 }, (_, i) => ({
              heading: `1-${i + 1} 内 日 调解室`,
              location: "调解室",
              description: "林桂芳在调解室签字。",
              speaker,
              dialogue,
              duration: long ? run.brief.seconds : 10,
              cameraMovement: "固定",
              characters: ["林桂芳", ...extras],
            })),
          },
        ],
        assets: [
          { kind: "character", name: "林桂芳", description: "独居母亲" },
          ...extras.map((name) => ({
            kind: "character" as const,
            name,
            description: "邻居",
          })),
        ],
      },
      clipSec
    )
  );
  run.result = result;
  const original = result.episodes[0].projectId;
  const artifact = await prisma.writingArtifact.findFirstOrThrow({
    where: { workspaceId: result.screenplayId, kind: "script" },
    include: { currentRevision: true },
  });
  const author = artifact.currentRevision!;
  async function revise(text = latest, source = "ai_agent") {
    const content = {
      text,
      unitKey: "episode-1",
      characterIds: ["mother"],
      title: "取回钥匙",
      events: [],
      props: [],
      estimatedSeconds: 30,
    };
    const previous = await prisma.writingRevision.findFirstOrThrow({
      where: { artifactId: artifact.id },
      orderBy: { number: "desc" },
    });
    const revision = await prisma.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: previous.number + 1,
        text,
        content,
        contentHash: stableHash({ content, text }),
        dependenciesHash: author.dependenciesHash,
        source,
        inputManifest: {
          source: "editorial_adaptation",
          parentRevisionId: previous.id,
        },
      },
    });
    await prisma.writingArtifact.update({
      where: { id: artifact.id },
      data: { currentRevisionId: revision.id, version: { increment: 1 } },
    });
    return revision;
  }
  return { userId, run, original, artifact, author, revise };
}

it("同稿沿用原项目，跨用户拒绝，原稿超长镜拆为独立短镜且台词只说一次", async () => {
  const short = await fixture();
  expect(
    (await prepareSeriesSource(short.userId, short.run, 1)).projectId
  ).toBe(short.original);
  // 使用作品保存的段长。相同的 30 秒原镜在默认 15 秒配置下必须拆分。
  const defaults = await fixture(MUSE_MAX_SECONDS);
  const splitDefault = await prepareSeriesSource(
    defaults.userId,
    defaults.run,
    1
  );
  expect(splitDefault.projectId).not.toBe(defaults.original);
  expect(splitDefault.sceneCount).toBe(2);
  const boundary = await fixture(
    MUSE_MAX_SECONDS,
    undefined,
    [],
    MUSE_MAX_SECONDS
  );
  expect(
    (await prepareSeriesSource(boundary.userId, boundary.run, 1)).projectId
  ).toBe(boundary.original);
  const { userId, run, original } = await fixture(45);
  await expect(prepareSeriesSource(short.userId, run, 1)).rejects.toThrow();
  const result = await prepareSeriesSource(userId, run, 1);
  expect(result.projectId).not.toBe(original);
  const scenes = await prisma.scene.findMany({
    where: { projectId: result.projectId },
    orderBy: { order: "asc" },
  });
  expect(scenes.reduce((sum, s) => sum + s.duration, 0)).toBe(45);
  expect(scenes.every((s) => s.duration <= MUSE_MAX_SECONDS)).toBe(true);
  expect(scenes.map((s) => s.dialogue).join("")).toBe(dialogue);
  // 现行模型上限为 30 秒，原始长场已切成三个独立 15 秒镜头，彼此不应标作续拍。
  expect(scenes.map((s) => s.duration)).toEqual([15, 15, 15]);
  expect(scenes.some((s) => s.description.startsWith("【同镜续拍】"))).toBe(
    false
  );
  const published = await prisma.timedStoryboardRevision.findFirstOrThrow({
    where: { userId, scope: run.result!.storyboardId },
  });
  const board = timedDocumentSchema.parse(published.document).boards[0];
  // 单独验证一个超出模型上限的长镜。只有同镜的第二段才是续拍。
  board.scenes[0].segments[0].shots[0].endMs = 45000;
  const defaultParts = boardScenes(board, []);
  expect(
    defaultParts.map((s) => s.description.startsWith("【同镜续拍】"))
  ).toEqual([false, true, true, false, false]);
  const split = boardScenes(
    { ...board, options: { ...board.options, clipSec: MUSE_MAX_SECONDS } },
    []
  );
  expect(split.map((s) => s.description.startsWith("【同镜续拍】"))).toEqual([
    false,
    true,
    false,
    false,
  ]);
  expect(split[1].description).toBe("【同镜续拍】" + split[0].description);
  const source = await prisma.project.findUniqueOrThrow({
    where: { id: original },
    include: { scenes: true },
  });
  expect(source.scenes).toHaveLength(1);
  expect(source.scenes[0].description).toBe(
    "1-1 内 日 调解室 · 调解室 · 林桂芳在调解室签字。"
  );
  expect(source.inputText).not.toContain("【同镜续拍】");
  const copy = await prisma.project.findUniqueOrThrow({
    where: { id: result.projectId },
  });
  expect(copy.generationParams).toMatchObject({
    creationSeriesSource: { originId: original, storyboard: { version: 1 } },
  });
  await assertSeriesSource(userId, run, 1, result.projectId, result.revisionId);
});

it("当前 Agent 草稿并发只建一个独立项目，沿用原角色并核对稿件和制作分镜", async () => {
  const { userId, run, original, artifact, revise } = await fixture();
  const parent = await prisma.project.findUniqueOrThrow({
    where: { id: original },
    include: { characters: true, scenes: true },
  });
  await revise("1-1 内 日 客厅\n△ 林桂芳站起来。\n林桂芳：别走。");
  const revision = await revise();
  const [a, b] = await Promise.all([
    prepareSeriesSource(userId, run, 1),
    prepareSeriesSource(userId, run, 1),
  ]);
  expect(a).toEqual(b);
  expect(a).toMatchObject({ unconfirmed: true, revisionId: revision.id });
  expect(a.projectId).not.toBe(original);
  const saved = await prisma.project.findUniqueOrThrow({
    where: { id: a.projectId },
    include: {
      characters: true,
      scenes: { orderBy: { order: "asc" }, include: { sceneCharacters: true } },
    },
  });
  expect(saved).toMatchObject({
    inputText: latest,
    seriesId: null,
    episodeNumber: null,
    generationParams: {
      writingSource: {
        workspaceId: run.result!.screenplayId,
        revisionId: a.revisionId,
      },
    },
  });
  expect(saved.characters[0].characterId).toBe(
    parent.characters[0].characterId
  );
  expect(saved.scenes).toHaveLength(a.sceneCount);
  expect(saved.scenes.every((s) => s.duration <= 10)).toBe(true);
  expect(saved.scenes.map((s) => s.dialogue).join("")).toBe(
    "今天谁也不许拿我的房本。"
  );
  expect(
    saved.scenes.find((s) => s.dialogue)?.sceneCharacters[0].characterId
  ).toBe(parent.characters[0].characterId);
  expect(await prisma.project.count({ where: { userId } })).toBe(2);
  expect(
    (
      await prisma.writingArtifact.findUniqueOrThrow({
        where: { id: artifact.id },
      })
    ).confirmed
  ).toBe(false);
  expect(
    (await prisma.project.findUniqueOrThrow({ where: { id: original } }))
      .inputText
  ).toBe(parent.inputText);
  await prisma.scene.update({
    where: { id: saved.scenes[0].id },
    data: { imageUrl: "/image.png", imageStatus: "COMPLETED" },
  });
  await assertSeriesSource(userId, run, 1, a.projectId, a.revisionId);
  const first = saved.scenes[0];
  await prisma.scene.update({
    where: { id: first.id },
    data: { duration: first.duration + 1 },
  });
  await expect(
    assertSeriesSource(userId, run, 1, a.projectId, a.revisionId)
  ).rejects.toThrow();
  await prisma.scene.update({
    where: { id: first.id },
    data: {
      videoUrl: "/finished.mp4",
      videoStatus: "COMPLETED",
      locationKey: "客厅",
    },
  });
  await assertSeriesSource(userId, run, 1, a.projectId, a.revisionId);
  expect(await prepareSeriesSource(userId, run, 1)).toEqual(a);
  await prisma.scene.update({
    where: { id: saved.scenes[0].id },
    data: { description: "手改镜头" },
  });
  await expect(
    assertSeriesSource(userId, run, 1, a.projectId, a.revisionId)
  ).rejects.toThrow();
  await revise(latest + "\n△ 林桂芳起身。");
  await expect(
    assertSeriesSource(userId, run, 1, a.projectId, a.revisionId)
  ).rejects.toThrow();
  expect(
    (
      await prisma.scene.findUniqueOrThrow({
        where: { id: saved.scenes[0].id },
      })
    ).description
  ).toBe("手改镜头");
});

it("历史回执的导入副本与创作工作区不同，制作使用当前创作正文", async () => {
  const { userId, run, original, revise } = await fixture();
  const revision = await revise();
  const workspaceId = run.result!.screenplayId;
  run.writingWorkspaceId = workspaceId;
  run.result!.screenplayId = "legacy-import";
  const params = (
    await prisma.project.findUniqueOrThrow({ where: { id: original } })
  ).generationParams;
  await prisma.project.update({
    where: { id: original },
    data: {
      generationParams: {
        ...(params as object),
        screenplayId: "legacy-import",
      },
    },
  });
  const prepared = await prepareSeriesSource(userId, run, 1);
  expect(prepared.revisionId).toBe(revision.id);
  await assertSeriesSource(
    userId,
    run,
    1,
    prepared.projectId,
    prepared.revisionId
  );
  const saved = await prisma.project.findUniqueOrThrow({
    where: { id: prepared.projectId },
  });
  expect(saved.generationParams).toMatchObject({
    writingSource: { workspaceId },
  });
  await prisma.writingWorkspace.update({
    where: { id: workspaceId },
    data: { operationId: "other" },
  });
  await expect(prepareSeriesSource(userId, run, 1)).rejects.toThrow("不属于");
});

it("人工锁、过时依赖和失败审核均不进入制作", async () => {
  const { userId, run, artifact, revise } = await fixture();

  const revision = await revise();
  await prisma.writingArtifact.update({
    where: { id: artifact.id },
    data: { locked: true },
  });
  await expect(prepareSeriesSource(userId, run, 1)).rejects.toThrow();
  await prisma.writingArtifact.update({
    where: { id: artifact.id },
    data: { locked: false },
  });
  await prisma.writingRevision.update({
    where: { id: revision.id },
    data: { dependenciesHash: "old" },
  });
  await expect(prepareSeriesSource(userId, run, 1)).rejects.toThrow();
  await prisma.writingRevision.update({
    where: { id: revision.id },
    data: { dependenciesHash: revision.dependenciesHash },
  });
  await prisma.writingReview.create({
    data: {
      revisionId: revision.id,
      contentHash: revision.contentHash,
      dependenciesHash: revision.dependenciesHash,
      status: "fail",
      report: { readManifest: [], issues: [], dimensions: [] },
    },
  });
  await expect(prepareSeriesSource(userId, run, 1)).rejects.toThrow();
  expect(await prisma.project.count({ where: { userId } })).toBe(1);
});

it("当前稿有已存时间分镜则采用该版本，分镜更新后旧制作计划失效", async () => {
  const { userId, run, revise } = await fixture();
  const revision = await revise();
  const source = screenplayStoryboardBlock(1, "取回钥匙", revision.text);
  const options = { ...timedDefaults, clipSec: 10 as const };
  const board = buildTimedEpisode(
    parseTraditionalScript(source).episodes[0],
    options
  );
  const scope = "standalone:script-" + revision.id;
  async function publish(version: number) {
    board.scenes[0].segments[0].shots[0].visual = "最新镜头" + version;
    await prisma.timedStoryboardRevision.create({
      data: {
        userId,
        scope,
        version,
        document: {
          mode: "script",
          filename: "房子",
          source,
          options,
          boards: [board],
          screenplay: {
            workspaceId: run.result!.screenplayId,
            unitKey: "episode-1",
            revisionId: revision.id,
            revisionNumber: revision.number,
            style: "写实",
            configId: "config",
            modelId: "model",
          },
        },
      },
    });
  }
  await publish(1);
  const a = await prepareSeriesSource(userId, run, 1);
  expect(
    (
      await prisma.scene.findFirstOrThrow({
        where: { projectId: a.projectId },
        orderBy: { order: "asc" },
      })
    ).description
  ).toContain("最新镜头1");
  await publish(2);
  await expect(
    assertSeriesSource(userId, run, 1, a.projectId, a.revisionId)
  ).rejects.toThrow();
  const b = await prepareSeriesSource(userId, run, 1);
  expect(b.projectId).not.toBe(a.projectId);
});

it("未确认的人工稿不得自动制作，已确认的当前稿可制作", async () => {
  const { userId, run, artifact, revise } = await fixture();
  await revise(latest, "human");
  await expect(prepareSeriesSource(userId, run, 1)).rejects.toThrow("人工稿");
  await prisma.writingArtifact.update({
    where: { id: artifact.id },
    data: { confirmed: true },
  });
  expect((await prepareSeriesSource(userId, run, 1)).unconfirmed).toBe(false);
});

it("同场短问答与动作并行，保留发言次序、旁白及 OS/VO，画外声不做口型", async () => {
  const { userId, run, revise } = await fixture();
  await revise(
    [
      "1-1 内 日 客厅",
      "△ 林桂芳伸手。",
      "林桂芳：钥匙呢？",
      "阿姨：在这。",
      "△ 林桂芳拉开抽屉。",
      "旁白：她还是迟了一步。",
      "林桂芳（OS）：怎么可能？",
      "阿姨（VO）：我明明放在这里。",
      "1-2 外 日 街口",
      "△ 林桂芳抬手拦车。",
      "林桂芳：走。",
    ].join("\n")
  );
  const prepared = await prepareSeriesSource(userId, run, 1);
  const rows = await prisma.scene.findMany({
    where: { projectId: prepared.projectId },
    orderBy: { order: "asc" },
  });
  expect(rows.length).toBeLessThanOrEqual(5);
  expect(rows[0].dialogue).toBe("林桂芳：钥匙呢？\n阿姨：在这。");
  expect(rows.some((s) => s.narration === "她还是迟了一步。")).toBe(true);
  expect(
    rows.some((s) => s.dialogue?.includes("林桂芳（OS）：怎么可能？"))
  ).toBe(true);
  expect(
    rows.some((s) => s.dialogue?.includes("阿姨（VO）：我明明放在这里。"))
  ).toBe(true);
  expect(rows.at(-1)?.locationKey).toBe("街口");
  await assertSeriesSource(
    userId,
    run,
    1,
    prepared.projectId,
    prepared.revisionId
  );
});

it("对齐骨架别名，电话画外人不入画，初版稿同样保留旁白", async () => {
  const { userId, run, revise } = await fixture();
  const workspaceId = run.result!.screenplayId;
  const skeleton = await prisma.writingArtifact.create({
    data: { workspaceId, kind: "skeleton", version: 1 },
  });
  const content = { characters: [{ name: "林桂芳", aliases: ["桂芳"] }] };
  const sr = await prisma.writingRevision.create({
    data: {
      artifactId: skeleton.id,
      number: 1,
      text: "人物",
      source: "ai_agent",
      inputManifest: {},
      content,
      contentHash: stableHash({ content, text: "人物" }),
      dependenciesHash: computeWritingDependencies(
        await snapshotWritingWorkspace(prisma, userId, workspaceId),
        "skeleton",
        "global"
      ),
    },
  });
  await prisma.writingArtifact.update({
    where: { id: skeleton.id },
    data: { currentRevisionId: sr.id },
  });
  const rev = await revise(
    "1-1 内 日 客厅\n△ 桂芳收起钥匙。\n旁白：她不再迟疑。\n1-2 内 日 书房\n△ 手机显示桂芳来电。\n桂芳（免提）：别过来。"
  );
  await prisma.writingRevision.update({
    where: { id: rev.id },
    data: {
      dependenciesHash: computeWritingDependencies(
        await snapshotWritingWorkspace(prisma, userId, workspaceId),
        "script",
        "episode-1"
      ),
    },
  });
  const source = await prepareSeriesSource(userId, run, 1);
  const rows = await prisma.scene.findMany({
    where: { projectId: source.projectId },
    orderBy: { order: "asc" },
  });
  expect(rows[0].selectedCharacterIds).toHaveLength(1);
  expect(rows[1].selectedCharacterIds).toHaveLength(0);
  expect(rows[1].dialogue).toContain("VO");
  const initial = await fixture(false, "旁白");
  const first = await prepareSeriesSource(initial.userId, initial.run, 1);
  expect(
    (
      await prisma.scene.findFirstOrThrow({
        where: { projectId: first.projectId },
      })
    ).narration
  ).toBe(dialogue);
});

it("自动拆镜只绑定物理在场人员，画外音听者无口型，移除的实物文字不在后续首帧复现", async () => {
  const { userId, run, revise } = await fixture(false, "林桂芳", [
    "苏琴",
    "何平",
    "王舟",
  ]);
  const text = [
    "1-1 内 日 客厅",
    "△ 窗框贴金色「吉」字。何平转身，苏琴拉着林桂芳的手。",
    "林桂芳：先把窗户上的那张纸撕下来吧。",
    "△ 苏琴把「吉」字撕下，何平跨出门槛。苏琴对电话另一头的王舟说话，林桂芳听着。",
    "苏琴：我现在把这件事讲清楚。",
    "王舟（电话）：我在听。",
    "△ 林桂芳翻看纸条，上面可辨「收款人 王舟」。王舟的名字响起，苏琴点头。",
    "林桂芳：知道了。",
  ].join("\n");
  await revise(text);
  const prepared = await prepareSeriesSource(userId, run, 1);
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: prepared.projectId },
    include: {
      scenes: {
        orderBy: { order: "asc" },
        include: { sceneCharacters: { include: { character: true } } },
      },
    },
  });
  expect(project.inputText).toBe(text);
  expect(project.generationParams).toMatchObject({
    creationSeriesSource: { draftVisuals: 1 },
  });
  const rows = project.scenes;
  expect(rows).toHaveLength(4);
  expect(rows.every((s) => !s.description.startsWith("【同镜续拍】"))).toBe(
    true
  );
  const names = (s: (typeof rows)[number]) =>
    s.sceneCharacters.map((c) => c.character.name).sort();
  expect(names(rows[1])).toEqual(["何平", "苏琴", "林桂芳"].sort());
  expect(rows[2].dialogue).toBe("VO：王舟（电话）：我在听。");
  expect(rows[2].sceneCharacters.every((c) => c.dialogue === null)).toBe(true);
  for (const row of rows.slice(2)) {
    expect(names(row)).toEqual(["苏琴", "林桂芳"].sort());
    expect(row.selectedCharacterIds.slice().sort()).toEqual(
      row.sceneCharacters.map((c) => c.characterId).sort()
    );
    expect(row.description).toContain("窗框");
    expect(row.description).toContain("空白");
    expect(row.description).not.toContain("「吉」");
  }
  expect(rows[3].description).toContain("收款人 王舟");
  await assertSeriesSource(
    userId,
    run,
    1,
    prepared.projectId,
    prepared.revisionId
  );
});
