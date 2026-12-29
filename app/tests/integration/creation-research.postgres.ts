vi.mock("@/services/director/turn-goal", async (original) => ({
  ...(await original<typeof import("@/services/director/turn-goal")>()),
  judgeTurnGoal: async () => ({
    mode: "execute",
    scope: "other",
    doneWhen: "回答作者问题",
  }),
}));
import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import { formatChoiceReply } from "@/lib/creation-choices";
import { topicActionLabel, type TopicAction } from "@/lib/creation-research";
import { readWritingWorkspace } from "@/services/screenplay/store";
const m = vi.hoisted(() => ({
  chat: vi.fn(),
  web: vi.fn(),
  news: vi.fn(),
  config: vi.fn(),
}));
vi.mock("@/lib/ai-config", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: m.config,
}));
vi.mock("@/services/ai", async (orig) => ({
  ...(await orig<typeof import("@/services/ai")>()),
  chatCompletion: m.chat,
}));
vi.mock("@/services/assistant-web-search", () => ({
  searchAssistantWeb: m.web,
}));
vi.mock("@/services/drama-market-research/news", () => ({
  searchDramaNews: m.news,
}));
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});
const requirements =
  "我想做一个微信视频号的短剧 大概3分钟左右吧，针对的是中老年人群，下沉剧，女频的家庭伦理的，开头要有吸引力，还有要剧情，还要完播率。林兰 13812345678";
const directions = [
  {
    title: "换班",
    premise: "母亲住院",
    opening: "谁来照护母亲",
    progression: "女儿赶来换班",
    rationale: "当面兑现",
    sourceIds: ["wechat_channels-1", "fake"],
  },
];
const question = [{ question: "你想选哪条主线？", options: ["卖房", "搬家"] }];
const classify = (search?: string) =>
  JSON.stringify({
    intent: "discussion",
    confidence: 0.98,
    search,
    requestOnly: search ? true : undefined,
  });
it("同一会话自填委托恢复选题范围，证据断点、采用和正式草稿均可回读", async () => {
  vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
  const userId = randomUUID(),
    thread = "new-" + randomUUID();
  await prisma.user.create({
    data: { id: userId, email: userId + "@example.test" },
  });
  const provider = await prisma.aIProvider.create({
    data: { name: "test", slug: randomUUID(), category: "LLM", models: [] },
  });
  const config = await prisma.userAIConfig.create({
    data: {
      userId,
      providerId: provider.id,
      apiKey: "mock",
      apiKeyIv: "mock",
      selectedModel: "main",
      testStatus: "SUCCESS",
    },
  });
  m.config.mockResolvedValue({ model: "main", configId: config.id });
  const read = () => readCreationConversation(userId, thread);
  const last = async () => (await read()).turns.at(-1)!;
  const submit = async (
    msg: Omit<Parameters<typeof submitCreationTurn>[1], "thread" | "requestId">
  ) => {
    const req = { ...msg, thread, requestId: randomUUID() };
    const submitted = await submitCreationTurn(userId, req);
    expect(await submitCreationTurn(userId, req)).toEqual(submitted);
    await expect
      .poll(
        async () => {
          const row = await last();
          return row?.id === req.requestId && row.receipt?.text;
        },
        { timeout: 7000 }
      )
      .toBeTruthy();
    return last();
  };
  m.chat
    .mockResolvedValueOnce(classify())
    .mockResolvedValueOnce(
      "先定方向。\n<questions>" + JSON.stringify(question) + "</questions>"
    );
  const first = await submit({ message: requirements });
  expect(first.receipt?.acceptsRequest).toBe(true);
  expect(first.receipt?.topic).toMatchObject({
    platforms: ["wechat_channels"],
    seconds: 180,
  });
  const answers = ["你可以自己先搜索，咱们剧本创作不是有搜素的能力"];
  const reply = {
    choiceReply: { turnId: first.id, answers, asMessage: true as const },
    message: formatChoiceReply(question, answers)!,
  };
  await expect(
    submitCreationTurn(userId, {
      ...reply,
      thread,
      requestId: randomUUID(),
      sessionId: randomUUID(),
    })
  ).rejects.toThrow();
  m.chat
    .mockResolvedValueOnce(classify("screenplay"))
    .mockRejectedValueOnce(new Error("no recommendations"));
  m.web.mockResolvedValue({
    results: [
      {
        title: "平台作品",
        url: "https://channels.weixin.qq.com/video/abc",
        snippet: "家庭剧",
      },
    ],
  });
  m.news.mockRejectedValue(new Error("unavailable"));
  const partial = await submit(reply);
  expect(partial.receipt?.text).toContain("已保留检索资料");
  expect(partial.receipt?.topic?.evidence?.platforms[0].newsSearch).toBe(
    "failed"
  );
  expect(m.web).toHaveBeenCalledTimes(1);
  expect(m.web.mock.calls[0][0]).toMatch(
    /channels.weixin.qq.com.*中老年.*家庭伦理/
  );
  expect(JSON.stringify(m.web.mock.calls)).not.toMatch(/13812345678|林兰|卖房/);
  expect(partial.director?.plan.toolCalls).toContain("screenplay_research");
  expect((await read()).run).toBeNull();
  const action = (
    row: typeof first,
    action: TopicAction["action"],
    index?: number
  ) => ({
    topicAction: { turnId: row.id, action, index },
    message: topicActionLabel(row.receipt!.topic!, action, index),
  });
  await expect(
    submitCreationTurn(userId, {
      ...action(partial, "recommend"),
      thread,
      requestId: randomUUID(),
      control: "production",
    })
  ).rejects.toThrow();
  m.chat.mockResolvedValueOnce(JSON.stringify({ directions }));
  const done = await submit(action(partial, "recommend"));
  expect(done.receipt?.topic?.report?.directions[0].sourceIds).toEqual([
    "wechat_channels-1",
  ]);
  expect(m.web).toHaveBeenCalledTimes(1);
  expect(m.news).toHaveBeenCalledTimes(3);
  expect(
    m.web.mock.calls.length + m.news.mock.calls.length
  ).toBeLessThanOrEqual(6);
  const adopt = action(done, "adopt", 0);
  await expect(
    submitCreationTurn(randomUUID(), {
      ...adopt,
      thread,
      requestId: randomUUID(),
    })
  ).rejects.toThrow();
  await expect(
    submitCreationTurn(userId, {
      ...action(done, "create"),
      thread,
      requestId: randomUUID(),
    })
  ).rejects.toThrow();
  const chosen = await submit(adopt);
  expect(chosen.receipt?.topic?.selected).toBe(0);
  expect((await read()).run).toBeNull();
  await expect(
    submitCreationTurn(userId, { ...adopt, thread, requestId: randomUUID() })
  ).rejects.toThrow();
  const created = await submit(action(chosen, "create"));
  expect(created.receipt?.href).toMatch(/screenplays/);
  const view = await read();
  expect(view.run?.workflow).toBe("screenplay");
  const draft = await readWritingWorkspace(
    userId,
    view.run!.writingWorkspaceId!
  );
  expect(draft.settings).toMatchObject({
    specification: { episodeCount: 1, targetEpisodeSeconds: 180 },
    writingAgentId: "wechat-older-women-family",
  });
  expect(draft.settings.requirements).toContain("女儿赶来换班");
  expect(draft.settings.requirements).not.toMatch(/卖房|自己先搜索/);
  expect(m.chat).toHaveBeenCalledTimes(5);
  expect(await prisma.writingWorkspace.count({ where: { userId } })).toBe(1);
});

it("旧会话只恢复搜索入口，点击才查询，保留原选择内容且不触发额外写入", async () => {
  const userId = randomUUID(),
    thread = "new-" + randomUUID(),
    turnId = randomUUID();
  const base = { kind: "creation_conversation_turn", thread, userId };
  await prisma.generationTask.createMany({
    data: [
      {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        createdAt: new Date(Date.now() - 5000),
        input: { ...base, message: requirements, requestId: randomUUID() },
        output: {
          screenplayIntent: "discussion",
          receipt: { text: "先讨论", questions: question },
        },
      },
      {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: {
          ...base,
          requestId: turnId,
          message: "我的创作选择\n核心矛盾？ 先调研",
          choiceReply: { turnId: randomUUID(), answers: ["先调研"] },
        },
        output: { screenplayIntent: "discussion", receipt: { text: "旧回复" } },
      },
    ],
  });
  m.config.mockResolvedValue({ model: "main", configId: "test" });
  m.chat.mockClear();
  m.web.mockClear();
  m.news.mockClear();
  const read = async () =>
    (await readCreationConversation(userId, thread)).turns.at(-1)!;
  const old = await read();
  expect(old.receipt?.topic).toMatchObject({
    seconds: 180,
    platforms: ["wechat_channels"],
  });
  expect(m.chat).not.toHaveBeenCalled();
  expect(m.web).not.toHaveBeenCalled();
  m.chat.mockResolvedValueOnce(JSON.stringify({ directions }));
  m.web.mockResolvedValue({ results: [] });
  m.news.mockResolvedValue({ results: [] });
  const request = {
    thread,
    requestId: randomUUID(),
    message: topicActionLabel(old.receipt!.topic!, "search"),
    topicAction: { turnId, action: "search" as const },
  };
  await submitCreationTurn(userId, request);
  await expect
    .poll(
      async () => (await read()).receipt?.topic?.report?.platforms[0].status
    )
    .toBe("empty");
  expect(m.web).toHaveBeenCalledTimes(3);
  expect(
    m.web.mock.calls.length + m.news.mock.calls.length
  ).toBeLessThanOrEqual(6);
  expect((await read()).receipt?.text).toContain("独立构思");
  expect(
    (await read()).receipt?.topic?.report?.directions[0].sourceIds
  ).toEqual([]);
  expect(await prisma.writingWorkspace.count({ where: { userId } })).toBe(0);
});
