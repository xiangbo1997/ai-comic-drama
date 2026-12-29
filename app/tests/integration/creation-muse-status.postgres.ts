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
import { compileMusePerformance } from "@/lib/muse-performance";
import { pilot } from "../fixtures/muse-performance";
import { formatChoiceReply } from "@/lib/creation-choices";
import { confirmMusePropsMessage } from "@/lib/creation-conversation";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";

const model = vi.hoisted(() => vi.fn());
const preview = vi.hoisted(() => vi.fn());
vi.mock("@/services/creation-episode-video", () => ({
  directEpisodeVideo: preview,
}));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "mock" }),
}));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: model,
}));
// 模拟旧版导演调度摘要缺少 truncated。业务完成后依然要结束等待且不重复执行。
vi.mock("@/services/director-context", () => ({
  directorContext: async () => ({
    report: {
      stages: [],
      focus: "G11",
      agents: [],
      affected: [],
      evidence: [],
      conflicts: [],
      reason: "复核素材",
      next: "G11",
    },
  }),
}));
afterAll(() => prisma.$disconnect());

it("旧查询恢复五段，选项只读，自由追问使用预览上下文，换会话与过期版本不沿用确认", async () => {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@preview.test" },
  });
  const { id: thread } = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_agent",
        userId,
        brief: {
          title: "病房",
          style: "写实",
          episodeCount: 1,
          requirements: "病房的对话",
          audience: "大众",
          aspectRatio: "9:16",
          seconds: 60,
        },
      },
      output: {
        workflow: "screenplay",
        status: "ready",
        result: {
          episodes: [],
          screenplayId: randomUUID(),
          assetIds: [],
          storyboardId: "screenplay:" + randomUUID(),
        },
      },
    },
  });
  const { cards, lines, sheet } = pilot();
  const plan = compileMusePerformance(cards, lines, sheet);
  const board = {
    episode: 1,
    projectId: "board",
    revisionId: "rev",
    sceneIds: ["1-1"],
  };
  const receipt = {
    text: "已完成九镜五段预览",
    episodeBoard: board,
    musePerformance: plan,
  };
  const current = {
    ...receipt,
    musePropKey: "a".repeat(64),
    offerMusePerformance: true,
  };
  preview.mockResolvedValue(current);
  const store = async (
    screenplayIntent: string,
    body: object,
    sessionId?: string
  ) => {
    const requestId = randomUUID();
    await prisma.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: {
          kind: "creation_conversation_turn",
          thread,
          userId,
          requestId,
          message: "制作情况",
          ...(sessionId && { sessionId }),
        },
        output: JSON.parse(
          JSON.stringify({ runId: thread, screenplayIntent, receipt: body })
        ),
      },
    });
    return requestId;
  };
  const read = async (sessionId?: string) =>
    (await readCreationConversation(userId, thread, sessionId)).turns.at(-1);
  const query = { text: "第 1 集分镜 · 5 场 · 77 镜", nodeId: "storyboard:1" };
  await store("preview_muse_performance", receipt);
  await store("storyboard_status", query);
  const restored = await read();
  expect(restored?.receipt?.musePerformance?.segments).toHaveLength(5);
  expect(restored?.receipt?.text).toContain("77 镜");
  expect(restored?.receipt?.musePropKey).toBe(current.musePropKey);
  expect(restored?.receipt?.pending).toBeUndefined();
  const second = randomUUID();
  await store("storyboard_status", query, second);
  expect((await read(second))?.receipt?.musePerformance).toBeUndefined();
  await expect(
    submitCreationTurn(userId, {
      thread,
      message: confirmMusePropsMessage,
      requestId: randomUUID(),
      control: "confirm_muse_props",
      quoteTurnId: restored!.id,
      musePropKey: current.musePropKey,
    })
  ).rejects.toThrow("会话已更新");
  const questions = [
    {
      question: "要看哪一项？",
      options: [
        { label: "预览与素材", query: "muse_performance_status" as const },
        "看正文",
      ],
    },
  ];
  const turnId = await store("clarify", { text: "请选择", questions });
  const choiceReply = { turnId, answers: [0] };
  const send = async (message: string, choice?: typeof choiceReply) => {
    const requestId = randomUUID();
    await submitCreationTurn(userId, {
      thread,
      message,
      requestId,
      choiceReply: choice,
    });
    await expect
      .poll(
        async () => {
          const r = await read();
          return r?.id === requestId && r?.status;
        },
        { timeout: 7000 }
      )
      .toBe("ready");
    return (await read())?.receipt;
  };
  const answer = await send(formatChoiceReply(questions, [0])!, choiceReply);
  expect(answer?.musePerformance?.segments).toHaveLength(5);
  expect(model).not.toHaveBeenCalled();
  model.mockResolvedValueOnce(
    JSON.stringify({
      intent: "muse_performance_status",
      confidence: 0.98,
      episode: 1,
    })
  );
  expect(
    (await send("我没让你重排，先说一下图挂好没"))?.musePerformance?.segments
  ).toHaveLength(5);
  expect(
    JSON.parse(model.mock.calls[0][0][1].content).currentProject.musePerformance
  ).toMatchObject({ savedPreview: true, isVideo: false });
  const legacy = [
    {
      question: "选择范围",
      options: ["1-1 九镜的 Muse 分段预览是否完成", "看正文"],
    },
  ];
  const legacyId = await store("clarify", {
    text: "请选择",
    questions: legacy,
  });
  model.mockResolvedValueOnce(
    JSON.stringify({
      intent: "preview_muse_performance",
      confidence: 0.98,
      episode: 1,
    })
  );
  const reply = await send(formatChoiceReply(legacy, [0])!, {
    turnId: legacyId,
    answers: [0],
  });
  expect(reply?.museStatus).toBe(true);
  expect(reply?.musePerformance?.segments).toHaveLength(5);
  expect(
    await prisma.generationTask.count({
      where: {
        output: {
          path: ["screenplayIntent"],
          equals: "preview_muse_performance",
        },
        input: { path: ["thread"], equals: thread },
      },
    })
  ).toBe(1);
  preview.mockResolvedValue({
    ...current,
    episodeBoard: { ...board, revisionId: "new" },
  });
  const stale = (await read())?.receipt;
  expect(stale?.musePropKey).toBeUndefined();
  expect(stale?.musePerformance).toBeUndefined();
  expect(stale?.text).toContain("已变化");
  for (const args of preview.mock.calls) {
    expect(args[0]).toBe(userId);
    expect(args[2]).toEqual({
      command: "video",
      episode: 1,
      performancePreview: true,
      previewOnly: true,
    });
    expect(args[4]).toBeUndefined();
  }

  preview.mockReset();
  let accepted = false;
  preview.mockImplementation(async (_user, _run, _intent, _request, key) => {
    if (key) {
      expect(key).toBe(current.musePropKey);
      accepted = true;
    }
    return accepted ? receipt : current;
  });
  const authorize = async (key: string) => {
    const prior = await read();
    const args = {
      thread,
      quoteTurnId: prior!.id,
      control: "confirm_muse_props" as const,
      message: confirmMusePropsMessage,
      musePropKey: key,
      requestId: randomUUID(),
    };
    const submitted = await submitCreationTurn(userId, args);
    expect(await submitCreationTurn(userId, args)).toEqual(submitted);
    await expect
      .poll(
        async () => {
          const r = await read();
          return r?.id === args.requestId && r.status;
        },
        { timeout: 7000 }
      )
      .toBe("ready");
    return (await read())?.receipt;
  };
  const rejected = await authorize("b".repeat(64));
  expect(accepted).toBe(false);
  expect(rejected?.text).toContain("已变化");
  expect(rejected?.musePropKey).toBe(current.musePropKey);
  const confirmed = await authorize(current.musePropKey);
  expect(confirmed?.text).toContain("已确认道具主图");
  expect(confirmed?.pending).toBeUndefined();
  expect(confirmed?.musePropKey).toBeUndefined();
  expect(preview.mock.calls.filter((args) => args[4])).toHaveLength(1);
  expect(
    preview.mock.calls.every(
      (args) =>
        args[2].previewOnly && args[2].performancePreview && !args[2].budget
    )
  ).toBe(true);
});
