import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  writingRequestMessages,
  type AgentWritingRequest,
} from "@/lib/creation-conversation";
import { createCreationRun } from "@/services/creation-agent";
import { persistCanvasDraft } from "@/services/creation-canvas";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import {
  readWritingWorkspace,
  updateWritingWorkspace,
} from "@/services/screenplay/store";
import {
  claimWritingJob,
  commitWritingResult,
} from "@/services/screenplay/worker";

const classify = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "test" }),
}));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: classify,
}));
beforeAll(() => vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true"));
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});

const original =
  "场1-1 日内·钟表店\n△姐姐看了看墙上的钟。\n姐姐：原来你一直在等我。\n△妹妹把门推开。";
const brief = {
  title: "旧表",
  requirements: "妹妹关掉钟表店时，姐姐推开门请她修好旧表。",
  aspectRatio: "9:16" as const,
  style: "写实",
  audience: "家庭剧观众",
  seconds: 90,
  episodeCount: 1,
};
async function setup(canvas = false, episodeCount = 1) {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const thread = "new-" + randomUUID();
  const task = canvas
    ? await prisma.$transaction((tx) =>
        persistCanvasDraft(
          tx,
          { userId, thread, requestId: randomUUID() },
          { brief, text: original, assets: [] },
          randomUUID(),
          "test",
          "test"
        )
      )
    : await createCreationRun(
        userId,
        { ...brief, episodeCount },
        "test",
        "test",
        randomUUID(),
        thread,
        "screenplay"
      );
  const read = () => readCreationConversation(userId, task.id);
  const view = await read();
  const id = view.run!.writingWorkspaceId!;
  const state = () => readWritingWorkspace(userId, id);
  const send = async (
    input: { message: string; writingRequest?: AgentWritingRequest },
    status = "ready"
  ) => {
    const data = { ...input, thread: task.id, requestId: randomUUID() };
    await submitCreationTurn(userId, data);
    await expect
      .poll(
        async () =>
          (await read()).turns.find((t) => t.id === data.requestId)?.status
      )
      .toBe(status);
    return data;
  };
  return { userId, id, read, state, send };
}

it.each([false, true])(
  "确认同版需求后从原工作区推进到终审，不重复提交、改写作者原文（带正文 %s）",
  async (canvas) => {
    const { userId, id, read, state, send } = await setup(canvas);
    classify.mockResolvedValueOnce(
      JSON.stringify({
        intent: canvas ? "continue_screenplay" : "write_screenplay",
        confidence: 0.99,
      })
    );
    await send({
      message: canvas
        ? "把这份初稿接着弄到能交的程度"
        : "动笔吧，把这一集写全。",
    });
    const before = await read();
    expect(before.writingNotice?.request).toMatchObject({
      action: "confirm_brief",
      workspaceId: id,
      version: (await state()).version,
    });
    expect(before.turns.at(-1)?.receipt?.text).toContain("旧表");
    expect((await state()).activeJob).toBeNull();
    const button = before.writingNotice!.request!;
    const confirmation = await send({
      message: writingRequestMessages[button.action],
      writingRequest: button,
    });
    await submitCreationTurn(userId, confirmation);
    expect((await state()).activeJob).toMatchObject({
      action: "review",
      artifactKind: "idea",
      confirmRequirements: true,
    });
    expect((await read()).writingNotice?.running).toBe(true);
    const steps: string[] = [];
    for (let i = 0; i < 20; i++) {
      const draft = await state();
      if (!draft.activeJob) break;
      const job = (await claimWritingJob(userId))!;
      expect(job.id).toBe(draft.activeJob.id);
      steps.push(job.action + ":" + job.artifactKind);
      const item = draft.artifacts.find((a) => a.kind === job.artifactKind);
      const reviewing =
        job.action === "review" || job.action === "final_review";
      const units = [
        {
          unitType: "episode" as const,
          key: "episode-1",
          title: "旧表",
          order: 1,
          parentKey: null,
          summary: "姐妹和好",
        },
      ];
      await commitWritingResult(job.id, job.leaseToken!, job.fence, {
        text: "场1-1 日内·钟表店\n△姐姐拿起旧表。\n姐姐：我还记得。\n△妹妹转动发条。",
        content: job.action === "plan" ? { units } : { title: "旧表" },
        ...(job.action === "plan" && { units }),
        ...(reviewing && {
          review: {
            status: "pass" as const,
            summary: "人物动机充分",
            dimensions: [],
            issues: [],
            contentHash: item!.contentHash,
            dependenciesHash: job.dependenciesHash,
            readManifest: draft.artifacts
              .filter((a) =>
                job.action === "final_review"
                  ? a.kind === "script"
                  : a.kind === job.artifactKind
              )
              .map((a) => ({
                id: a.revisionId,
                hash: a.contentHash,
                scope: "full" as const,
              })),
            model: "local-test",
            createdAt: new Date().toISOString(),
          },
        }),
      });
    }
    expect(steps).toEqual([
      "review:idea",
      "skeleton:skeleton",
      "review:skeleton",
      "plan:plan",
      "review:plan",
      "outline:outline",
      "review:outline",
      "beats:beats",
      "review:beats",
      ...(canvas ? [] : ["script:script"]),
      "review:script",
      "final_review:plan",
    ]);
    const final = await state();
    expect(final.status).toBe("completed");
    expect(final.requirementsBaseline?.revisionId).toBe(button.revisionId);
    if (canvas)
      expect(final.artifacts.find((a) => a.kind === "script")?.text).toBe(
        original
      );
    expect((await read()).writingNotice?.title).toContain("终审");
    expect(await prisma.writingWorkspace.count({ where: { userId } })).toBe(1);
  }
);
it("讨论稿已有正文时先原样导入正式工作区，再开始续写", async () => {
  const userId = (
    await prisma.user.create({
      data: { email: randomUUID() + "@example.test" },
    })
  ).id;
  const provider = await prisma.aIProvider.create({
    data: {
      name: "director-import",
      slug: randomUUID(),
      category: "LLM",
      models: [],
    },
  });
  await prisma.userAIConfig.create({
    data: {
      userId,
      providerId: provider.id,
      apiKey: "mock",
      apiKeyIv: "mock",
      isEnabled: true,
      testStatus: "SUCCESS",
      selectedModel: "test",
    },
  });
  const thread = "new-" + randomUUID();
  const sourceTurnId = randomUUID();
  await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_conversation_turn",
        userId,
        thread,
        requestId: sourceTurnId,
        sessionId: "session-1",
        message: "先讨论稿件",
      },
      output: {
        screenplayIntent: "discussion",
        receipt: {
          text: [
            "这是讨论稿。",
            "# 《旧表》",
            "| 剧集数量 | 单集完结 |",
            "| 预计时长 | 90秒 |",
            "# 一、完整单集剧本",
            original,
            "---",
            "# 二、人物资产档案",
            "## R01｜姐姐",
            "旧表店老板",
            "# 三、场景资产档案",
            "## S01｜钟表店",
            "墙上挂满旧钟",
            "# 四、道具资产档案",
            "## P01｜旧表",
            "表面有划痕",
            "# 五、资产汇总",
            "| 合计 | 3项 |",
          ].join("\n"),
        },
      },
    },
  });
  classify.mockResolvedValueOnce(
    JSON.stringify({ intent: "continue_screenplay", confidence: 0.99 })
  );
  const requestId = randomUUID();
  await submitCreationTurn(userId, {
    thread,
    sessionId: "session-1",
    requestId,
    message: "把这份正文接着写到终审",
  });
  const read = () => readCreationConversation(userId, thread, "session-1");
  await expect
    .poll(async () => read().then((view) => view.turns.at(-1)?.status))
    .toBe("ready");
  const view = await read();
  expect(view.run?.writingWorkspaceId).toBeTruthy();
  expect(view.turns.at(-1)?.receipt?.writingJobId).toBeTruthy();
  const script = await prisma.writingArtifact.findFirstOrThrow({
    where: { workspaceId: view.run!.writingWorkspaceId!, kind: "script" },
    include: { currentRevision: true },
  });
  expect(script.currentRevision?.text).toBe(original);
  expect(await prisma.writingWorkspace.count({ where: { userId } })).toBe(1);
});
it("修改需求后旧确认失效，不给新版静默授权", async () => {
  const { userId, id, read, state, send } = await setup();
  const button = (await read()).writingNotice?.request;
  expect(button?.action).toBe("confirm_brief");
  const draft = await state();
  await updateWritingWorkspace(userId, id, {
    expectedVersion: draft.version,
    title: draft.title,
    settings: {
      ...draft.settings,
      requirements: "姐姐没有进店，她把旧表扔进了河里。",
    },
  });
  await send(
    { message: writingRequestMessages[button!.action], writingRequest: button },
    "failed"
  );
  expect((await state()).activeJob).toBeNull();
  expect((await read()).writingNotice?.request?.revisionId).not.toBe(
    button!.revisionId
  );
});

it("口语明确确认只绑定紧邻同版的决定，叫停之后刷新和重放不再续写", async () => {
  const { userId, read, state, send } = await setup();
  classify.mockResolvedValueOnce(
    JSON.stringify({
      intent: "continue_screenplay",
      confidence: 0.98,
      briefAdvice: "先让姐姐把旧表摘下来，妹妹才有开门的动机。",
    })
  );
  await send({ message: "接上我这个故事，写到能交付。" });
  expect((await read()).turns.at(-1)?.receipt?.text).toContain("动机");
  classify.mockResolvedValueOnce(
    JSON.stringify({
      intent: "continue_screenplay",
      confidence: 0.98,
      confirmBrief: true,
    })
  );
  const original = await send({
    message: "嗯，同意这个版本，一直写到审完吧。",
  });
  expect((await state()).activeJob?.artifactKind).toBe("idea");
  const job = (await claimWritingJob(userId))!;
  classify.mockResolvedValueOnce(
    JSON.stringify({ intent: "stop", focus: "G5", confidence: 0.98 })
  );
  await send({ message: "等会儿，稿子先别往下写了。" });
  expect((await state()).status).toBe("paused");
  await submitCreationTurn(userId, original);
  const draft = await state();
  const idea = draft.artifacts.find((a) => a.kind === "idea")!;
  await commitWritingResult(job.id, job.leaseToken!, job.fence, {
    content: {},
    text: "",
    review: {
      status: "pass",
      summary: "通过",
      dimensions: [],
      issues: [],
      contentHash: idea.contentHash,
      dependenciesHash: job.dependenciesHash,
      readManifest: [],
      model: "fixture",
      createdAt: new Date().toISOString(),
    },
  });
  expect((await state()).requirementsBaseline).toBeFalsy();
  expect(await claimWritingJob(userId)).toBeNull();
  expect(await prisma.writingJob.count({ where: { userId } })).toBe(1);
});

it("需求审核问题只自动准备可定位的修订候选，不擅自换方向或采用", async () => {
  const { userId, read, state, send } = await setup();
  const button = (await read()).writingNotice!.request!;
  await send({
    message: writingRequestMessages[button.action],
    writingRequest: button,
  });
  const job = (await claimWritingJob(userId))!;
  const idea = (await state()).artifacts.find((a) => a.kind === "idea")!;
  const revision = await commitWritingResult(
    job.id,
    job.leaseToken!,
    job.fence,
    {
      text: "",
      content: {},
      review: {
        status: "needs_review",
        summary: "缺少时间依据",
        dimensions: [],
        issues: [
          {
            severity: "warning",
            location: "开场",
            evidence: "妹妹关掉钟表店",
            message: "缺少时间依据",
            proposedChange: "补充关店时间",
            status: "FIX_REQUIRED",
            repair: "automatic",
          },
        ],
        contentHash: idea.contentHash,
        dependenciesHash: job.dependenciesHash,
        readManifest: [],
        model: "fixture",
        createdAt: new Date().toISOString(),
      },
    }
  );
  expect(revision?.activeJob).toMatchObject({
    action: "revise",
    artifactKind: "idea",
  });
  const revise = (await claimWritingJob(userId))!;
  await commitWritingResult(revise.id, revise.leaseToken!, revise.fence, {
    text: "妹妹傍晚关掉钟表店。",
    content: { description: "傍晚关门" },
  });
  expect((await state()).requirementsBaseline).toBeFalsy();
  expect((await state()).artifacts.find((a) => a.kind === "idea")?.text).toBe(
    idea.text
  );
  expect((await read()).writingNotice?.text).toContain("候选");
  expect(await claimWritingJob(userId)).toBeNull();
});

it("多集选题草稿继续原工作区，不另开重组稿", async () => {
  const { userId, read, state, send } = await setup(false, 3);
  classify.mockResolvedValueOnce(
    JSON.stringify({
      intent: "write_screenplay",
      confidence: 0.95,
      episodeCount: 3,
    })
  );
  await send({ message: "就按这三个章节写齐吧。" });
  const view = await read();
  expect(view.writingNotice?.text).toContain("3 集");
  const button = view.writingNotice!.request!;
  await send({
    message: writingRequestMessages[button.action],
    writingRequest: button,
  });
  expect((await state()).activeJob).toMatchObject({
    action: "review",
    artifactKind: "idea",
  });
  expect(await prisma.writingWorkspace.count({ where: { userId } })).toBe(1);
});
