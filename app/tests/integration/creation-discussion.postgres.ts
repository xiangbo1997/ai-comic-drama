vi.mock("@/services/director/turn-goal", async (original) => ({
  ...(await original<typeof import("@/services/director/turn-goal")>()),
  judgeTurnGoal: async () => ({
    mode: "discuss",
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

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/url-guard", () => ({ safeFetch: mocks.fetch }));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({
    model: "main",
    protocol: "openai",
    baseUrl: "https://provider.example/v1",
    apiKey: "test-only",
  }),
}));
afterAll(() => prisma.$disconnect());

function discussionIntent(focus?: string[]) {
  return Response.json({
    choices: [
      {
        message: {
          role: "assistant",
          content: JSON.stringify({
            intent: "discussion",
            confidence: 0.99,
            focus,
          }),
        },
        finish_reason: "stop",
      },
    ],
  });
}
function streamed(content: string, finish_reason: "length" | "stop") {
  const frame = JSON.stringify({
    choices: [{ delta: { content }, finish_reason }],
  });
  return new Response(`data: ${frame}\n\ndata: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

it("主 Agent 流式回答截断后仅保存完整答复，重复提交不增加调用", async () => {
  const userId = randomUUID();
  const input = {
    requestId: randomUUID(),
    thread: "new-" + randomUUID(),
    message:
      "讨论一下中老年家庭短剧的开场。\n" + "△ 母亲提着箱子。".repeat(160),
  };
  mocks.fetch
    .mockResolvedValueOnce(discussionIntent())
    .mockResolvedValueOnce(streamed("未完成的建议", "length"))
    .mockResolvedValueOnce(streamed("完整的建议", "stop"));
  const sent = await submitCreationTurn(userId, input);
  expect(await submitCreationTurn(userId, input)).toEqual(sent);
  const read = () => readCreationConversation(userId, input.thread);
  await expect.poll(async () => (await read()).turns[0]?.status).toBe("ready");
  const view = await read();
  expect(view.run).toBeNull();
  expect(view.turns).toHaveLength(1);
  expect(view.turns[0].message).toBe(input.message);
  expect(view.turns[0].receipt?.text).toContain("完整的建议");
  const task = await prisma.generationTask.findUniqueOrThrow({ where: sent });
  expect(JSON.stringify(task.output)).not.toContain("未完成的建议");
  expect(
    mocks.fetch.mock.calls.map(([, init]) => JSON.parse(init.body).max_tokens)
  ).toEqual([3072, 16384, 32768]);
});

it("旧版专业方向报错可原话重试，刷新保留创意方案且不创建写作任务", async () => {
  const userId = randomUUID();
  const thread = "new-" + randomUUID();
  const message =
    "视频号上拍个三分钟家庭剧，给妈妈辈看，开头得抓人，最后还要有个反转。";
  const read = () => readCreationConversation(userId, thread);
  await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_conversation_turn",
        userId,
        thread,
        requestId: randomUUID(),
        message,
      },
      output: {
        screenplayIntent: "unavailable",
        decisionFailure: {
          intent: "unavailable",
          reason: "invalid_schema",
          fields: ["focus"],
        },
        receipt: { retryDecision: true, text: "暂时无法判断" },
      },
    },
  });
  expect((await read()).turns[0].receipt?.text).toContain("无需改写");
  const answer = "开场就让母亲把房本推回去。";
  mocks.fetch
    .mockResolvedValueOnce(discussionIntent(["G0", "G3"]))
    .mockResolvedValueOnce(streamed(answer, "stop"));
  const input = { thread, message, requestId: randomUUID() };
  const sent = await submitCreationTurn(userId, input);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.text)
    .toContain(answer);
  expect(await submitCreationTurn(userId, input)).toEqual(sent);
  const view = await read();
  expect(view.run).toBeNull();
  expect(view.turns).toHaveLength(2);
  expect(view.turns[1].message).toBe(message);
  expect(view.turns[1].receipt?.text).toContain(answer);
  expect(view.turns[1].receipt?.retryDecision).toBeUndefined();
});

it("选择随原问题持久化，拒绝跨会话、伪造、过期和重复选择，不误触发制作", async () => {
  const userId = randomUUID();
  const thread = "new-" + randomUUID();
  const sessionId = randomUUID();
  const ask = {
    thread,
    sessionId,
    requestId: randomUUID(),
    message: "讨论一下主线，不确定的让我选择提交",
  };
  const questions = [
    { question: "选择主线？", options: ["先守住房子", "先停退休金"] },
  ];
  mocks.fetch
    .mockResolvedValueOnce(discussionIntent())
    .mockResolvedValueOnce(
      streamed(
        "请确定主线。\n<questions>" +
          JSON.stringify(questions) +
          "</questions>",
        "stop"
      )
    );
  await submitCreationTurn(userId, ask);
  const read = () => readCreationConversation(userId, thread, sessionId);
  await expect.poll(async () => (await read()).turns[0]?.status).toBe("ready");
  expect((await read()).turns[0]?.receipt?.questions).toEqual(questions);
  const selected = {
    thread,
    sessionId,
    requestId: randomUUID(),
    choiceReply: { turnId: ask.requestId, answers: [0] },
    message: "我的创作选择\n选择主线？ 先守住房子",
  };
  for (const other of [
    { sessionId: randomUUID() },
    { thread: "new-other" },
    { message: "确认全剧制作" },
    { choiceReply: { turnId: ask.requestId, answers: [7] } },
    { seriesId: "series" },
  ]) {
    await expect(
      submitCreationTurn(userId, { ...selected, ...other })
    ).rejects.toThrow(/选择|问题/u);
  }
  await expect(submitCreationTurn(randomUUID(), selected)).rejects.toThrow(
    /选择|问题/u
  );
  mocks.fetch.mockResolvedValueOnce(streamed("按你的选择继续讨论。", "stop"));
  const sent = await submitCreationTurn(userId, selected);
  expect(await submitCreationTurn(userId, selected)).toEqual(sent);
  await expect.poll(async () => (await read()).turns[1]?.status).toBe("ready");
  const view = await read();
  expect(view.turns[1]).toMatchObject({
    message: selected.message,
    choiceReply: selected.choiceReply,
  });
  expect(view.run).toBeNull();
  expect(view.turns[1].receipt?.text).toContain("按你的选择继续讨论");
  await expect(
    submitCreationTurn(userId, { ...selected, requestId: randomUUID() })
  ).rejects.toThrow(/选择|问题/u);
  await expect(
    submitCreationTurn(userId, { ...selected, choiceReply: undefined })
  ).rejects.toThrow(/同一请求/);
});

it("创作选择连续处理失败时保留问题及作者的自填，恢复不新建作品", async () => {
  const userId = randomUUID();
  const thread = "new-" + randomUUID();
  const questions = [{ question: "希望保留哪段？", options: [] }];
  mocks.fetch
    .mockResolvedValueOnce(discussionIntent())
    .mockResolvedValueOnce(
      streamed(
        "<questions>" + JSON.stringify(questions) + "</questions>",
        "stop"
      )
    );
  let turnId = randomUUID();
  await submitCreationTurn(userId, {
    thread,
    message: "讨论一下开头",
    requestId: turnId,
  });
  const latest = async () =>
    (await readCreationConversation(userId, thread)).turns.at(-1);
  await expect.poll(async () => (await latest())?.status).toBe("ready");
  for (let i = 0; i < 3; i++) {
    mocks.fetch.mockResolvedValueOnce(
      streamed(i === 2 ? "已收到选择。" : "残文", i === 2 ? "stop" : "length")
    );
    if (i !== 2)
      mocks.fetch.mockResolvedValueOnce(streamed("不完整", "length"));
    const reply = {
      thread,
      requestId: randomUUID(),
      message: "我的创作选择\n希望保留哪段？ 无",
      choiceReply: { turnId, answers: ["无"] },
    };
    await submitCreationTurn(userId, reply);
    await expect
      .poll(async () => (await latest())?.status)
      .toBe(i === 2 ? "ready" : "failed");
    const turn = await latest();
    expect(turn?.choiceReply).toEqual(reply.choiceReply);
    if (i < 2) expect(turn?.receipt?.questions).toEqual(questions);
    else expect(turn?.receipt?.text).toContain("已收到选择");
    turnId = reply.requestId;
  }
  expect((await readCreationConversation(userId, thread)).run).toBeNull();
});
