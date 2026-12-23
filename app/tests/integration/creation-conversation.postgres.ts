import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import type { CreationBrief } from "@/lib/creation-agent";
import { persistCreationArtifacts } from "@/services/creation-agent-artifacts";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";

afterAll(() => prisma.$disconnect());

it("同项目的会话分开读取，旧会话超过一页仍可访问，其他账号不可见", async () => {
  const userId = randomUUID();
  const thread = "new-" + randomUUID();
  const sessionId = randomUUID();
  const otherId = randomUUID();
  const start = Date.now() - 60_000;
  const base = { kind: "creation_conversation_turn", userId, thread };
  const first = { requestId: randomUUID(), message: "第一句话", sessionId };
  await prisma.generationTask.createMany({
    data: [
      { ...base, ...first },
      { ...base, requestId: randomUUID(), message: "原会话最后一句" },
      ...Array.from({ length: 52 }, (_, index) => ({
        ...base,
        sessionId: otherId,
        message: "另一会话" + index,
        requestId: randomUUID(),
      })),
    ].map((input, index) => ({
      type: "SCRIPT_PARSE" as const,
      status: "COMPLETED" as const,
      input,
      createdAt: new Date(start + index * 500),
      output: { receipt: { text: "已收到" } },
    })),
  });
  const read = (id?: string) => readCreationConversation(userId, thread, id);
  const view = await read(sessionId);
  expect(view.turns.map((t) => t.message)).toEqual(["第一句话"]);
  expect(view.sessions).toEqual(
    expect.arrayContaining([
      { id: sessionId, label: "第一句话" },
      { id: otherId, label: "另一会话0" },
    ])
  );
  expect((await read()).turns.map((t) => t.message)).toEqual([
    "原会话最后一句",
  ]);
  expect((await read(otherId)).turns).toHaveLength(50);
  expect((await read(randomUUID())).turns).toEqual([]);
  expect(
    await readCreationConversation(randomUUID(), thread, sessionId)
  ).toMatchObject({
    sessions: [],
    turns: [],
  });
  await expect(
    submitCreationTurn(userId, { thread, ...first, sessionId: otherId })
  ).rejects.toThrow("同一请求编号");
});

it("从第9集分镜承接10集，持久回读正文绑定、画布资产及作品归属", async () => {
  const owner = await prisma.user.create({
    data: { email: "agent-" + randomUUID() + "@example.test" },
  });
  const stranger = await prisma.user.create({
    data: { email: "agent-" + randomUUID() + "@example.test" },
  });
  const brief: CreationBrief = {
    title: "房本上的名字",
    requirements: "林桂芳守住自己的房子并重建家庭边界。",
    audience: "都市短剧",
    style: "国产都市写实",
    aspectRatio: "9:16",
    seconds: 30,
    episodeCount: 10,
  };
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_agent",
        userId: owner.id,
        brief,
        configId: "config",
        modelId: "model",
      },
    },
  });
  const result = await prisma.$transaction((tx) =>
    persistCreationArtifacts(tx, owner.id, row.id, brief, {
      episodes: Array.from({ length: 10 }, (_, index) => ({
        title: `第${index + 1}集`,
        shots: [
          {
            heading: `${index + 1}-1 内 日 调解室`,
            location: "调解室",
            description: "林桂芳在调解室签字。",
            speaker: "林桂芳",
            dialogue: "我亲手收回钥匙。",
            duration: 30,
            cameraMovement: "固定",
            characters: ["林桂芳"],
          },
        ],
      })),
      assets: [
        { kind: "character", name: "林桂芳", description: "独居母亲" },
        { kind: "location", name: "调解室", description: "社区调解室" },
      ],
    })
  );
  const writing = await prisma.writingWorkspace.findMany({
    where: { userId: owner.id },
    include: { units: true, artifacts: true },
  });
  expect(writing).toEqual([
    expect.objectContaining({
      id: result.screenplayId,
      operationId: `creation:${row.id}`,
      settings: expect.objectContaining({ requirements: brief.requirements }),
      units: expect.arrayContaining([
        expect.objectContaining({ key: "episode-10" }),
      ]),
    }),
  ]);
  expect(
    writing[0].artifacts.filter(({ kind }) => kind === "script")
  ).toHaveLength(10);

  await prisma.generationTask.update({
    where: { id: row.id },
    data: { output: { status: "ready", brief, result } },
  });

  const first = {
    thread: row.id,
    requestId: randomUUID(),
    message: "第9集分镜",
  };
  const [sent, duplicate] = await Promise.all([
    submitCreationTurn(owner.id, first),
    submitCreationTurn(owner.id, first),
  ]);
  expect(duplicate.id).toBe(sent.id);
  await expect(submitCreationTurn(stranger.id, first)).rejects.toThrow(
    "项目不存在"
  );
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.at(-1)?.status
    )
    .toBe("ready");
  await submitCreationTurn(owner.id, {
    thread: row.id,
    requestId: randomUUID(),
    message: "10集",
  });
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.at(-1)?.status
    )
    .toBe("ready");

  const snapshot = await readCreationConversation(owner.id, row.id);
  expect(snapshot.turns.at(-1)?.director?.dispatch).toMatchObject({
    episode: 10,
  });
  const { directorContext } = await import("@/services/director-context");
  const data = await directorContext(owner.id, {
    thread: row.id,
    run: snapshot.run!,
    episode: 10,
    message: "分镜",
  });
  expect(snapshot.nodes.find(({ id }) => id === "storyboard:1")?.detail).toBe(
    "2 镜 · 初稿"
  );
  expect(data?.report.stages[0].state).toBe("skipped");
  expect(data?.report.next).toBe("G5");
  expect(data?.report.stages[7].detail).toContain("当前正文分镜");
  expect(data?.report.stages[7].detail).toContain("2 镜");
  expect(
    data?.report.knowledge.some(
      (k) => k.gate === "G6" && k.source === "revision"
    )
  ).toBeTruthy();
  expect(snapshot.turns.map((turn) => turn.receipt?.nodeId)).toEqual([
    "storyboard:9",
    "storyboard:10",
  ]);
  expect(snapshot.nodes.find(({ id }) => id === "storyboard:10")).toMatchObject(
    {
      detail: "已保存当前分镜",
      dependsOn: ["script", ...result.assetIds!.map((id) => "asset:" + id)],
    }
  );
  const script = await prisma.writingArtifact.findFirstOrThrow({
    where: {
      workspaceId: result.screenplayId,
      unitKey: "episode-10",
      kind: "script",
    },
  });
  const linked = await prisma.timedStoryboardRevision.findFirstOrThrow({
    where: { scope: "standalone:script-" + script.currentRevisionId },
  });
  expect(linked.document).toMatchObject({
    screenplay: {
      workspaceId: result.screenplayId,
      revisionId: script.currentRevisionId,
      unitKey: "episode-10",
    },
    boards: [
      {
        episodeId: "10",
        options: { aspect: "9:16" },
        scenes: [{ assetIds: result.assetIds }],
      },
    ],
  });
  const edit = {
    thread: row.id,
    requestId: randomUUID(),
    message: "把第10集分镜第1镜台词改成「七天后，我收房。」",
  };
  await submitCreationTurn(owner.id, edit);
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.find(
          ({ id }) => id === edit.requestId
        )?.status
    )
    .toBe("ready");
  const history = await prisma.timedStoryboardRevision.findMany({
    where: { scope: linked.scope },
    orderBy: { version: "desc" },
  });
  expect(history).toHaveLength(2);
  expect(history[0].document).toMatchObject({
    boards: [
      {
        scenes: [
          { segments: [{ shots: [{ dialogue: "七天后，我收房。" }] }, {}] },
        ],
      },
    ],
  });
  expect(history[1].document).toEqual(linked.document);

  const production = result.episodes[9];
  const roughCut = {
    thread: row.id,
    requestId: randomUUID(),
    message: "第十集粗剪",
  };
  await prisma.project.update({
    where: { id: production.projectId },
    data: { inputText: "旧制作正文" },
  });
  await submitCreationTurn(owner.id, roughCut);
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.find(
          ({ id }) => id === roughCut.requestId
        )?.receipt
    )
    .toMatchObject({
      text: expect.stringContaining("正文已更新"),
      intent: { command: "status", episode: 10, view: "rough-cut" },
      suggestions: [
        { href: "/screenplays/" + result.screenplayId },
        { href: "/editor/" + production.projectId + "/video-edit" },
      ],
    });

  await prisma.user.update({ where: { id: owner.id }, data: { credits: 0 } });
  const assets = {
    thread: row.id,
    requestId: randomUUID(),
    message: "补齐资产主图",
  };
  await submitCreationTurn(owner.id, assets);
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.find(
          ({ id }) => id === assets.requestId
        )?.receipt?.pending?.command
    )
    .toBe("assets");
  const approved = { thread: row.id, requestId: randomUUID(), message: "确认" };
  await submitCreationTurn(owner.id, approved);
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.find(
          ({ id }) => id === approved.requestId
        )?.receipt?.text
    )
    .toContain("当前余额 0");
  expect(
    await prisma.libraryAssetPlan.count({ where: { userId: owner.id } })
  ).toBe(0);

  expect((await readCreationConversation(stranger.id, row.id)).nodes).toEqual(
    []
  );
  expect(
    await prisma.project.count({
      where: { userId: owner.id, seriesId: result.seriesId },
    })
  ).toBe(10);

  // 已剪好的视频可以直接关联分镜，没有助手执行单也应能按顺序播放。
  const projectId = result.episodes[0].projectId;
  await prisma.scene.updateMany({
    where: { projectId },
    data: { videoStatus: "COMPLETED", videoUrl: "/uploads/first.mp4" },
  });
  await prisma.scene.createMany({
    data: (
      [
        { order: 3, videoStatus: "COMPLETED", videoUrl: "/uploads/third.mp4" },
        { order: 2, videoStatus: "PROCESSING", videoUrl: "/uploads/old.mp4" },
        { order: 4, videoStatus: "COMPLETED", videoUrl: null },
      ] as const
    ).map((scene) => ({ ...scene, projectId, description: "片段" })),
  });
  const videos = async () =>
    (await readCreationConversation(owner.id, row.id)).nodes.filter(
      (node) => node.type === "video"
    );
  expect(await videos()).toEqual([
    expect.objectContaining({
      id: "video:1",
      dependsOn: ["storyboard:1"],
      detail: "2 / 4 个片段可播放",
      clips: [
        { order: 1, url: "/uploads/first.mp4" },
        { order: 3, url: "/uploads/third.mp4" },
      ],
    }),
  ]);
  await prisma.scene.updateMany({
    where: { projectId },
    data: { videoStatus: "FAILED" },
  });
  expect(await videos()).toEqual([]);
});
