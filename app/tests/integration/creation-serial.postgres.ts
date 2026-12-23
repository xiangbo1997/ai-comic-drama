import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { readCreationConversation } from "@/services/creation-conversation";
import { chatCompletion } from "@/services/ai";
import {
  createCreationRun,
  readCreationRun,
  retryCreationRun,
} from "@/services/creation-agent";
import {
  saveSerialDrafts,
  initialSerialState,
} from "@/services/creation-serial";

vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({ model: "test-model" })),
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));
afterAll(() => prisma.$disconnect());

it("20集分批保存，失败从缺集重试，按全剧引文修一集再审，保留旧稿和人工操作", async () => {
  const owner = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const model = { userId: owner.id, configId: "config", modelId: "test-model" };
  const operation = randomUUID();
  const original = randomUUID();
  const oldRun = randomUUID();
  const brief = {
    title: "她的门",
    requirements: "退休教师拒绝出售自己的房子。",
    episodeCount: 20,
    seconds: 75,
    style: "都市",
    audience: "家庭",
    aspectRatio: "9:16" as const,
  };
  let blocked = true;
  let reviews = 0;
  const scoredGroups: string[] = [];
  let reviewBlocked = true;
  const writes: number[][] = [];
  vi.mocked(chatCompletion).mockImplementation(async (messages) => {
    const data = JSON.parse(String(messages[1].content));
    if (data.source)
      return Array.from(
        { length: 20 },
        (_, i) => "第" + (i + 1) + "集 拿回钥匙"
      ).join("\n");
    if (data.rules) {
      scoredGroups.push(Object.keys(data.rules)[0]);
      if (reviewBlocked && data.rules.rhythm) throw Error("模拟单组中断");
      return JSON.stringify({
        ratings: Object.keys(data.rules).map((key) => ({
          key,
          score: 9,
          episode: 4,
          related: { episode: 1, line: 2 },
          line: 2,
          reason: "人物敲门带动争执",
          improve: "",
        })),
      });
    }
    if (data.drafts) {
      reviews++;
      return JSON.stringify({
        items: data.drafts.map((d: { episode: number }) => ({
          episode: d.episode,
          line: 3,
          verdict: "开门争执得到兑现",
          fix: reviews === 1 && d.episode === 4 ? "加上敲门" : "",
        })),
      });
    }
    const ns = data.numbers as number[];
    if (ns[0] === 4 && blocked) throw Error("timeout");
    writes.push(ns);
    if (data.feedback)
      return JSON.stringify({
        edits: [{ episode: 4, line: 2, text: "△ 她敲门进屋，取出第4张照片。" }],
      });
    return ns
      .map(
        (n) =>
          `第${n}集《她的门》\n内景 家中 日\n△ 她${data.feedback ? "敲门" : "推门"}进屋，取出第${n}张照片。\n母亲：这房子留给我自己住。`
      )
      .join("\n");
  });
  await expect(
    createCreationRun(owner.id, brief, "config", "test-model", operation)
  ).rejects.toThrow();
  const start = () =>
    createCreationRun(
      owner.id,
      brief,
      "config",
      "test-model",
      operation,
      undefined,
      "screenplay",
      "原稿",
      original
    );
  const run = await start();
  const read = () => readCreationRun(owner.id, run.id);
  await expect
    .poll(async () => (await read())?.status, { timeout: 8000 })
    .toBe("failed");
  const failed = await read();
  expect(failed?.completedEpisodes).toBe(3);
  expect((await start()).id).toBe(run.id);
  blocked = false;
  await retryCreationRun(owner.id, run.id, failed!.retry!.token);
  await expect
    .poll(async () => (await read())?.status, { timeout: 15000 })
    .toBe("failed");
  const interrupted = await read();
  expect(interrupted?.error).toContain("已保留同一稿");
  expect(interrupted?.completedEpisodes).toBe(20);
  expect(interrupted?.serialReview).toBeUndefined();
  expect(scoredGroups).toHaveLength(4);
  reviewBlocked = false;
  await retryCreationRun(owner.id, run.id, interrupted!.retry!.token);
  await expect
    .poll(async () => (await read())?.status, { timeout: 15000 })
    .toBe("ready");
  const done = await read();
  expect(scoredGroups).toHaveLength(5);
  expect(scoredGroups.slice(-2)).toEqual(["completeness", "completeness"]);
  expect(done).toMatchObject({
    completedEpisodes: 20,
    workflow: "screenplay",
    result: { episodes: [] },
  });
  expect(done?.serialReview?.total).toBe(90);
  expect(done?.serialReview?.ratings).toHaveLength(10);
  expect(done?.serialReview?.items).toHaveLength(20);
  expect(reviews).toBe(2);
  expect(writes.flat()).toEqual([
    ...Array.from({ length: 20 }, (_, i) => i + 1),
    4,
  ]);
  const workspace = await prisma.writingWorkspace.findUniqueOrThrow({
    where: { id: done!.writingWorkspaceId },
    include: {
      artifacts: {
        where: { kind: "script" },
        include: { currentRevision: true, revisions: true },
      },
    },
  });
  expect(workspace.artifacts).toHaveLength(20);
  await prisma.writingWorkspace.create({
    data: {
      id: original,
      userId: owner.id,
      operationId: "creation:" + oldRun,
      settings: {},
      title: "首集拍摄版",
    },
  });
  await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      id: oldRun,
      status: "COMPLETED",
      input: { kind: "creation_agent", userId: owner.id },
      output: {
        writingWorkspaceId: original,
        status: "ready",
        brief: { ...brief, episodeCount: 1 },
        result: {
          screenplayId: original,
          storyboardId: "screenplay:" + original,
          episodes: [{ projectId: randomUUID() }],
        },
      },
    },
  });
  const oldChat = () => readCreationConversation(owner.id, oldRun);
  const chat = await oldChat();
  expect(chat.nodes.filter((n) => n.type === "script")).toMatchObject([
    {
      title: "完整剧本",
      detail: "20 集正文",
      href: "/screenplays/" + workspace.id + "?stage=script",
    },
    { title: "首集拍摄版", href: "/screenplays/" + original + "?stage=script" },
  ]);
  expect(chat.run?.id).toBe(oldRun);
  expect(
    (await readCreationConversation(owner.id, run.id)).nodes.filter(
      (n) => n.type === "script"
    )
  ).toHaveLength(1);
  expect((await readCreationConversation(randomUUID(), oldRun)).nodes).toEqual(
    []
  );
  const script = workspace.artifacts.find((a) => a.unitKey === "episode-4")!;
  expect(script.revisions).toHaveLength(2);
  expect(script.currentRevision!.text).toContain("敲门");
  expect(script.confirmed).toBe(false);
  expect(await readCreationRun(randomUUID(), run.id)).toBeNull();
  await prisma.writingWorkspace.update({
    where: { id: workspace.id },
    data: { version: { increment: 1 } },
  });
  const stale = await read();
  expect(stale?.serialReview).toBeUndefined();
  expect(stale?.serialProgress).toContain("版本已变化");
  const prior = {
    ...initialSerialState(),
    workspaceVersion: workspace.version - 1,
  };
  await expect(
    prisma.$transaction((tx) =>
      saveSerialDrafts(tx, model, run.id, brief, prior, prior, workspace.id)
    )
  ).rejects.toThrow("已另行修改");
  await prisma.writingArtifact.update({
    where: { id: script.id },
    data: { currentRevisionId: null },
  });
  expect(
    (await oldChat()).nodes.some((n) => n.href?.includes(workspace.id))
  ).toBe(false);
});
