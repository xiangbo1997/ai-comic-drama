import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  writingRequestMessages,
  type AgentWritingRequest,
} from "@/lib/creation-conversation";
import { wakeDirector, observationVersion } from "@/services/director/runtime";
import { directorId } from "@/services/director/plan";
import {
  callDirectorTool,
  DirectorConflict,
} from "@/services/director/gateway";
import { formatChoiceReply } from "@/lib/creation-choices";
import { readCreationRun, createCreationRun } from "@/services/creation-agent";
import { persistCanvasDraft } from "@/services/creation-canvas";
import {
  readCreationConversation,
  recordBriefDisplay,
  submitCreationTurn,
} from "@/services/creation-conversation";
import {
  readWritingWorkspace,
  updateWritingWorkspace,
} from "@/services/screenplay/store";
import {
  claimWritingJob,
  recoverWritingLeases,
  commitWritingResult,
} from "@/services/screenplay/worker";

const classify = vi.hoisted(() => vi.fn());
const judge = vi.hoisted(() =>
  vi.fn(async () =>
    JSON.stringify({
      mode: "execute",
      scope: "writing",
      doneWhen: "提交本集写作任务或确认当前版本",
    })
  )
);
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "test" }),
}));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: (messages: unknown, options: { maxTokens: number }) =>
    (messages as { content: string }[])[0].content.includes(
      "只登记本条作者消息"
    )
      ? judge()
      : classify(messages, options),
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
  return { userId, id, read, state, send, thread: task.id };
}

async function drain(
  userId: string,
  state: () => ReturnType<typeof readWritingWorkspace>,
  race?: string,
  repair = false,
  stopAtReview = false
) {
  const steps: string[] = [];
  for (let i = 0; i < 20; i++) {
    const draft = await state();
    if (!draft.activeJob) break;
    if (
      stopAtReview &&
      draft.activeJob.action === "review" &&
      draft.activeJob.artifactKind === "script"
    )
      break;
    if (race && i === 3) {
      const lost = (await claimWritingJob(userId))!;
      await prisma.writingJob.update({
        where: { id: lost.id },
        data: { leaseUntil: new Date(0) },
      });
      await recoverWritingLeases(userId);
    }
    const job = (await claimWritingJob(userId))!;
    expect(job.id).toBe(draft.activeJob.id);
    steps.push(job.action + ":" + job.artifactKind);
    const item = draft.artifacts.find((a) => a.kind === job.artifactKind);
    const reviewing = job.action === "review" || job.action === "final_review";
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
    const weak =
      repair &&
      !steps.includes("revise:script") &&
      job.artifactKind === "script" &&
      job.action === "review";
    const baseVersion = race
      ? await observationVersion(userId, await readCreationRun(userId, race))
      : undefined;
    const save = commitWritingResult(job.id, job.leaseToken!, job.fence, {
      text: "场1-1 日内·钟表店\n△姐姐拿起旧表。\n姐姐：我还记得。\n△妹妹转动发条。",
      content: job.action === "plan" ? { units } : { title: "旧表" },
      ...(job.action === "plan" && { units }),
      ...(reviewing && {
        review: {
          status: weak ? ("needs_review" as const) : ("pass" as const),
          summary: "人物动机充分",
          dimensions: [],
          issues: weak
            ? [
                {
                  severity: "warning" as const,
                  location: "结尾",
                  message: "动作缺少停顿",
                  evidence: item?.text.includes("转动发条")
                    ? "妹妹转动发条"
                    : "妹妹把门推开",
                  proposedChange: "推门前停半拍",
                },
              ]
            : [],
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
    if (race && job.action !== "final_review") {
      const [, gateway] = await Promise.all([
        save,
        callDirectorTool(
          userId,
          {
            runId: race,
            baseVersion: baseVersion!,
            operation: { name: "continue_writing" },
          },
          { executionGoal: true }
        ).catch((e) => {
          if (!(e instanceof DirectorConflict)) throw e;
          return { status: "stale" };
        }),
        wakeDirector(),
      ]);
      expect(["in_progress", "stale"]).toContain(gateway.status);
    } else await save;
  }
  return steps;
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
    const steps = await drain(userId, state);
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
  // 导入前没有展示过正式工作区的需求版本。只需确认这一次。
  const button = view.turns.at(-1)!.receipt!.writingApproval!;
  expect(button?.action).toBe("confirm_brief");
  await submitCreationTurn(userId, {
    thread,
    sessionId: "session-1",
    message: writingRequestMessages.confirm_brief,
    writingRequest: button,
    requestId: randomUUID(),
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.writingJobId)
    .toBeTruthy();
  const script = await prisma.writingArtifact.findFirstOrThrow({
    where: { workspaceId: view.run!.writingWorkspaceId!, kind: "script" },
    include: { currentRevision: true },
  });
  expect(script.currentRevision?.text).toBe(original);
  const state = () =>
    readWritingWorkspace(userId, view.run!.writingWorkspaceId!);
  const steps = await drain(userId, state);
  expect(steps.at(-1)).toBe("final_review:plan");
  expect((await state()).status).toBe("completed");
  expect((await state()).artifacts.find((a) => a.kind === "script")?.text).toBe(
    original
  );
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

it("口语明确确认绑定同版的决定，叫停之后刷新和重放不再续写", async () => {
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

const tool = JSON.stringify({ tool: "start_writing" });
const finish = JSON.stringify({ intent: "continue_screenplay", confidence: 1 });
const discussGoal = JSON.stringify({
  mode: "discuss",
  scope: "writing",
  doneWhen: "讨论动机",
});
const readNote = {
  highlights: [
    {
      scene: 1,
      quote: "姐姐：原来你一直在等我。",
      reason: "把姐姐的误会翻转成等待。",
    },
  ],
  weak: {
    scene: 1,
    quote: "△妹妹把门推开。",
    problem: "动作没有迟疑。",
    fix: "推门前让她停半拍再抬头。",
  },
};
async function showBrief() {
  const project = await setup();
  classify.mockResolvedValueOnce(tool).mockResolvedValueOnce(finish);
  await project.send({ message: "写完这集" });
  const view = await project.read();
  const card = view.turns.at(-1)?.receipt?.writingApproval;
  expect(card?.action).toBe("confirm_brief");
  expect(view.turns.filter((t) => t.receipt?.writingApproval)).toHaveLength(1);
  expect((await project.state()).activeJob).toBeNull();
  return { ...project, card: card! };
}

it("模型直接要求开写但需求未展示，只给一张卡，点击立即提交", async () => {
  const { send, state, card } = await showBrief();
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: card,
  });
  expect((await state()).activeJob?.confirmRequirements).toBe(true);
});

it("隔两轮讨论仍认同版，讨论不写，提交后模型报错保留原任务号", async () => {
  const { send, state, read } = await showBrief();
  for (const message of ["先聊聊姐姐的动机", "妹妹的选择呢"]) {
    judge.mockResolvedValueOnce(discussGoal);
    classify
      .mockResolvedValueOnce(
        JSON.stringify({ intent: "discussion", confidence: 1 })
      )
      .mockResolvedValueOnce("姐姐放不下修表的约定。");
    await send({ message });
    expect((await state()).activeJob).toBeNull();
  }
  classify
    .mockResolvedValueOnce(tool)
    .mockRejectedValueOnce(Error("prisma.query failed"));
  await send({ message: "写吧" });
  const receipt = (await read()).turns.at(-1)!.receipt!;
  expect(receipt.text).toContain("已提交");
  expect(receipt.writingJobId).toBeTruthy();
  expect(receipt.writingJobId).toBe((await state()).activeJob?.id);
});
it("改过需求后只确认新版一次，讨论目标不能授权写入", async () => {
  const { userId, id, state, send, read, card } = await showBrief();
  const d = await state();
  await updateWritingWorkspace(userId, id, {
    expectedVersion: d.version,
    title: d.title,
    settings: { ...d.settings, requirements: "妹妹把钟表店钥匙寄给姐姐。" },
  });
  classify.mockResolvedValueOnce(tool).mockResolvedValueOnce(finish);
  await send({ message: "就按这个来" });
  const changed = (await read()).turns.at(-1)!.receipt!.writingApproval!;
  expect(changed.revisionId).not.toBe(card.revisionId);
  expect((await state()).activeJob).toBeNull();
  judge.mockResolvedValueOnce(discussGoal);
  classify.mockResolvedValueOnce(tool).mockResolvedValueOnce(finish);
  await send({ message: "只讨论，不动笔" });
  expect((await state()).activeJob).toBeNull();
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: changed,
  });
  expect((await state()).activeJob?.targetRevisionId).toBe(changed.revisionId);
});
it("仅声称已开始，重试一次仍无产物，记录受阻", async () => {
  const { state, read, send } = await setup();
  classify
    .mockClear()
    .mockResolvedValueOnce("已开始")
    .mockResolvedValueOnce("已提交");
  judge.mockClear();
  await send({ message: "把这集写完" }, "failed");
  expect(judge).toHaveBeenCalledTimes(1);
  expect(classify).toHaveBeenCalledTimes(2);
  expect((await read()).turns.at(-1)?.receipt?.text).toContain("未取得");
  expect((await state()).activeJob).toBeNull();
});
it("需求审核失败后并发重试，同版只新增一个任务", async () => {
  const { userId, thread, send, state, card } = await showBrief();
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: card,
  });
  const job = (await claimWritingJob(userId))!;
  const idea = (await state()).artifacts.find((a) => a.kind === "idea")!;
  await commitWritingResult(job.id, job.leaseToken!, job.fence, {
    text: "",
    content: {},
    review: {
      status: "needs_review",
      summary: "需确认动机",
      dimensions: [],
      issues: [],
      contentHash: idea.contentHash,
      dependenciesHash: job.dependenciesHash,
      readManifest: [],
      model: "mock",
      createdAt: new Date().toISOString(),
    },
  });
  const baseVersion = await observationVersion(
    userId,
    await readCreationRun(userId, thread)
  );
  const submit = () =>
    callDirectorTool(
      userId,
      { runId: thread, baseVersion, operation: { name: "start_writing" } },
      { executionGoal: true, requirementsRevisionId: card.revisionId, thread }
    );
  const outcomes = await Promise.allSettled([submit(), submit()]);
  expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const retry = (await state()).activeJob;
  expect(retry?.id).toBeTruthy();
  expect(retry?.id).not.toBe(job.id);
  expect(await prisma.writingJob.count({ where: { userId } })).toBe(2);
});
it("重启恢复、网关与唤醒并发，终审只发一条导演引文汇报，原选择卡仍可答", async () => {
  vi.stubEnv("DIRECTOR_RUNTIME", "1");
  try {
    const { userId, thread, read, state, send } = await setup(true);
    const button = (await read()).writingNotice!.request!;
    await send({
      writingRequest: button,
      message: writingRequestMessages.confirm_brief,
    });
    const questions = [
      { question: "先聊谁的动机？", options: ["姐姐", "妹妹"] },
    ];
    const turnId = randomUUID();
    await prisma.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: {
          kind: "creation_conversation_turn",
          thread,
          userId,
          requestId: turnId,
          message: "讨论人物",
        },
        output: { runId: thread, receipt: { text: "想先聊谁？", questions } },
      },
    });
    const steps = await drain(userId, state, thread);
    expect(steps.at(-1)).toBe("final_review:plan");
    expect(
      (await state()).artifacts.find((a) => a.kind === "script")?.text
    ).toBe(original);
    expect(
      await prisma.directorEvent.count({
        where: {
          directorRunId: directorId(userId, thread),
          actionTaken: "writing_result",
        },
      })
    ).toBe(1);
    classify
      .mockClear()
      .mockResolvedValueOnce(
        JSON.stringify({
          ...readNote,
          weak: { ...readNote.weak, quote: "不存在的原句" },
        })
      )
      .mockResolvedValueOnce(JSON.stringify(readNote));
    vi.stubEnv("CREATION_AGENT_ENABLED", "0");
    await wakeDirector();
    expect(classify).not.toHaveBeenCalled();
    vi.stubEnv("CREATION_AGENT_ENABLED", "1");
    await Promise.all([wakeDirector(), wakeDirector()]);
    await wakeDirector();
    expect(classify).toHaveBeenCalledTimes(2);
    const view = await read();
    const reports = view.turns.filter((t) => t.role === "director");
    expect(reports).toHaveLength(1);
    expect(reports[0].message).toBe("");
    expect(reports[0].receipt?.text).toContain(readNote.weak.quote);
    expect(view.turns.find((t) => t.id === turnId)?.choicesExpired).toBeFalsy();
    judge.mockResolvedValueOnce(discussGoal);
    classify.mockResolvedValueOnce("姐姐放不下修表的约定。");
    await submitCreationTurn(userId, {
      thread,
      requestId: randomUUID(),
      message: formatChoiceReply(questions, [0])!,
      choiceReply: { turnId, answers: [0] },
    });
    await expect
      .poll(async () => (await read()).turns.at(-1)?.status)
      .toBe("ready");
  } finally {
    vi.unstubAllEnvs();
    vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
  }
}, 60000);

it("导入正文审核待修仅生成候选，原文待作者决定", async () => {
  const { userId, read, state, send } = await setup(true);
  const button = (await read()).writingNotice!.request!;
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: button,
  });
  const steps = await drain(userId, state, undefined, true);
  expect(steps.at(-1)).toBe("revise:script");
  const draft = await state();
  const script = draft.artifacts.find((a) => a.kind === "script")!;
  expect(draft.status).toBe("needs_review");
  expect(script.text).toBe(original);
  expect(script.candidate?.text).toContain("转动发条");
});
it("终审读稿失败先报进度并自动补发，已通过稿按作者原话另存候选", async () => {
  vi.stubEnv("DIRECTOR_RUNTIME", "1");
  try {
    const { userId, thread, read, state, send } = await setup(true);
    const button = (await read()).writingNotice!.request!;
    await send({
      message: writingRequestMessages.confirm_brief,
      writingRequest: button,
    });
    await drain(userId, state);
    classify.mockRejectedValueOnce(Error("sensitive database error"));
    await wakeDirector();
    expect((await read()).turns.at(-1)?.receipt?.text).toContain(
      "已写完，读稿意见稍后补"
    );
    const event = await prisma.directorEvent.findFirstOrThrow({
      where: {
        directorRunId: directorId(userId, thread),
        actionTaken: "writing_result",
      },
    });
    await prisma.directorEvent.update({
      where: { id: event.id },
      data: { nextSteps: { due: 0, attempt: 1 } },
    });
    classify.mockResolvedValueOnce(JSON.stringify(readNote));
    await Promise.all([wakeDirector(), wakeDirector()]);
    const reports = (await read()).turns.filter((t) => t.role === "director");
    expect(reports).toHaveLength(2);
    expect(reports[1].receipt?.text).toContain(readNote.weak.fix);
    const message = "就按你说的改";
    judge.mockResolvedValueOnce(
      JSON.stringify({
        mode: "execute",
        scope: "revision",
        doneWhen: "保存本集候选",
        revisionAdvice: readNote.weak.fix,
      })
    );
    classify
      .mockResolvedValueOnce('{"tool":"revise_script"}')
      .mockResolvedValueOnce(finish);
    await send({ message });
    const job = await claimWritingJob(userId);
    expect(job?.action).toBe("revise");
    expect(job?.snapshot).toMatchObject({
      revisionInstruction: message,
      revisionAdvice: readNote.weak.fix,
      preserveScript: true,
    });
    await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, {
      text: original + "\n△她停了半拍。",
      content: {},
    });
    const script = (await state()).artifacts.find((a) => a.kind === "script")!;
    expect(script.text).toBe(original);
    expect(script.candidate?.text).toContain("半拍");
    await wakeDirector();
  } finally {
    vi.unstubAllEnvs();
    vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
  }
});

it("实时卡展示凭证只认同账号同会话的当前版本，重放不添作者消息", async () => {
  const { userId, thread, read, state, send } = await setup();
  const request = (await read()).writingNotice!.request!;
  const display = { thread, revisionId: request.revisionId! };
  expect(
    await recordBriefDisplay(userId, { ...display, revisionId: "wrong" })
  ).toBe(false);
  expect(await recordBriefDisplay(userId, display)).toBe(true);
  expect(await recordBriefDisplay(userId, display)).toBe(true);
  expect((await read()).turns).toHaveLength(0);
  classify
    .mockResolvedValueOnce(tool)
    .mockResolvedValueOnce('{"tool":"continue_writing"}')
    .mockResolvedValueOnce(finish);
  await send({ message: "把这集写完" });
  const receipt = (await read()).turns.at(-1)!.receipt!;
  expect(receipt.text).toContain("已提交");
  expect(receipt.writingJobId).toBe((await state()).activeJob?.id);
  expect(await prisma.writingJob.count({ where: { userId } })).toBe(1);
});

it.each(["把这集写完", "动手写", "点选"])(
  "无关待答问题、反问及写作选项不拦明确委托 %s",
  async (message) => {
    const { userId, thread, state, send } = await showBrief();
    const questions = [
      {
        question:
          message === "把这集写完" ? "先聊谁的动机？" : "先讨论还是动手？",
        options:
          message === "把这集写完" ? ["姐姐", "妹妹"] : ["讨论", "动手写"],
      },
    ];
    const turnId = randomUUID();
    await prisma.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: {
          kind: "creation_conversation_turn",
          thread,
          userId,
          requestId: turnId,
          message: "想想",
        },
        output: { runId: thread, receipt: { text: "先聊聊", questions } },
      },
    });
    classify.mockResolvedValueOnce(tool).mockResolvedValueOnce(finish);
    if (message === "点选") {
      await submitCreationTurn(userId, {
        thread,
        requestId: randomUUID(),
        message: formatChoiceReply(questions, [1])!,
        choiceReply: { turnId, answers: [1] },
      });
      await expect.poll(async () => (await state()).activeJob?.id).toBeTruthy();
    } else await send({ message });
    expect((await state()).activeJob?.id).toBeTruthy();
  }
);
it("执行其他操作保留打开剧本的回执且只做一次", async () => {
  const { send, read } = await setup();
  judge.mockResolvedValueOnce(
    JSON.stringify({ mode: "execute", scope: "other", doneWhen: "打开剧本" })
  );
  classify
    .mockClear()
    .mockResolvedValueOnce('{"intent":"open_screenplay","confidence":1}');
  await send({ message: "打开剧本" });
  expect(classify).toHaveBeenCalledTimes(1);
  expect((await read()).turns.at(-1)?.receipt?.text).not.toContain("执行受阻");
});
it("登记超时照常讨论；已有展示凭证也不能未经确认开写", async () => {
  const { send, read, state } = await showBrief();
  judge.mockRejectedValueOnce(Error("timeout"));
  classify
    .mockResolvedValueOnce('{"intent":"discussion","confidence":1}')
    .mockResolvedValueOnce("姐姐还在等她。");
  await send({ message: "姐姐为什么不走？" });
  expect((await read()).turns.at(-1)?.receipt?.text).toContain("姐姐还在等她");
  judge.mockRejectedValueOnce(Error("timeout"));
  classify.mockResolvedValueOnce(tool).mockResolvedValueOnce(finish);
  await send({ message: "动手写" });
  expect((await read()).turns.at(-1)?.receipt?.writingApproval?.action).toBe(
    "confirm_brief"
  );
  expect((await state()).activeJob).toBeNull();
});
it("待答问题会改变本次稿件就重新显示原问题", async () => {
  const { userId, thread, read, send, state } = await showBrief();
  const questions = [{ question: "结尾谁过世？", options: ["姐姐", "妹妹"] }];
  await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_conversation_turn",
        thread,
        userId,
        requestId: randomUUID(),
        message: "结尾",
      },
      output: { runId: thread, receipt: { text: "确认", questions } },
    },
  });
  judge.mockResolvedValueOnce(
    JSON.stringify({
      mode: "execute",
      scope: "writing",
      doneWhen: "完稿",
      needsAnswer: true,
    })
  );
  await send({ message: "写吧" });
  expect((await read()).turns.at(-1)?.receipt?.questions).toEqual(questions);
  expect((await state()).activeJob).toBeNull();
});

it("导演生成的正文中断后续写，首次未过自动修订复审至终审", async () => {
  const { userId, state, thread, send, card } = await showBrief();
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: card,
  });
  await drain(userId, state, undefined, false, true);
  const draft = await state();
  expect(draft.activeJob?.artifactKind).toBe("script");
  const { pauseWritingWorkspace } = await import("@/services/screenplay/store");
  await pauseWritingWorkspace(userId, draft.id, draft.version);
  await callDirectorTool(
    userId,
    {
      runId: thread,
      baseVersion: await observationVersion(
        userId,
        await readCreationRun(userId, thread)
      ),
      operation: { name: "continue_writing" },
    },
    { thread, executionGoal: true }
  );
  const steps = await drain(userId, state, undefined, true);
  expect(steps).toEqual([
    "review:script",
    "revise:script",
    "review:script",
    "final_review:plan",
  ]);
  expect((await state()).status).toBe("completed");
});
it("读稿三次失败停下，只允许原作者重新读稿；删除工作区终止待发", async () => {
  vi.stubEnv("DIRECTOR_RUNTIME", "1");
  try {
    const { send, thread, userId, read, state, id } = await setup(true);
    await send({
      writingRequest: (await read()).writingNotice!.request!,
      message: writingRequestMessages.confirm_brief,
    });
    await drain(userId, state);
    const event = await prisma.directorEvent.findFirstOrThrow({
      where: {
        directorRunId: directorId(userId, thread),
        actionTaken: "writing_result",
      },
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      await prisma.directorEvent.update({
        where: { id: event.id },
        data: { nextSteps: { due: 0, attempt } },
      });
      classify.mockRejectedValueOnce(Error("timeout"));
      await wakeDirector();
    }
    const reports = (await read()).turns.filter((t) => t.role === "director");
    expect(reports).toHaveLength(2);
    const ticket = reports.at(-1)?.receipt?.retryReport;
    expect(ticket).toBeTruthy();
    const { retryWritingReport } =
      await import("@/services/director/writing-report");
    expect(await retryWritingReport("other", ticket!)).toBe(false);
    expect(await retryWritingReport(userId, ticket!)).toBe(true);
    expect(await retryWritingReport(userId, ticket!)).toBe(false);
    await prisma.writingWorkspace.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    await wakeDirector();
    expect(
      (
        await prisma.directorEvent.findUniqueOrThrow({
          where: { id: event.id },
        })
      ).nextSteps
    ).toEqual({ deleted: true });
  } finally {
    vi.unstubAllEnvs();
    vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
  }
});
