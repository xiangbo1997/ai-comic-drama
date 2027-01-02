import { stableHash } from "@/lib/stable-hash";
import { writingEpisodeKeys } from "@/services/screenplay/episode-keys";
import { storyboardReviewStep } from "@/services/creation-conversation-production";
import { acceptWritingScript } from "@/services/screenplay/store";
import { prepareScreenplayStoryboard } from "@/services/screenplay/storyboard";
import { STORY_DOCTOR_DIMENSIONS } from "@/lib/screenplay/contracts";
import type { QualityReviewOutput } from "@/lib/screenplay/quality-review";
import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closeDirectorLeftovers } from "./director-leftovers";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import {
  writingRequestMessages,
  type AgentWritingRequest,
} from "@/lib/creation-conversation";
import { wakeDirector, observationVersion } from "@/services/director/runtime";
import { directorId } from "@/services/director/plan";
import { advanceGoal, startGoal } from "@/services/director/goal";
import {
  callDirectorTool,
  DirectorConflict,
} from "@/services/director/gateway";
import { TruncatedOutputError } from "@/services/ai/errors";
import { formatChoiceReply } from "@/lib/creation-choices";
import { readCreationRun, createCreationRun } from "@/services/creation-agent";
import { persistCanvasDraft } from "@/services/creation-canvas";
import {
  preflightWritingGeneration,
  readWritingReviewResponse,
} from "@/services/screenplay/generation";
import { previousPictureCheck } from "@/lib/screenplay/readthrough";
import {
  directorStructureEvidence,
  recordReadthrough,
} from "@/services/screenplay/quality-review";
import {
  pausedWritingRepair,
  writingContinuation,
  readCreationConversation,
  recordBriefDisplay,
  submitCreationTurn,
} from "@/services/creation-conversation";
import {
  startWritingJob,
  pauseWritingWorkspace,
  readWritingWorkspace,
  buildWritingGenerationContext,
  readWritingRevisionJob,
  updateWritingWorkspace,
  writingJson,
} from "@/services/screenplay/store";
import {
  runOneWritingJob,
  claimWritingJob,
  recoverWritingLeases,
  commitWritingResult,
} from "@/services/screenplay/worker";

const testSession = vi.hoisted(() => ({ user: { id: "" } }));
vi.mock("@/lib/auth", () => ({ auth: async () => testSession }));
const classify = vi.hoisted(() => vi.fn());
const modelConfig = vi.hoisted(() =>
  vi.fn(
    async (): Promise<{ model: string; configId: string } | null> => ({
      model: "test",
      configId: "test",
    })
  )
);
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
  getUserLLMConfig: modelConfig,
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
beforeEach(closeDirectorLeftovers);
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
async function setup(canvas = false, episodeCount = 1, scriptText = original) {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const thread = "new-" + randomUUID();
  const task = canvas
    ? await prisma.$transaction((tx) =>
        persistCanvasDraft(
          tx,
          { userId, thread, requestId: randomUUID() },
          { brief, text: scriptText, assets: [] },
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
          (await read()).turns.find((t) => t.id === data.requestId)?.status,
        // 等真实后台回合完成，慢机器上写入事务可能超过默认的一秒。
        { timeout: 5000 }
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
  stopAtReview:
    | boolean
    | "skeleton"
    | "plan"
    | "outline"
    | "beats"
    | "beforeScript"
    | "beforePlan" = false,
  planForReview?: Record<string, unknown>
) {
  const steps: string[] = [];
  for (let i = 0; i < 20; i++) {
    const draft = await state();
    if (!draft.activeJob) break;
    if (stopAtReview === "beforeScript" && draft.activeJob.action === "script")
      break;
    if (stopAtReview === "beforePlan" && draft.activeJob.action === "plan")
      break;
    if (
      stopAtReview &&
      draft.activeJob.action === "review" &&
      draft.activeJob.artifactKind ===
        (stopAtReview === true ? "script" : stopAtReview)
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
    const item = draft.artifacts.find(
      (a) => a.kind === job.artifactKind && a.unitKey === job.unitKey
    );
    const reviewing = job.action === "review" || job.action === "final_review";
    const units = [
      {
        unitType: "episode" as const,
        key: stopAtReview === "beforeScript" ? "e1" : "episode-1",
        title: "旧表",
        order: 1,
        parentKey: null,
        summary: "姐妹和好",
      },
    ];
    const spec = draft.settings.specification;
    if (spec.medium === "short_drama" && spec.episodeCount === 2)
      units.push({
        ...units[0],
        key: "episode-2",
        order: 2,
        title: "归还旧表",
      });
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
      content:
        job.action === "plan"
          ? { ...planForReview, units }
          : job.artifactKind === "skeleton"
            ? {
                title: "旧表",
                synopsis: "姐姐拿起旧表",
                ...((stopAtReview === "beforePlan" ||
                  stopAtReview === "beforeScript") && {
                  characters: [{ id: "sister", name: "姐姐" }],
                }),
              }
            : { title: "旧表" },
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
async function showBrief(episodeCount = 1) {
  const project = await setup(false, episodeCount);
  classify.mockResolvedValueOnce(tool).mockResolvedValueOnce(finish);
  await project.send({ message: "写完这集" });
  const view = await project.read();
  const card = view.turns.at(-1)?.receipt?.writingApproval;
  expect(card?.action).toBe("confirm_brief");
  expect(view.turns.filter((t) => t.receipt?.writingApproval)).toHaveLength(1);
  expect((await project.state()).activeJob).toBeNull();
  return { ...project, card: card! };
}

it.each(["reuse", "rewrite"] as const)(
  "正文首稿原会话接续 %s，实际分集键、版本、回执与自动重写上限",
  async (mode) => {
    const { userId, id, read, send, state, card } = await showBrief();
    await send({
      message: writingRequestMessages.confirm_brief,
      writingRequest: card,
    });
    await drain(userId, state, undefined, false, "beforeScript");
    const before = await state();
    const key = "e1";
    const jobId = before.activeJob!.id;
    expect(before.activeJob).toMatchObject({ action: "script", unitKey: key });
    const body = JSON.stringify({
      title: "旧表",
      unitKey: key,
      estimatedSeconds: 90,
      text: "1-场1 内 日 钟表店\n△姐姐拿起旧表。\n姐姐：我还记得。\n△妹妹转动发条。\n2-场2 内 日 店门\n△姐姐推开门。\n姐姐：走吧。\n△姐姐拿好旧表。",
      characterIds: ["sister"],
      props: ["旧表"],
      events: [
        {
          id: "ev1",
          unitKey: key,
          actorId: "sister",
          action: "拿走旧表",
          object: "表",
          outcome: "离开",
          characterIds: ["sister"],
          props: ["旧表"],
          evidence: "姐姐推开门。姐姐拿好旧表。",
        },
      ],
    });
    const bad = body.replace("姐姐推开门。姐姐拿好旧表。", "不存在的原句");
    if (mode === "reuse")
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetLimit: before.budgetUsed + 2 },
      });
    classify.mockResolvedValueOnce(bad);
    expect(await runOneWritingJob(userId)).toBe(true);
    const failed = await state();
    const script = failed.artifacts.find((a) => a.kind === "script")!;
    const candidateId = script.candidate!.revisionId;
    expect(script.revisionId).toBe("");
    expect(failed.budgetUsed).toBe(before.budgetUsed + 1);
    if (mode === "reuse") {
      expect(failed.activeJob).toBeNull();
      expect((await read()).writingNotice?.request).toBeUndefined();
      // 模拟旧解析器拒绝的完整回执。只改候选时，即使能够重新解析也不能复用。
      await prisma.writingRevision.update({
        where: { id: candidateId },
        data: { text: body, contentHash: stableHash(body) },
      });
      expect((await read()).writingNotice?.request).toBeUndefined();
      await prisma.writingAttempt.updateMany({
        where: { jobId },
        data: { response: { candidateText: body } },
      });
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetLimit: before.budgetLimit },
      });
      await prisma.writingArtifact.update({
        where: { id: script.id },
        data: { locked: true },
      });
      expect((await read()).writingNotice?.request).toBeUndefined();
      await prisma.writingArtifact.update({
        where: { id: script.id },
        data: { locked: false },
      });
    } else {
      expect(failed.activeJob).toMatchObject({
        action: "script",
        unitKey: key,
      });
      classify.mockResolvedValueOnce(bad);
      expect(await runOneWritingJob(userId)).toBe(true);
      expect((await state()).budgetUsed).toBe(before.budgetUsed + 2);
      expect((await state()).activeJob).toBeNull();
      expect(JSON.stringify(classify.mock.calls.at(-1))).toContain("连续原句");
    }
    const paused = await state();
    const notice = (await read()).writingNotice!;
    expect(notice.request).toMatchObject({
      action: "resume",
      scriptRecovery: mode,
      jobId: paused.jobs[0].id,
      candidateId: paused.artifacts.find((a) => a.kind === "script")!.candidate!
        .revisionId,
    });
    expect((await read()).writingNotice).toEqual(notice);
    expect(notice.text).toContain(mode === "reuse" ? "不重新生成" : "原句");
    expect((await state()).version).toBe(paused.version);
    const message = writingRequestMessages.resume;
    const request = notice.request!;
    await send(
      {
        message,
        writingRequest: {
          ...request,
          scriptRecovery: mode === "reuse" ? "rewrite" : "reuse",
        },
      },
      "failed"
    );
    await send(
      { message, writingRequest: { ...request, version: request.version - 1 } },
      "failed"
    );
    expect((await state()).activeJob).toBeNull();
    const turn = await send({ message, writingRequest: request });
    await submitCreationTurn(userId, turn);
    const queued = await state();
    expect(queued.activeJob).toMatchObject({ action: "script", unitKey: key });
    if (mode === "reuse")
      expect(queued.activeJob!.reuseScriptRevisionId).toBe(candidateId);
    else classify.mockResolvedValueOnce(body);
    const calls = classify.mock.calls.length;
    await runOneWritingJob(userId);
    const review = await state();
    expect(review.activeJob).toMatchObject({
      action: "review",
      artifactKind: "script",
      unitKey: key,
    });
    expect(review.budgetUsed).toBe(
      paused.budgetUsed + (mode === "reuse" ? 0 : 1)
    );
    expect(classify.mock.calls.length).toBe(calls + (mode === "reuse" ? 0 : 1));
    const saved = review.artifacts.find((a) => a.kind === "script")!;
    expect(saved.text).toContain("1-2 内 日 店门");
    expect(saved.candidate).toBeUndefined();
    expect(review.activeJob!.targetRevisionId).toBe(saved.revisionId);
    expect((await writingEpisodeKeys(prisma, userId, id, [1])).get(1)).toBe(
      "e1"
    );
    expect((await writingEpisodeKeys(prisma, "other", id, [1])).size).toBe(0);
    const question = { episode: 1, sourceId: saved.revisionId, suggested: 15 };
    expect(
      (await storyboardReviewStep(userId, id, question))?.scriptReview?.state
    ).toBe("reviewing");
    expect(
      (
        await storyboardReviewStep(userId, id, {
          ...question,
          sourceId: candidateId,
        })
      )?.scriptReview?.state
    ).toBe("blocked");
    expect((await read()).currentScript?.text).toBe(saved.text);
    expect(
      await prisma.writingRevision.count({
        where: { id: candidateId, candidate: true },
      })
    ).toBe(1);
    expect(await drain(userId, state)).toEqual([
      "review:script",
      "final_review:plan",
    ]);
    expect((await state()).status).toBe("completed");
    expect((await read()).currentScript?.state.saved).toBe(1);
  }
);

async function startScriptReviewWithMissingQuotes(paused: boolean) {
  const project = await showBrief();
  const { userId, id, send, state, card } = project;
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: card,
  });
  const unitKey = "e1";
  const quote = "姐姐拿起旧表。";
  const text =
    "1-1 内 日 钟表店\n△姐姐拿起旧表。\n姐姐：你还愿意修吗？\n△妹妹转动发条。";
  const events = [
    {
      id: "ev1",
      unitKey,
      actorId: "sister",
      action: "拿起旧表",
      object: "表",
      outcome: "请妹妹修表",
      characterIds: ["sister"],
      props: ["旧表"],
      evidence: quote,
    },
  ];
  // 终审由真实校验器读取规划结构，不能用早期调度用例的空规划替代。
  await drain(userId, state, undefined, false, "beforeScript", {
    title: "旧表",
    ending: "姐妹和好",
    events,
    parts: [{ id: "p", title: "旧表", start: 1, end: 1, goal: "请妹妹修表" }],
    storylines: [
      {
        id: "s",
        kind: "main",
        title: "姐妹和好",
        start: quote,
        turns: ["请妹妹修表"],
        ending: "姐妹和好",
        unitKeys: [unitKey],
        eventIds: ["ev1"],
      },
    ],
    threads: [],
    relationships: [],
  });
  classify.mockResolvedValueOnce(
    JSON.stringify({
      unitKey,
      title: "旧表",
      text,
      estimatedSeconds: 90,
      characterIds: ["sister"],
      props: ["旧表"],
      events,
    })
  );
  await runOneWritingJob(userId);
  const before = await state();
  const script = before.artifacts.find((a) => a.kind === "script")!;
  const { revisionId } = script;
  const jobId = before.activeJob!.id;
  expect(before.activeJob).toMatchObject({
    action: "review",
    artifactKind: "script",
    unitKey,
    targetRevisionId: revisionId,
  });
  const missing = ["completeness", "causality"];
  const labels = STORY_DOCTOR_DIMENSIONS.filter(([k]) =>
    missing.includes(k)
  ).map(([, label]) => label);
  const report = (
    outcome: "漏项" | "通过" | "需修订",
    targetId = revisionId
  ) => {
    const evidence = { revisionId: targetId, quote, episode: 1 };
    const defect = outcome === "需修订";
    return JSON.stringify({
      protocol: 2,
      summary: "姐姐试探，妹妹用修表回应。",
      dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
        key,
        status: !defect && key === "rhythm" ? "VERIFY_REQUIRED" : "PASS",
        score: !defect && key === "rhythm" ? null : 8,
        reason: "有本集动作依据",
        evidence:
          !defect && key === "rhythm"
            ? []
            : [
                outcome === "漏项" && missing.includes(key)
                  ? { ...evidence, quote: "原稿不存在的连续引文" }
                  : evidence,
              ],
      })),
      issues: [
        {
          dimensionKey: defect ? "causality" : "rhythm",
          status: defect ? "FIX_REQUIRED" : "VERIFY_REQUIRED",
          priority: "P1",
          location: "旧表交接",
          episodes: [1],
          evidence: defect ? [evidence] : [],
          message: defect ? "未交代旧表来自谁" : "需核对实际表演时长",
          why: "动作信息密集",
          impact: "可能看不清",
          crossEpisode: false,
          proposedChange: defect ? "先交代旧表来源" : "带动作读演",
          acceptance: "能看清交接",
          ...(defect
            ? {
                comparison: {
                  before: quote,
                  after: "姐姐拿起父亲留下的旧表。",
                },
              }
            : { followUp: "readthrough" }),
        },
      ],
      chains: [],
      coveredEpisodes: [1],
    });
  };
  // 原审核扣一次，还剩两次。不足以完成补评和两次视听审读，不能先扣补评费。
  if (paused)
    await prisma.writingWorkspace.update({
      where: { id },
      data: { budgetLimit: before.budgetUsed + 3 },
    });
  classify.mockResolvedValueOnce(report("漏项"));
  await runOneWritingJob(userId);
  const first = await state();
  const current = first.artifacts.find((a) => a.kind === "script")!.review!;
  expect(current, first.error ?? "").toMatchObject({
    status: "unknown",
    quality: { nextStage: "evidence_required", repairOrder: [] },
  });
  expect(first.budgetUsed).toBe(before.budgetUsed + 1);
  expect(
    current.dimensions
      .filter((d) => d.status === "INSUFFICIENT_EVIDENCE")
      .map((d) => d.key)
  ).toEqual(missing);
  return {
    ...project,
    before,
    script,
    unitKey,
    quote,
    text,
    revisionId,
    jobId,
    current,
    first,
    report,
    labels,
    missing,
  };
}

type ScriptReviewProject = Awaited<
  ReturnType<typeof startScriptReviewWithMissingQuotes>
>;

async function resumeMissingScriptQuotes(
  project: ScriptReviewProject,
  useButton: boolean
) {
  const {
    userId,
    id,
    read,
    send,
    state,
    before,
    first,
    script,
    current,
    labels,
    jobId,
    revisionId,
  } = project;
  expect(first.activeJob).toBeNull();
  expect(first.budgetLimit - first.budgetUsed).toBe(2);
  expect((await read()).writingNotice?.request).toBeUndefined();
  expect(await runOneWritingJob(userId)).toBe(false);
  // 旧版仅完整性维度保存了通过意见缺引文的标志。
  const legacy = structuredClone(current);
  delete legacy.dimensions.find((d) => d.key === "causality")!.unlocatedPass;
  await prisma.writingReview.update({
    where: { id: current.id },
    data: { report: writingJson(legacy) },
  });
  await prisma.writingWorkspace.update({
    where: { id },
    data: { budgetLimit: before.budgetLimit },
  });
  await prisma.writingArtifact.update({
    where: { id: script.id },
    data: { locked: true },
  });
  expect((await state()).directorScriptSupplement).toBeUndefined();
  expect((await read()).writingNotice?.request).toBeUndefined();
  await prisma.writingArtifact.update({
    where: { id: script.id },
    data: { locked: false },
  });
  const binding = { jobId, revisionId, reviewId: current.id };
  expect((await state()).directorScriptSupplement).toMatchObject({
    ...binding,
    dimensions: labels,
    requiredBudget: 3,
  });
  const notice = (await read()).writingNotice!;
  expect(notice.request).toMatchObject({ action: "resume", ...binding });
  for (const label of labels) expect(notice.text).toContain(label);
  expect(notice.text).toContain("1 次文字调用");
  expect((await read()).writingNotice).toEqual(notice);
  expect((await state()).version).toBe(first.version);
  if (useButton) {
    const message = writingRequestMessages.resume;
    await send(
      { message, writingRequest: { ...notice.request!, reviewId: "old" } },
      "failed"
    );
    expect((await state()).activeJob).toBeNull();
    const turn = await send({ message, writingRequest: notice.request });
    await submitCreationTurn(userId, turn);
  } else {
    classify
      .mockResolvedValueOnce(JSON.stringify({ tool: "continue_writing" }))
      .mockResolvedValueOnce(finish);
    await send({ message: "按刚才那份把缺的核完，接着写到终审" });
  }
}

it.each([
  ["自动接续", "漏项"],
  ["旧会话按钮", "通过"],
  ["旧会话口语", "需修订"],
] as const)(
  "正文独立审核漏引文，%s，同版本只自动补评一次，复核结果为%s",
  async (mode, outcome) => {
    const paused = mode === "旧会话按钮" || mode === "旧会话口语";
    const project = await startScriptReviewWithMissingQuotes(paused);
    const {
      userId,
      id,
      read,
      state,
      unitKey,
      quote,
      text,
      revisionId,
      first,
      current,
      report,
      labels,
      missing,
    } = project;
    if (paused) await resumeMissingScriptQuotes(project, mode === "旧会话按钮");
    const queued = await state();
    expect(queued.activeJob, queued.error ?? "").toMatchObject({
      action: "review",
      artifactKind: "script",
      scriptSupplement: true,
      unitKey,
      targetRevisionId: revisionId,
    });
    expect(queued.budgetUsed).toBe(first.budgetUsed);
    expect((await read()).writingNotice).toMatchObject({
      running: true,
      scriptSupplement: true,
    });
    const defect = outcome === "需修订";
    const calls = classify.mock.calls.length;
    classify.mockResolvedValueOnce(report(outcome));
    if (!defect)
      for (const excerpt of [quote, "你还愿意修吗？"])
        classify.mockResolvedValueOnce(
          JSON.stringify({
            conflict: "要不要修表",
            answer: "姐姐请妹妹修表",
            quote: excerpt,
            fix: "",
          })
        );
    await runOneWritingJob(userId);
    const after = await state();
    const saved = after.artifacts.find((a) => a.kind === "script")!;
    expect(saved).toMatchObject({ revisionId, text });
    const payload = JSON.parse(classify.mock.calls[calls][0][1].content);
    expect(payload.scriptSupplement).toEqual(labels);
    expect(payload.artifacts).toContainEqual(
      expect.objectContaining({ id: revisionId, text })
    );
    expect(after.budgetUsed).toBe(first.budgetUsed + (defect ? 1 : 3));
    const history = await prisma.writingReview.findMany({
      where: { revisionId },
      orderBy: { createdAt: "asc" },
      select: { id: true, status: true },
    });
    expect(history).toEqual([
      { id: current.id, status: "unknown" },
      { id: saved.review!.id, status: defect ? "needs_review" : "pass" },
    ]);
    expect(
      await prisma.writingJob.count({
        where: {
          workspaceId: id,
          action: "review",
          targetRevisionId: revisionId,
        },
      })
    ).toBe(2);
    expect(after.directorScriptSupplement).toBeUndefined();
    expect(after.finalReview).toBeFalsy();
    if (defect) {
      expect(saved.review?.status).toBe("needs_review");
      expect(after.activeJob).toMatchObject({
        action: "revise",
        artifactKind: "script",
        targetRevisionId: revisionId,
      });
      return;
    }
    expect(saved.review?.summary).toContain("只看画面");
    expect(saved.review?.summary).toContain("只听声音");
    for (const dimension of saved.review!.dimensions.filter((d) =>
      missing.includes(d.key)
    ))
      expect(dimension).toMatchObject(
        outcome === "通过"
          ? { status: "PASS", score: 8, evidence: [quote] }
          : {
              status: "INSUFFICIENT_EVIDENCE",
              score: null,
              evidence: [],
              reason: expect.stringContaining("这次没评"),
            }
      );
    expect(after.activeJob).toMatchObject({
      action: "final_review",
      artifactKind: "plan",
    });
    if (outcome === "漏项") {
      classify.mockResolvedValueOnce(report("漏项"));
      await runOneWritingJob(userId);
      const failed = await state();
      expect(failed.finalReview).toBeFalsy();
      expect(failed.activeJob).toBeNull();
      expect(failed.jobs[0].status).toBe("FAILED_CONTENT");
      expect(await runOneWritingJob(userId)).toBe(false);
      const notice = (await read()).writingNotice!;
      expect(notice.retryReview).toBe("全剧终审");
      expect(notice.text).toContain("正文原句");
      await project.send({
        message: writingRequestMessages.resume,
        writingRequest: notice.request,
      });
      expect((await state()).activeJob?.action).toBe("final_review");
      classify.mockResolvedValueOnce(report("通过"));
      await runOneWritingJob(userId);
      expect((await state()).status).toBe("completed");
      expect((await state()).budgetUsed).toBe(after.budgetUsed + 2);
      return;
    }
    expect(await drain(userId, state)).toEqual(["final_review:plan"]);
    expect((await state()).status).toBe("completed");
  }
);

async function reviseAfterScriptSupplement() {
  const project = await startScriptReviewWithMissingQuotes(false);
  const { userId, state, report, revisionId, script, text, quote } = project;
  classify.mockResolvedValueOnce(report("需修订"));
  await runOneWritingJob(userId);
  const repairing = await state();
  expect(repairing.activeJob).toMatchObject({
    action: "revise",
    artifactKind: "script",
    targetRevisionId: revisionId,
  });
  const prior = repairing.artifacts.find((a) => a.kind === "script")!.review!;
  const revisedText = text.replace(quote, quote + "表盖内刻着父亲的名字。");
  classify.mockResolvedValueOnce(
    JSON.stringify({ ...script.content, text: revisedText })
  );
  await runOneWritingJob(userId);
  const checking = await state();
  const revised = checking.artifacts.find((a) => a.kind === "script")!;
  expect(revised, checking.error ?? "").toMatchObject({
    text: revisedText,
    automaticRevisionDepth: 1,
  });
  expect(revised.revisionId).not.toBe(revisionId);
  expect(checking.activeJob).toMatchObject({
    action: "review",
    artifactKind: "script",
    targetRevisionId: revised.revisionId,
  });
  const source = await prisma.writingRevision.findUniqueOrThrow({
    where: { id: revised.revisionId },
  });
  expect(source.inputManifest).toMatchObject({
    action: "revise",
    directRepair: true,
    targetRevisionId: revisionId,
    baseReviewId: prior.id,
  });
  function recheck(
    result: "矛盾" | "缺结论" | "通过" | "有缺陷",
    omit = false
  ) {
    const data: QualityReviewOutput = JSON.parse(
      report(result === "有缺陷" ? "需修订" : "通过", revised.revisionId)
    );
    if (result === "有缺陷") {
      const before = "妹妹转动发条。";
      data.issues[0] = {
        ...data.issues[0],
        dimensionKey: "continuity",
        message: "旧表还在姐姐手里，妹妹已经转动了发条",
        proposedChange: "转发条前先接表",
        evidence: [
          { revisionId: revised.revisionId, episode: 1, quote: before },
        ],
        comparison: { before, after: "妹妹接过表，转动发条。" },
      };
    }
    if (result !== "缺结论")
      data.recheck = {
        timeline: result === "有缺陷" ? "issues" : "clear",
        relationships: "clear",
        finance: "clear",
        causality: "clear",
        protectedSettings: "clear",
        previousIssues: result === "矛盾" ? "issues" : "clear",
      };
    if (omit)
      data.dimensions.find((d) => d.key === "emotion")!.evidence[0].quote =
        "姐姐垂下眼看着表盖";
    return JSON.stringify(data);
  }
  return { ...project, checking, revised, prior, recheck, source };
}

it.each([
  "复核矛盾与缺引文",
  "旧会话",
  "复核缺失后补查仍说不清",
  "补评发现真实问题",
] as const)("正文修订复审，%s，绑定前一稿修订依据与新稿全文", async (mode) => {
  const {
    userId,
    id,
    state,
    read,
    send,
    prior,
    revised,
    checking,
    recheck,
    source,
    quote,
    current,
  } = await reviseAfterScriptSupplement();
  const revisionId = revised.revisionId;
  const legacy = mode === "旧会话";
  const retry = mode === "复核缺失后补查仍说不清";
  const defect = mode === "补评发现真实问题";
  const omit = legacy || mode === "复核矛盾与缺引文";
  const labels = ["前次修订与必保设定", ...(omit ? ["情绪与爽点"] : [])];
  if (legacy)
    await prisma.writingWorkspace.update({
      where: { id },
      data: { budgetLimit: checking.budgetUsed + 3 },
    });
  classify.mockResolvedValueOnce(recheck(retry ? "缺结论" : "矛盾", omit));
  await runOneWritingJob(userId);
  const first = await state();
  const review = first.artifacts.find((a) => a.kind === "script")!.review!;
  expect(review.status).not.toBe("pass");
  expect(review.quality?.repairOrder).toEqual([]);
  if (retry) expect(review.quality?.recheck).toBeNull();
  else
    expect(review.quality?.recheck).toMatchObject({ previousIssues: "issues" });
  expect(first.budgetUsed).toBe(checking.budgetUsed + 1);
  if (legacy) {
    expect(first.activeJob).toBeNull();
    const oldReview = structuredClone(review);
    delete oldReview.quality!.recheck;
    delete oldReview.dimensions.find((d) => d.key === "emotion")!.unlocatedPass;
    await prisma.writingReview.update({
      where: { id: review.id },
      data: { report: writingJson(oldReview) },
    });
    await prisma.writingWorkspace.update({
      where: { id },
      data: { budgetLimit: checking.budgetLimit },
    });
    // 即使是同一稿件的旧报告，也不能替代真正触发修订的那份审核。
    const manifest = source.inputManifest as Record<string, unknown>;
    await prisma.writingRevision.update({
      where: { id: revisionId },
      data: {
        inputManifest: writingJson({ ...manifest, baseReviewId: current.id }),
      },
    });
    // 来源核实不了时仍可补评，但不把别的报告当作上次意见。
    expect(
      (await state()).directorScriptSupplement?.priorRepairReviewId
    ).toBeUndefined();
    await prisma.writingRevision.update({
      where: { id: revisionId },
      data: { inputManifest: writingJson(manifest) },
    });
    const notice = (await read()).writingNotice!;
    expect(notice.request).toMatchObject({
      action: "resume",
      revisionId,
      reviewId: review.id,
      jobId: checking.activeJob!.id,
    });
    await send({
      message: writingRequestMessages.resume,
      writingRequest: notice.request,
    });
  }
  const queued = await state();
  expect(queued.activeJob, queued.error ?? "").toMatchObject({
    action: "review",
    artifactKind: "script",
    scriptSupplement: true,
    targetRevisionId: revisionId,
  });
  if (retry) {
    const empty = JSON.parse(recheck("矛盾"));
    for (const d of empty.dimensions) d.evidence = [];
    for (const i of empty.issues) i.evidence = [];
    const contradictory = JSON.stringify(empty);
    classify.mockResolvedValueOnce(contradictory);
    await runOneWritingJob(userId);
    const held = await state();
    expect(held.budgetUsed).toBe(first.budgetUsed + 1);
    expect(
      await prisma.writingAttempt.findFirst({
        where: { jobId: queued.activeJob!.id },
      })
    ).toMatchObject({
      status: "RESPONSE_SAVED",
      response: { candidateText: contradictory },
    });
    // A-201 补查仍说不清时不停下，原审核留作提醒，接着做终审。
    expect(held.artifacts.find((a) => a.kind === "script")).toMatchObject({
      revisionId,
      text: revised.text,
      review: {
        status: "pass",
        summary: expect.stringContaining(review.summary),
      },
    });
    expect(held.activeJob).toMatchObject({ action: "final_review" });
    return;
  }
  const calls = classify.mock.calls.length;
  classify.mockResolvedValueOnce(recheck(defect ? "有缺陷" : "通过"));
  if (!defect)
    for (const excerpt of [quote, "你还愿意修吗？"])
      classify.mockResolvedValueOnce(
        JSON.stringify({
          conflict: "修表",
          answer: "姐姐请妹妹修表",
          quote: excerpt,
          fix: "",
        })
      );
  await runOneWritingJob(userId);
  const result = await state();
  const payload = JSON.parse(classify.mock.calls[calls][0][1].content);
  expect(payload).toMatchObject({
    targetRevisionId: revisionId,
    scriptSupplement: labels,
    previousReview: { id: review.id },
    priorRepairReview: { id: prior.id },
  });
  expect(payload.artifacts).toContainEqual(
    expect.objectContaining({ id: revisionId, text: revised.text })
  );
  expect(result.budgetUsed).toBe(first.budgetUsed + (defect ? 1 : 3));
  expect(result.artifacts.find((a) => a.kind === "script")).toMatchObject({
    revisionId,
    text: revised.text,
    review: {
      quality: {
        recheck: {
          previousIssues: "clear",
          timeline: defect ? "issues" : "clear",
        },
      },
    },
  });
  expect(result.activeJob?.action).toBe(defect ? "revise" : "final_review");
  expect(
    await prisma.writingJob.count({
      where: {
        workspaceId: id,
        action: "review",
        targetRevisionId: revisionId,
      },
    })
  ).toBe(2);
  if (!defect) {
    expect(await drain(userId, state)).toEqual(["final_review:plan"]);
    expect((await state()).status).toBe("completed");
  }
});

it("米缸里的红袋：补评后仍只说有问题却指不出哪一处，记为提醒并走到终审", async () => {
  const { userId, state, revised, recheck, quote } =
    await reviseAfterScriptSupplement();
  classify.mockResolvedValueOnce(recheck("矛盾"));
  await runOneWritingJob(userId);
  expect((await state()).activeJob).toMatchObject({
    action: "review",
    scriptSupplement: true,
  });
  classify.mockResolvedValueOnce(recheck("矛盾"));
  for (const excerpt of [quote, "你还愿意修吗？"])
    classify.mockResolvedValueOnce(
      JSON.stringify({
        conflict: "修表",
        answer: "姐姐请妹妹修表",
        quote: excerpt,
        fix: "",
      })
    );
  await runOneWritingJob(userId);
  const checked = await state();
  const script = checked.artifacts.find((a) => a.kind === "script")!;
  expect(script).toMatchObject({
    revisionId: revised.revisionId,
    text: revised.text,
    review: { status: "pass" },
  });
  expect(script.review!.issues).toContainEqual(
    expect.objectContaining({
      id: "recheck-previousIssues",
      status: "VERIFY_REQUIRED",
      severity: "suggestion",
    })
  );
  expect(await drain(userId, state)).toEqual(["final_review:plan"]);
  expect((await state()).status).toBe("completed");
});

it("普通自动写作复审只说有旧问题却指不出位置时，最多自动重审一次就停下", async () => {
  const { userId, id, state, recheck } = await reviseAfterScriptSupplement();
  await prisma.writingWorkspace.update({
    where: { id },
    data: { operationId: "manual:" + randomUUID() },
  });
  // 作者自己逐步写的作品，没有把整部剧本交给导演。
  const jobs = await prisma.writingJob.findMany({ where: { workspaceId: id } });
  for (const job of jobs)
    await prisma.writingJob.update({
      where: { id: job.id },
      data: {
        snapshot: {
          ...(job.snapshot as Record<string, unknown>),
          directorContinuation: false,
        } as Prisma.InputJsonValue,
      },
    });
  const before = (await state()).budgetUsed;
  let calls = 0;
  while ((await state()).activeJob && calls < 6) {
    classify.mockResolvedValueOnce(recheck("矛盾"));
    await runOneWritingJob(userId);
    calls++;
  }
  const stopped = await state();
  expect(calls).toBe(2);
  expect(stopped.activeJob).toBeNull();
  expect(stopped.budgetUsed).toBe(before + 2);
});

it("停在正文待核对时有主按钮，采用这一版后能打开分镜，重放和旧版本不能再采用", async () => {
  const { userId, id, thread, state, read, send, revised, checking, recheck } =
    await reviseAfterScriptSupplement();
  await prisma.writingWorkspace.update({
    where: { id },
    data: { budgetLimit: checking.budgetUsed + 1 },
  });
  classify.mockResolvedValueOnce(recheck("矛盾"));
  await runOneWritingJob(userId);
  const stopped = await state();
  expect(stopped.activeJob).toBeNull();
  await expect(
    prepareScreenplayStoryboard(userId, id, revised.unitKey, revised.revisionId)
  ).rejects.toThrow("审核通过");
  const notice = (await read()).writingNotice!;
  expect(notice.request).toBeUndefined();
  expect(notice.options?.map((o) => o.label)).toEqual([
    "去调整文字额度",
    "就用这一版，去拆分镜",
  ]);
  const accept = notice.options![1].request!;
  // 作者先点过“拆成分镜”并被拦住，这时仍可直接采用。
  const last = await prisma.generationTask.findFirstOrThrow({
    where: { input: { path: ["thread"], equals: thread }, status: "COMPLETED" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  await prisma.generationTask.update({
    where: { id: last.id },
    data: {
      output: writingJson({
        ...(last.output as object),
        receipt: {
          text: "当前正文审核后需修订。",
          clipQuestion: {
            episode: 1,
            sourceId: revised.revisionId,
            suggested: 15,
          },
          scriptReview: {
            state: "blocked",
            workspaceId: id,
            version: stopped.version,
          },
        },
      }),
    },
  });
  const calls = classify.mock.calls.length;
  await send({
    message: writingRequestMessages.use_script,
    writingRequest: accept,
  });
  const latest = await read();
  expect(classify.mock.calls.length).toBe(calls);
  expect(latest.turns.at(-1)?.receipt).toMatchObject({
    clipQuestion: { episode: 1, sourceId: revised.revisionId },
  });
  expect(latest.turns.at(-1)?.receipt?.scriptReview).toBeUndefined();
  const accepted = await state();
  const script = accepted.artifacts.find((a) => a.kind === "script")!;
  expect(script).toMatchObject({
    revisionId: revised.revisionId,
    text: revised.text,
    review: {
      status: "pass",
      editorialReviewer: { type: "human", name: "作者采用本版" },
    },
  });
  expect(accepted.budgetUsed).toBe(stopped.budgetUsed);
  expect(
    await prisma.writingReview.count({
      where: { revisionId: revised.revisionId },
    })
  ).toBe(2);
  await expect(
    prepareScreenplayStoryboard(userId, id, revised.unitKey, revised.revisionId)
  ).resolves.toBeTruthy();
  await expect(
    acceptWritingScript(userId, id, {
      revisionId: accept.revisionId!,
      reviewId: accept.reviewId,
      expectedVersion: stopped.version,
    })
  ).rejects.toThrow();
});

it.each(["点主按钮", "F-30 目标自动修", "F-58 说按你的来"])(
  "终审指出正文里的具体问题时，改正文、复审，再终审到完成（%s）",
  async (way) => {
    const goal = way.startsWith("F-30");
    const { userId, id, thread, state, read, send, revised, recheck, quote } =
      await reviseAfterScriptSupplement();
    const readings = () => {
      for (const excerpt of [quote, "你还愿意修吗？"])
        classify.mockResolvedValueOnce(
          JSON.stringify({
            conflict: "修表",
            answer: "姐姐请妹妹修表",
            quote: excerpt,
            fix: "",
          })
        );
    };
    classify.mockResolvedValueOnce(recheck("矛盾"));
    await runOneWritingJob(userId);
    classify.mockResolvedValueOnce(recheck("通过"));
    readings();
    await runOneWritingJob(userId);
    expect((await state()).activeJob?.action).toBe("final_review");
    const final = JSON.parse(recheck("有缺陷"));
    delete final.recheck;
    classify.mockResolvedValueOnce(JSON.stringify(final));
    await runOneWritingJob(userId);
    const stopped = await state();
    expect(stopped.activeJob).toBeNull();
    expect(stopped.finalReview?.status).toBe("needs_review");
    const notice = (await read()).writingNotice!;
    expect(notice.request).toBeUndefined();
    expect(notice.options?.[0]).toMatchObject({
      label: "自动修好并继续",
      request: { action: "fix", revisionId: revised.revisionId },
    });
    const tick = async () => {
      await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=checkpoint-'goal' WHERE "userId"<>${userId}`;
      await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=jsonb_set(checkpoint,'{goal,nextAt}','0') WHERE "userId"=${userId} AND checkpoint ? 'goal'`;
      await advanceGoal();
    };
    const repairs = async () =>
      (await read()).turns.filter((t) => t.id.startsWith("director-goal:"));
    if (goal) {
      const run = (await read()).run!;
      await startGoal(userId, run, { thread });
      // F-31 作者暂停时不替作者动手。
      await prisma.writingWorkspace.update({
        where: { id },
        data: { status: "paused" },
      });
      await tick();
      expect((await state()).activeJob).toBeNull();
      await prisma.writingWorkspace.update({
        where: { id },
        data: { status: "needs_review" },
      });
      await tick();
      await tick();
      expect(await repairs()).toHaveLength(1);
      expect((await repairs())[0].receipt?.text).toContain("只自动处理一次");
    } else if (way.startsWith("F-58")) {
      judge.mockResolvedValueOnce(
        JSON.stringify({
          mode: "execute",
          scope: "writing",
          doneWhen: "按审核意见改好并继续",
        })
      );
      classify.mockResolvedValueOnce(
        JSON.stringify({ intent: "continue_screenplay", confidence: 0.98 })
      );
      await send({ message: "按你的来吧" });
      const reply = (await read()).turns.at(-1)!.receipt!.text;
      expect(reply).not.toContain("请核对当前审核意见");
    } else
      await send({
        message: writingRequestMessages.fix,
        writingRequest: notice.options![0].request,
      });
    expect((await state()).activeJob).toMatchObject({
      action: "revise",
      artifactKind: "script",
    });
    const calls = classify.mock.calls.length;
    classify.mockResolvedValueOnce(
      JSON.stringify({
        ...revised.content,
        text: revised.text.replace("妹妹转动发条。", "妹妹接过表，转动发条。"),
      })
    );
    await runOneWritingJob(userId);
    expect(JSON.stringify(classify.mock.calls[calls])).toContain(
      "转发条前先接表"
    );
    const fixed = await state();
    const script = fixed.artifacts.find((a) => a.kind === "script")!;
    expect(script.text, fixed.error ?? "").toContain("妹妹接过表");
    expect(fixed.activeJob?.action).toBe("review");
    if (!goal) return;
    // 同一份正文再停下时交给作者，不再自动修。
    const stop = {
      code: "issues_left",
      stage: "script",
      at: new Date().toISOString(),
    };
    await prisma.$executeRaw`UPDATE "WritingJob" SET status='CANCELLED',snapshot=snapshot||jsonb_build_object('stop',${JSON.stringify(stop)}::jsonb) WHERE id=${fixed.activeJob!.id}`;
    await prisma.writingWorkspace.update({
      where: { id },
      data: { status: "needs_review" },
    });
    await tick();
    expect(await repairs()).toHaveLength(1);
    expect((await state()).activeJob).toBeNull();
  }
);

it.each(["具体问题", "说不清"] as const)(
  "自动修改次数用完后，%s 也有主按钮能继续到终审",
  async (kind) => {
    const { userId, state, read, send, revised, recheck, source } =
      await reviseAfterScriptSupplement();
    const concrete = kind === "具体问题";
    await prisma.writingRevision.update({
      where: { id: revised.revisionId },
      data: {
        inputManifest: writingJson({
          ...(source.inputManifest as Record<string, unknown>),
          automaticRevisionDepth: 3,
        }),
      },
    });
    classify.mockResolvedValueOnce(recheck(concrete ? "有缺陷" : "矛盾"));
    await runOneWritingJob(userId);
    if (!concrete) {
      // 旧版部署时已经用掉这一版的补评机会。
      const queued = await state();
      await prisma.writingJob.update({
        where: { id: queued.activeJob!.id },
        data: { status: "CANCELLED", createdAt: new Date(0) },
      });
      await prisma.writingWorkspace.update({
        where: { id: queued.id },
        data: { activeJobId: null, status: "needs_review" },
      });
    }
    const stopped = await state();
    expect(stopped.activeJob).toBeNull();
    const notice = (await read()).writingNotice!;
    if (!concrete) {
      // 没有具体要改的地方，意见只当提醒，一个按钮就能往下写。
      expect(notice.title).toContain("可以接着往下走");
      expect(notice.request).toMatchObject({ action: "resume" });
      await send({
        message: writingRequestMessages.resume,
        writingRequest: notice.request,
      });
      expect((await state()).activeJob).toMatchObject({
        action: "final_review",
      });
      return;
    }
    expect(notice.request).toBeUndefined();
    const [primary, second] = notice.options!;
    expect(primary.label).toBe("自动修好并继续");
    expect(second.label).toBe("就用这一版，去拆分镜");
    expect(notice.text).toContain("停在");
    expect(notice.text).toContain("怎么改：转发条前先接表");
    await send({
      message: writingRequestMessages[primary.request!.action],
      writingRequest: primary.request,
    });
    expect((await state()).activeJob).toMatchObject({
      action: "revise",
      artifactKind: "script",
      targetRevisionId: revised.revisionId,
    });
  }
);

it("A-201 补查没拿到能用的结果，意见留作提醒，自动接着做终审", async () => {
  const { userId, read, state, revisionId, text } =
    await startScriptReviewWithMissingQuotes(false);
  const { activeJob, budgetUsed } = await state();
  expect(activeJob).toMatchObject({ scriptSupplement: true });
  classify.mockResolvedValueOnce("");
  await runOneWritingJob(userId);
  const next = await state();
  expect(next.activeJob).toMatchObject({ action: "final_review", auto: true });
  expect(next.budgetUsed).toBe(budgetUsed + 1);
  expect(next.artifacts.find((a) => a.kind === "script")).toMatchObject({
    revisionId,
    text,
    review: { status: "pass" },
  });
  expect((await read()).writingNotice).toMatchObject({ running: true });
});

it.each(["plan", "outline", "beats"] as const)(
  "旧版 %s 回执恢复与修订原子提交，按本轮委托继续，不重审原稿",
  async (kind) => {
    const advice = "姐姐交表时先收回手";
    judge.mockResolvedValueOnce(
      JSON.stringify({
        mode: "execute",
        scope: "writing",
        doneWhen: "写完这集",
        revisionAdvice: advice,
      })
    );
    const { userId, id, thread, read, send, state, card } = await showBrief();
    await send({
      message: writingRequestMessages.confirm_brief,
      writingRequest: card,
    });
    await drain(userId, state, undefined, false, kind);
    const draft = await state();
    const jobId = draft.activeJob!.id;
    const target = draft.artifacts.find((a) => a.kind === kind)!;
    const revisionId = target.revisionId!;
    const quote = kind === "plan" ? "姐妹和好" : "妹妹转动发条";
    const evidence = { revisionId, episode: 1, quote };
    const response = JSON.stringify({
      protocol: 2,
      summary: "核对“旧表”交接",
      dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
        key,
        status: "PASS",
        score: 8,
        reason: "按当前原文核对",
        evidence: [evidence],
      })),
      issues: [
        {
          dimensionKey: "continuity",
          status: "FIX_REQUIRED",
          priority: "P1",
          message: "补交接",
          location: "第1集",
          episodes: [1],
          evidence: [evidence],
          why: "缺少交接",
          impact: "道具连续性",
          proposedChange: "补交接",
          crossEpisode: false,
          acceptance: "能看清旧表交接",
          comparison: { before: quote, after: "妹妹把表交给姐姐。" },
        },
      ],
      chains: [
        {
          subject: "旧表",
          kind: "prop",
          steps: [{ phase: "首次建立", summary: "修表", evidence }],
          openQuestion: "最后谁拿着？",
        },
      ],
      coveredEpisodes: [1],
    }).replace('}}],"openQuestion"', '}],"openQuestion"');
    classify.mockResolvedValueOnce('{"invalid":true}');
    expect(await runOneWritingJob(userId)).toBe(true);
    expect((await state()).jobs[0]).toMatchObject({
      id: jobId,
      status: "FAILED_CONTENT",
    });
    const before = await state();
    await prisma.writingAttempt.updateMany({
      where: { jobId },
      data: { response: { candidateText: response } },
    });
    const notice = (await read()).writingNotice!;
    expect(notice).toMatchObject({
      stage: kind === "plan" ? "plan" : "script",
      request: { action: "resume", jobId, revisionId },
    });
    expect((await read()).writingNotice).toEqual(notice);
    expect(notice.text).toContain("不占用文字额度");
    expect(notice.text).not.toContain("重新审核会");
    const command = notice.request!;
    const message = writingRequestMessages.resume;
    const baseVersion = await observationVersion(
      userId,
      await readCreationRun(userId, thread)
    );
    const op = {
      runId: thread,
      baseVersion,
      operation: { name: "continue_writing" as const },
    };
    expect(
      await callDirectorTool(userId, op, { recoveryJobId: jobId })
    ).toMatchObject({ status: "blocked" });
    await expect(
      callDirectorTool(userId, op, {
        executionGoal: true,
        recoveryJobId: "old",
      })
    ).rejects.toThrow(DirectorConflict);
    if (kind === "plan") {
      await send(
        {
          message,
          writingRequest: { ...command, version: command.version - 1 },
        },
        "failed"
      );
      await send(
        { message, writingRequest: { ...command, jobId: "old" } },
        "failed"
      );
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetLimit: before.budgetUsed + 1 },
      });
      expect((await read()).writingNotice?.request?.action).toBe(
        "recover_review"
      );
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetLimit: before.budgetLimit },
      });
      await prisma.writingArtifact.update({
        where: { id: target.id },
        data: { locked: true },
      });
      expect((await read()).writingNotice?.request).toBeUndefined();
      await prisma.writingArtifact.update({
        where: { id: target.id },
        data: { locked: false },
      });
    }
    expect((await state()).activeJob).toBeNull();
    expect(await prisma.writingReview.count({ where: { revisionId } })).toBe(0);
    if (kind === "beats") {
      expect(
        await callDirectorTool(userId, op, { executionGoal: true })
      ).toMatchObject({ status: "queued" });
    } else {
      const turn = await send({ message, writingRequest: command });
      await submitCreationTurn(userId, turn);
    }
    const restored = await state();
    expect(restored.budgetUsed).toBe(before.budgetUsed);
    expect(restored.activeJob).toMatchObject({
      action: "revise",
      artifactKind: kind,
      targetRevisionId: revisionId,
    });
    const next = await prisma.writingJob.findUniqueOrThrow({
      where: { id: restored.activeJob!.id },
    });
    expect(readWritingRevisionJob(next.snapshot).directorGuidance?.advice).toBe(
      advice
    );
    expect(await prisma.writingReview.count({ where: { revisionId } })).toBe(1);
    expect(await prisma.writingAttempt.count({ where: { jobId } })).toBe(1);
    expect(
      restored.artifacts.find((a) => a.kind === kind)?.review
    ).toMatchObject({
      status: "needs_review",
      sourceJobId: jobId,
      quality: { chains: [{ subject: "旧表" }] },
    });
    const steps = await drain(userId, state);
    expect(steps.slice(0, 2)).toEqual(["revise:" + kind, "review:" + kind]);
    expect(steps.at(-1)).toBe("final_review:plan");
  }
);

it("A-140 正文写成后上游过时、节拍改稿中断，继续后只复审正文和终审", async () => {
  const { userId, id, read, send, state, card } = await showBrief();
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: card,
  });
  await drain(userId, state);
  const done = await state();
  expect(done.status).toBe("completed");
  const find = (kind: string) => done.artifacts.find((a) => a.kind === kind)!;
  // 还原线上现场：规划改动后大纲、正文过时，节拍审过但有意见，改稿没有成功。
  await prisma.writingArtifact.updateMany({
    where: { id: { in: [find("outline").id, find("script").id] } },
    data: { stale: true },
  });
  const beats = find("beats");
  await prisma.writingReview.updateMany({
    where: { revisionId: beats.revisionId },
    data: {
      status: "needs_review",
      report: writingJson({
        ...beats.review,
        status: "needs_review",
        issues: [
          {
            severity: "warning",
            location: "第2节",
            message: "省去了数钱动作",
            evidence: "妹妹转动发条",
            proposedChange: "补回数钱动作",
          },
        ],
      }),
    },
  });
  await prisma.writingWorkspace.update({
    where: { id },
    data: { status: "needs_review", error: "节拍达到输出上限" },
  });
  const notice = (await read()).writingNotice!;
  expect(notice.request?.action).toBe("resume");
  await send({
    message: writingRequestMessages.resume,
    writingRequest: notice.request,
  });
  expect(await drain(userId, state)).toEqual([
    "review:script",
    "final_review:plan",
  ]);
  const final = await state();
  expect(final.status).toBe("completed");
  expect(final.artifacts.find((a) => a.kind === "script")?.text).toBe(
    find("script").text
  );
  expect(final.budgetUsed).toBe(done.budgetUsed);
});

it.each(["第二次正常", "两次都截断", "额度不够重试"] as const)(
  "A-142 A-143 节拍改稿成功后两稿比较被截断 · %s，改稿不丢也不误报",
  async (mode) => {
    judge.mockResolvedValueOnce(
      JSON.stringify({
        mode: "execute",
        scope: "writing",
        doneWhen: "写完这集",
        revisionAdvice: "交还旧表时要能看出姐妹各自的动机",
      })
    );
    const { userId, id, send, state, card } = await showBrief();
    await send({
      message: writingRequestMessages.confirm_brief,
      writingRequest: card,
    });
    await drain(userId, state, undefined, false, "beats");
    const draft = (await state()).artifacts.find((a) => a.kind === "beats")!;
    const job = (await claimWritingJob(userId))!;
    const kept = "姐姐拿起旧表";
    const quote = "妹妹转动发条";
    await commitWritingResult(job.id, job.leaseToken!, job.fence, {
      text: draft.text,
      content: draft.content,
      review: {
        status: "needs_review",
        summary: "动作缺少依据",
        dimensions: [
          {
            key: "character",
            label: "人物塑造",
            status: "PASS",
            score: 9,
            reason: "动作可见",
            evidence: [kept],
          },
        ],
        issues: [
          {
            dimensionKey: "causality",
            status: "INSUFFICIENT_EVIDENCE",
            severity: "suggestion",
            priority: "P1",
            location: "第1集",
            message: "缺少动机",
            proposedChange: "补一个前置动作",
            episodes: [1],
            acceptance: "看得出原因",
            why: "缺少铺垫",
            evidence: quote,
            citations: [{ revisionId: draft.revisionId, episode: 1, quote }],
          },
        ],
        contentHash: draft.contentHash,
        dependenciesHash: job.dependenciesHash,
        model: "local-test",
        createdAt: new Date().toISOString(),
        readManifest: [
          { id: draft.revisionId, hash: draft.contentHash, scope: "full" },
        ],
        quality: {
          protocol: 2,
          revisionId: draft.revisionId,
          version: 1,
          coveredEpisodes: [1],
          chains: [],
          counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
          keyIssueIds: [],
          repairOrder: [],
          nextStage: "repair_required",
        },
      },
    });
    const before = await state();
    const revise = before.activeJob!;
    expect(revise).toMatchObject({ action: "revise", artifactKind: "beats" });
    if (mode === "额度不够重试")
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetLimit: before.budgetUsed + 4 },
      });
    const beats = {
      unitKey: revise.unitKey,
      title: "修表",
      estimatedSeconds: 30,
      beats: ["姐姐把表放上柜台。", "妹妹转动发条。", "姐姐接过走动的表。"].map(
        (action, i) => ({
          id: "b" + i,
          location: "店内",
          action,
          change: action,
          eventIds: [],
          characterIds: [],
          props: [],
          dialogueIntent: "",
          durationSec: 10,
        })
      ),
    };
    const cut = new TruncatedOutputError({
      finishReason: "length",
      requestedMaxTokens: 8000,
      partialContent: "",
    });
    const caps: number[] = [];
    const vote = (options: { maxTokens: number }, answer: () => string) => {
      caps.push(options.maxTokens);
      return Promise.resolve().then(answer);
    };
    classify.mockReset();
    classify.mockResolvedValueOnce(JSON.stringify(beats));
    classify.mockImplementationOnce((_m, options) =>
      vote(options, () => {
        throw cut;
      })
    );
    if (mode !== "额度不够重试")
      classify.mockImplementationOnce((_m, options) =>
        vote(options, () => {
          if (mode === "两次都截断") throw cut;
          return JSON.stringify({
            winner: "B",
            quoteA: quote,
            quoteB: "姐姐接过走动的表",
            reason: "补上了动机",
          });
        })
      );
    if (mode === "第二次正常")
      classify.mockImplementationOnce((_m, options) =>
        vote(options, () =>
          JSON.stringify({
            winner: "A",
            quoteA: "姐姐接过走动的表",
            quoteB: quote,
            reason: "补上了动机",
          })
        )
      );
    expect(await runOneWritingJob(userId)).toBe(true);
    const after = await state();
    const row = await prisma.writingJob.findUniqueOrThrow({
      where: { id: revise.id },
      include: { attempts: { orderBy: { number: "asc" } } },
    });
    expect(row.status).toBe("SUCCEEDED");
    expect(row.error).toBeNull();
    expect(after.error ?? "").not.toContain("达到输出上限");
    expect(row.attempts.every((a) => a.status === "RESPONSE_SAVED")).toBe(true);
    const saved = after.artifacts.find((a) => a.kind === "beats")!;
    if (mode === "第二次正常") {
      expect(caps).toEqual([8000, 16000, 16000]);
      expect(row.attempts.map((a) => a.errorCode)).toEqual([
        null,
        "OUTPUT_TRUNCATED",
        null,
        null,
      ]);
      expect(saved.text).toContain("姐姐接过走动的表");
      expect(after.activeJob).toMatchObject({
        action: "review",
        artifactKind: "beats",
      });
      return;
    }
    expect(caps).toEqual(mode === "两次都截断" ? [8000, 16000] : [8000]);
    expect(row.attempts).toHaveLength(mode === "两次都截断" ? 3 : 2);
    expect(saved.revisionId).toBe(draft.revisionId);
    expect(saved.text).toBe(draft.text);
    // 改稿留在历史里并记下原因，原稿不用作者挑就接着写正文。
    expect(saved.candidate).toBeUndefined();
    const held = await prisma.writingRevision.findUniqueOrThrow({
      where: { id: row.resultRevisionId! },
    });
    expect(held.text).toContain("姐姐接过走动的表");
    expect(JSON.stringify(held.inputManifest)).toContain(
      "两稿比较的结果不完整"
    );
    expect(after.activeJob).toMatchObject({
      action: "script",
      artifactKind: "script",
    });
  }
);

describe("A-184 A-185 A-186 改稿比不出更好", () => {
  const hold = "两次比较未能确认改稿更好，已保留原稿。可打开历史核对改动。";
  async function reviewAt(
    kind: "plan" | "outline" | "beats" | "script",
    crossEpisode = false,
    legacy = false
  ) {
    const c = await showBrief(crossEpisode ? 2 : 1);
    const { userId, state } = c;
    await c.send({
      message: writingRequestMessages.confirm_brief,
      writingRequest: c.card,
    });
    await drain(
      userId,
      state,
      undefined,
      false,
      kind === "script" ? true : kind
    );
    const draft = (await state()).artifacts.find((a) => a.kind === kind)!;
    const job = (await claimWritingJob(userId))!;
    // 旧版会话当时没有自动续写标记。用相同报告复现尚未排队的旧稿。
    if (legacy)
      await prisma.writingJob.update({
        where: { id: job.id },
        data: {
          snapshot: {
            ...(job.snapshot as Record<string, string>),
            directorContinuation: false,
          },
        },
      });
    const quote = kind === "plan" ? "姐妹和好" : "妹妹转动发条";
    const issue = {
      dimensionKey: crossEpisode ? "continuity" : "causality",
      crossEpisode,
      status: "INSUFFICIENT_EVIDENCE" as const,
      severity: "suggestion" as const,
      priority: "P1" as const,
      location: "第1集交接",
      message: "接受旧表缺少动机",
      proposedChange: crossEpisode ? "让姐姐把表递给妹妹" : "补一个前置动作",
      episodes: crossEpisode ? [1, 2] : [1],
      ...(crossEpisode &&
        (legacy
          ? {
              comparison: {
                before: quote,
                after: "姐姐递过旧表，妹妹转动发条",
              },
            }
          : { repairEpisodes: [1] })),
      acceptance: "可以看出原因",
      why: "缺少铺垫",
      evidence: quote,
      citations: [{ revisionId: draft.revisionId, episode: 1, quote }],
    };
    await commitWritingResult(job.id, job.leaseToken!, job.fence, {
      text: draft.text,
      content: draft.content,
      review: {
        status: "needs_review",
        summary: "仍有待修的因果转折",
        dimensions: [],
        issues: [issue],
        contentHash: draft.contentHash,
        dependenciesHash: job.dependenciesHash,
        model: "local-test",
        createdAt: new Date().toISOString(),
        readManifest: [
          { id: draft.revisionId, hash: draft.contentHash, scope: "full" },
        ],
        quality: {
          protocol: 2,
          revisionId: draft.revisionId,
          version: 1,
          coveredEpisodes: [1],
          chains: [],
          counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
          keyIssueIds: [],
          repairOrder: [],
          nextStage: "repair_required",
        },
      },
    });
    return { ...c, draft };
  }

  it.each(["自动", "点击", "口语"])(
    "跨集缺证只改本集并独立复审，随后接着写正文（%s）",
    async (way) => {
      const { userId, state, read, send, thread, draft } = await reviewAt(
        "beats",
        true,
        way !== "自动"
      );
      const before = await state();
      expect(before.units).toHaveLength(2);
      const report = before.artifacts.find((a) => a.id === draft.id)!.review!;
      const message =
        "按意见把交接补上，姐姐说‘你来上弦’，把表放进妹妹手里。再接着写完。";
      if (way !== "自动") {
        const view = await read();
        const request = view.writingNotice?.options?.[0]?.request;
        expect(before.activeJob).toBeNull();
        expect(request).toMatchObject({
          action: "fix",
          revisionId: draft.revisionId,
        });
        expect(
          await pausedWritingRepair(userId, view.run!, {
            ...before,
            status: "paused",
          })
        ).toBeUndefined();
        expect(
          await writingContinuation(userId, view.run!, before, { thread })
        ).toBeTypeOf("function");
        expect(
          await writingContinuation(
            userId,
            view.run!,
            before,
            { thread },
            { instruction: "只改第二集", advice: "补上交接" },
            2
          )
        ).toBeUndefined();
        await expect(
          startWritingJob(userId, before.id, {
            action: "revise",
            artifactKind: "beats",
            unitKey: draft.unitKey,
            expectedVersion: before.version,
            auto: true,
            directorContinuation: true,
            revisionInstruction: "改写全剧",
            idempotencyKey: "wrong-instruction",
          })
        ).rejects.toThrow("本集修改建议已变化");
        expect((await state()).budgetUsed).toBe(before.budgetUsed);
        if (way === "点击") {
          await send({
            message: writingRequestMessages.fix,
            writingRequest: request,
          });
        } else {
          judge.mockResolvedValueOnce(
            JSON.stringify({
              mode: "execute",
              scope: "writing",
              episode: 1,
              revisionAdvice: "补上姐姐递表的动作",
              doneWhen: "改好节拍再写完",
            })
          );
          classify.mockResolvedValueOnce(
            JSON.stringify({ intent: "continue_screenplay", confidence: 0.99 })
          );
          await send({ message });
        }
      } else {
        expect(before.activeJob).toMatchObject({
          action: "revise",
          targetRevisionId: draft.revisionId,
        });
      }
      const job = (await claimWritingJob(userId))!;
      expect(job).toMatchObject({
        action: "revise",
        artifactKind: "beats",
        unitKey: draft.unitKey,
        targetRevisionId: draft.revisionId,
      });
      const info = readWritingRevisionJob(job.snapshot);
      expect(info.directorDraftRepair).toBe("revise");
      if (way === "口语")
        expect(info.directorGuidance?.instruction).toBe(message);
      expect(job.snapshot).toMatchObject({ baseReviewId: report.id });
      const context = await buildWritingGenerationContext(
        prisma,
        userId,
        before.id,
        "revise",
        "beats",
        draft.unitKey
      );
      context.directorDraftRepair = info.directorDraftRepair;
      context.directorGuidance = info.directorGuidance;
      const prepared = preflightWritingGeneration(context);
      expect(prepared.built.payload.revisionIssues).toMatchObject([
        {
          matched: ["妹妹转动发条"],
          actionable: true,
          proposedChange: "让姐姐把表递给妹妹",
          acceptance: "可以看出原因",
        },
      ]);
      if (way === "口语")
        expect(prepared.built.payload.directorGuidance?.instruction).toBe(
          message
        );
      await commitWritingResult(job.id, job.leaseToken!, job.fence, {
        text: draft.text.replace("妹妹转动发条", "姐姐递过旧表，妹妹转动发条"),
        content: { ...draft.content, action: "姐姐递过旧表，妹妹转动发条" },
      });
      const after = await state();
      const saved = after.artifacts.find((a) => a.id === draft.id)!;
      expect(saved.revisionId).not.toBe(draft.revisionId);
      expect(saved.text).toContain("姐姐递过旧表");
      expect(after.activeJob).toMatchObject({
        action: "review",
        targetRevisionId: saved.revisionId,
      });
      expect(
        await prisma.writingReview.count({
          where: { id: report.id, revisionId: draft.revisionId },
        })
      ).toBe(1);
      await drain(userId, state, undefined, false, "beforeScript");
      const continued = await state();
      expect(continued.activeJob).toMatchObject({
        action: "script",
        unitKey: draft.unitKey,
      });
      expect(
        continued.artifacts.some(
          (a) => a.kind === "beats" && a.unitKey === "episode-2"
        )
      ).toBe(false);
    }
  );

  async function heldAt(
    kind: "plan" | "outline" | "beats" | "script",
    crossEpisode = false
  ) {
    const c = await reviewAt(kind, crossEpisode);
    const { userId, draft } = c;
    const revise = (await claimWritingJob(userId))!;
    expect(revise).toMatchObject({ action: "revise", artifactKind: kind });
    const commit = () =>
      commitWritingResult(revise.id, revise.leaseToken!, revise.fence, {
        text: draft.text + "\n改稿",
        content: draft.content,
        comparison: { votes: [], hold },
      });
    return { ...c, draft, revise, commit };
  }

  it("跨集断点比稿没有改善时原稿不放行，旧会话不重复修同一个问题", async () => {
    const { draft, state, read, commit } = await heldAt("beats", true);
    await commit();
    const after = await state();
    expect(after.activeJob).toBeNull();
    expect(after.artifacts.find((a) => a.id === draft.id)).toMatchObject({
      revisionId: draft.revisionId,
      automaticRevisionFailed: true,
      review: { status: "needs_review" },
    });
    const notice = (await read()).writingNotice;
    expect(notice?.options?.some((o) => o.request)).toBe(false);
  });

  it.each(["plan", "outline", "beats", "script"] as const)(
    "%s 用原稿接着写完，不让作者挑稿",
    async (kind) => {
      const { userId, id, read, state, draft, revise, commit } =
        await heldAt(kind);
      await commit();
      const after = await state();
      const saved = after.artifacts.find((a) => a.kind === kind)!;
      expect(saved).toMatchObject({
        revisionId: draft.revisionId,
        text: draft.text,
        candidate: undefined,
        review: {
          status: "pass",
          editorialReviewer: { name: "导演 · 保留原稿" },
          issues: [{ severity: "suggestion", message: "接受旧表缺少动机" }],
        },
      });
      expect(after.status).toBe("running");
      expect(after.activeJob).toMatchObject({
        artifactKind: {
          plan: "outline",
          outline: "beats",
          beats: "script",
          script: "plan",
        }[kind],
      });
      expect(
        await prisma.writingJob.findUniqueOrThrow({ where: { id: revise.id } })
      ).toMatchObject({ status: "SUCCEEDED", error: null });
      const steps = await drain(userId, state);
      expect(steps).not.toContain("revise:" + kind);
      expect(steps.at(-1)).toBe("final_review:plan");
      expect((await state()).status).toBe("completed");
      const notice = JSON.stringify((await read()).writingNotice ?? {});
      expect(notice).not.toMatch(/待核对候选|挑选/u);
      const { revisions } = await readWritingHistory(userId, id, {
        artifactId: draft.id,
        limit: 10,
      });
      expect(revisions.find((r) => r.text.endsWith("改稿"))).toMatchObject({
        candidate: false,
        held: true,
        isCurrent: false,
      });
    }
  );

  it("剩下的意见要作者决定时照旧停下，原因不写成挑稿", async () => {
    const { state, draft, commit } = await heldAt("outline");
    const review = (await state()).artifacts.find(
      (a) => a.kind === "outline"
    )!.review!;
    await prisma.writingReview.update({
      where: { id: review.id! },
      data: {
        report: writingJson({
          ...review,
          issues: review.issues.map((i) => ({
            ...i,
            severity: "warning",
            repair: "author",
          })),
        }),
      },
    });
    await commit();
    const after = await state();
    expect(after.activeJob).toBeNull();
    expect(after.status).toBe("needs_review");
    expect(after.jobs[0].stop?.code).toBe("author_decision");
    expect(after.artifacts.find((a) => a.kind === "outline")).toMatchObject({
      revisionId: draft.revisionId,
      review: { status: "needs_review" },
    });
  });

  it("以前已经停在挑稿的作品，打开后直接给出继续，点一次能写完", async () => {
    const { userId, id, read, send, state, revise, commit } =
      await heldAt("outline");
    const before = await state();
    const reviewId = before.artifacts.find((a) => a.kind === "outline")!.review!
      .id;
    await commit();
    // 还原修复前的数据：没有保留原稿的记录，任务记为冲突，工作区暂停。
    await prisma.writingJob.deleteMany({
      where: { workspaceId: id, status: "QUEUED" },
    });
    const outline = (await state()).artifacts.find(
      (a) => a.kind === "outline"
    )!;
    await prisma.writingReview.deleteMany({
      where: { revisionId: outline.revisionId, id: { not: reviewId } },
    });
    await prisma.writingJob.update({
      where: { id: revise.id },
      data: {
        status: "CONFLICT",
        error: hold,
        snapshot: writingJson({
          ...(revise.snapshot as Record<string, unknown>),
          stop: {
            code: "candidate",
            stage: "outline",
            at: new Date().toISOString(),
          },
        }),
      },
    });
    await prisma.writingWorkspace.update({
      where: { id },
      data: { status: "paused", activeJobId: null, error: hold },
    });
    const notice = (await read()).writingNotice!;
    expect(JSON.stringify(notice)).not.toMatch(/待核对候选|挑选/u);
    const request = notice.options![0].request!;
    await send({
      message: writingRequestMessages[request.action],
      writingRequest: request,
    });
    await drain(userId, state);
    expect((await state()).status).toBe("completed");
  });
});

it.each(["plan", "outline", "beats", "script"] as const)(
  "导演补写 %s 的虚构因果缺口，原稿审核有部分引文失配仍按本版可定位引文续修",
  async (kind) => {
    const advice = "交还旧表时要能看出姐妹各自的动机";
    judge.mockResolvedValueOnce(
      JSON.stringify({
        mode: "execute",
        scope: "writing",
        doneWhen: "写完这集",
        revisionAdvice: advice,
      })
    );
    const { userId, id, read, send, state, card } = await showBrief();
    await send({
      message: writingRequestMessages.confirm_brief,
      writingRequest: card,
    });
    const stop = kind === "script" ? true : kind;
    await drain(userId, state, undefined, false, stop);
    const before = await state();
    const draft = before.artifacts.find((a) => a.kind === kind)!;
    const job = (await claimWritingJob(userId))!;
    const quote = kind === "plan" ? "姐妹和好" : "妹妹转动发条";
    const issue = {
      dimensionKey: "causality",
      status: "INSUFFICIENT_EVIDENCE" as const,
      severity: "suggestion" as const,
      priority: "P1" as const,
      location: "第1集交接",
      message: "接受旧表缺少动机",
      proposedChange: "补一个前置动作",
      episodes: [1],
      acceptance: "可以看出原因",
      why: "缺少铺垫",
      evidence: quote,
      citations: [{ revisionId: draft.revisionId, episode: 1, quote }],
    };
    const review = {
      status: "needs_review" as const,
      summary: "仍有待修的因果转折",
      dimensions: [],
      issues: [
        issue,
        {
          ...issue,
          status: "VERIFY_REQUIRED" as const,
          dimensionKey: "finance",
          priority: "P2" as const,
          message: "表的实际价值待核实",
        },
      ],
      contentHash: draft.contentHash,
      dependenciesHash: job.dependenciesHash,
      model: "local-test",
      createdAt: new Date().toISOString(),
      readManifest: [
        {
          id: draft.revisionId,
          hash: draft.contentHash,
          scope: "full" as const,
        },
      ],
      quality: {
        protocol: 2 as const,
        revisionId: draft.revisionId,
        version: 1,
        coveredEpisodes: [1],
        chains: [],
        counts: { P0: 0, P1: 1, P2: 1, P3: 0 },
        keyIssueIds: [],
        repairOrder: [],
        nextStage: "repair_required" as const,
      },
    };
    // 模拟升级前复审已完成却没有入队的会话。只调整隔离库的预算以重现暂停。
    if (kind === "plan")
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetLimit: 2, budgetUsed: 1 },
      });
    const result = { text: draft.text, content: draft.content, review };
    await commitWritingResult(job.id, job.leaseToken!, job.fence, result);
    await commitWritingResult(job.id, job.leaseToken!, job.fence, result);
    if (kind === "plan") {
      expect((await state()).activeJob).toBeNull();
      const limited = (await read()).writingNotice;
      expect(limited?.request).toBeUndefined();
      expect(limited?.text).toContain("共需 2 次文字调用");
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetLimit: before.budgetLimit, budgetUsed: 0 },
      });
      const notice = (await read()).writingNotice!;
      expect(notice.request).toMatchObject({
        action: "resume",
        revisionId: draft.revisionId,
        jobId: job.id,
        reviewId: (await state()).artifacts.find((a) => a.kind === kind)!
          .review!.id,
      });
      expect(notice.issues?.[0].label).toBe("按已定方向修订");
      const message = writingRequestMessages.resume;
      await send(
        { message, writingRequest: { ...notice.request!, reviewId: "old" } },
        "failed"
      );
      expect((await state()).activeJob).toBeNull();
      await send({ message, writingRequest: notice.request });
    }
    const revised = await state();
    expect(revised.activeJob).toMatchObject({
      action: "revise",
      artifactKind: kind,
      targetRevisionId: draft.revisionId,
    });
    const next = await prisma.writingJob.findUniqueOrThrow({
      where: { id: revised.activeJob!.id },
    });
    expect(readWritingRevisionJob(next.snapshot).directorGuidance?.advice).toBe(
      advice
    );
    expect(
      await prisma.writingJob.count({
        where: { userId, action: "revise", artifactKind: kind },
      })
    ).toBe(1);
    expect(readWritingRevisionJob(next.snapshot).directorDraftRepair).toBe(
      "revise"
    );
    const info = readWritingRevisionJob(next.snapshot);
    const context = await buildWritingGenerationContext(
      prisma,
      userId,
      id,
      "revise",
      kind,
      next.unitKey
    );
    context.directorGuidance = info.directorGuidance;
    context.directorDraftRepair = info.directorDraftRepair;
    const prepared = preflightWritingGeneration(context);
    expect(prepared.built.payload.revisionIssues).toMatchObject([
      { dimensionKey: "causality", matched: [quote], actionable: true },
    ]);
    if (kind === "beats") {
      // 模拟改稿后的完整复审。节奏留给读演，缺引文的空维度随稿进入正文。
      const edit = (await claimWritingJob(userId))!;
      const actions = [
        "姐姐取出旧表。",
        "妹妹转动发条。",
        "妹妹把走动的表还给姐姐。",
      ];
      const text = actions.join("\n");
      await commitWritingResult(edit.id, edit.leaseToken!, edit.fence, {
        text,
        content: {
          unitKey: edit.unitKey,
          title: "修表",
          estimatedSeconds: 30,
          beats: actions.map((action, i) => ({
            id: "b" + i,
            location: "店内",
            action,
            change: action,
            eventIds: [],
            characterIds: [],
            props: [],
            dialogueIntent: "",
            durationSec: 10,
          })),
        },
      });
      const check = (await claimWritingJob(userId))!;
      const latest = (await state()).artifacts.find((a) => a.kind === kind)!;
      expect(check.targetRevisionId).toBe(latest.revisionId);
      expect(latest.revisionId).not.toBe(draft.revisionId);
      const verification = ["rhythm", "production", "finance"];
      const gaps = ["completeness", "continuity", "facts"];
      const response = {
        content: latest.content,
        text,
        review: {
          ...review,
          status: "unknown" as const,
          summary: "主线收束，读演时核对时长。",
          contentHash: latest.contentHash,
          dependenciesHash: check.dependenciesHash,
          createdAt: new Date().toISOString(),
          readManifest: [
            {
              id: latest.revisionId,
              hash: latest.contentHash,
              scope: "full" as const,
            },
          ],
          dimensions: STORY_DOCTOR_DIMENSIONS.map(([key, label]) => ({
            key,
            label,
            score: null,
            status: gaps.includes(key)
              ? ("INSUFFICIENT_EVIDENCE" as const)
              : verification.includes(key)
                ? ("VERIFY_REQUIRED" as const)
                : ("PASS" as const),
            reason: gaps.includes(key)
              ? "缺少该维度可定位的当前原文或结构化审核结论，请复审核对。"
              : "见本版原句",
            evidence: gaps.includes(key) ? [] : actions,
            ...(key === "completeness" && { unlocatedPass: true }),
          })),
          issues: verification.map((dimensionKey, i) => ({
            dimensionKey,
            status: "VERIFY_REQUIRED" as const,
            severity: "suggestion" as const,
            priority: "P1" as const,
            followUp: (["readthrough", "production", undefined] as const)[i],
            message: "待核对" + dimensionKey,
            location: "钟表店",
            evidence: actions[i],
            proposedChange: ["读演时核对停顿", "核对手位", "不补价格"][i],
            episodes: [1],
          })),
          quality: {
            ...review.quality,
            revisionId: latest.revisionId,
            version: latest.revisionNumber!,
            nextStage: "evidence_required" as const,
            counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
          },
        },
      };
      await commitWritingResult(
        check.id,
        check.leaseToken!,
        check.fence,
        response
      );
      await commitWritingResult(
        check.id,
        check.leaseToken!,
        check.fence,
        response
      );
      expect((await state()).activeJob).toMatchObject({
        action: "script",
        unitKey: edit.unitKey,
      });
      expect(
        await prisma.writingJob.count({ where: { userId, action: "script" } })
      ).toBe(1);
      const ctx = await buildWritingGenerationContext(
        prisma,
        userId,
        id,
        "script",
        "script",
        edit.unitKey
      );
      const carried =
        preflightWritingGeneration(ctx).built.payload.carryForward;
      expect(carried?.map((item) => item.dimensionKey)).toEqual([
        ...verification,
        ...gaps,
      ]);
      const scriptJob = await prisma.writingJob.findFirstOrThrow({
        where: { userId, action: "script" },
      });
      expect(
        readWritingRevisionJob(scriptJob.snapshot).directorGuidance?.advice
      ).toBe(advice);
      const rest = await drain(userId, state);
      expect(rest).toEqual([
        "script:script",
        "review:script",
        "final_review:plan",
      ]);
      expect(
        (await state()).artifacts.find((a) => a.kind === "beats")?.review
          ?.status
      ).toBe("unknown");
      return;
    }
    if (kind === "outline") {
      // 连续两轮后只允许从上一层重写一次。每次必须使用本次的新版引文和报告。
      for (let round = 1; round <= 3; round++) {
        const step = (await claimWritingJob(userId))!;
        expect(readWritingRevisionJob(step.snapshot).directorDraftRepair).toBe(
          round === 3 ? "rewrite" : "revise"
        );
        const text = quote + "，第" + round + "次抬头。";
        await commitWritingResult(step.id, step.leaseToken!, step.fence, {
          text,
          content: { title: text },
        });
        const check = (await claimWritingJob(userId))!;
        const changed = (await state()).artifacts.find((a) => a.kind === kind)!;
        expect(check.targetRevisionId).toBe(changed.revisionId);
        expect(changed.automaticRevisionDepth).toBe(round);
        const current = {
          ...review,
          createdAt: new Date().toISOString(),
          contentHash: changed.contentHash,
          readManifest: [
            {
              id: changed.revisionId,
              hash: changed.contentHash,
              scope: "full" as const,
            },
          ],
          issues: [
            {
              ...issue,
              citations: [
                { revisionId: changed.revisionId, episode: 1, quote },
              ],
            },
          ],
          quality: {
            ...review.quality,
            revisionId: changed.revisionId,
            version: round + 1,
          },
        };
        await commitWritingResult(check.id, check.leaseToken!, check.fence, {
          text,
          content: { title: text },
          review: current,
        });
      }
      expect((await state()).activeJob).toBeNull();
      expect((await read()).writingNotice?.title).toContain("重写后");
      expect((await read()).writingNotice?.request).toBeUndefined();
      return;
    }
    const steps = await drain(userId, state);
    expect(steps.slice(0, 2)).toEqual(["revise:" + kind, "review:" + kind]);
    expect(steps.at(-1)).toBe("final_review:plan");
  }
);

it.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
] as const)(
  "待核事项随规划进入大纲，无需再审原稿，旧会话恢复 %s，保留待核结论 %s",
  async (paused, carry) => {
    const { userId, id, read, send, state, card } = await showBrief();
    await send({
      message: writingRequestMessages.confirm_brief,
      writingRequest: card,
    });
    await drain(userId, state, undefined, false, "beforePlan");
    const writing = (await claimWritingJob(userId))!;
    const key = "episode-1";
    const units = [
      {
        key,
        unitType: "episode" as const,
        order: 1,
        title: "旧表",
        parentKey: "p",
        summary: "姐妹修好旧表后归还。",
      },
    ];
    const quotes = ["姐姐取出旧表。", "妹妹转动发条。", "姐妹把表交还父亲。"];
    const content = {
      title: "旧表",
      units,
      ending: quotes[2],
      parts: [
        {
          id: "p",
          title: "交还旧表",
          start: 1,
          end: 1,
          goal: "按承诺把修好的旧表送回父亲手中",
        },
      ],
      storylines: [
        {
          id: "s",
          kind: "main",
          title: "旧表",
          start: quotes[0],
          turns: [quotes[1]],
          ending: quotes[2],
          unitKeys: [key],
          eventIds: ["a", "b", "c"],
        },
      ],
      relationships: [],
      threads: [],
      events: quotes.map((action, i) => ({
        id: "abc"[i],
        unitKey: key,
        causedByEventIds: i ? ["abc"[i - 1]] : [],
        action,
        actorId: "sister",
        object: "旧表",
        outcome: action,
        characterIds: ["sister"],
        props: ["表"],
        evidence: action,
      })),
    };
    const text = JSON.stringify(content);
    await commitWritingResult(writing.id, writing.leaseToken!, writing.fence, {
      text,
      content,
      units,
    });
    const draft = await state();
    const plan = draft.artifacts.find((a) => a.kind === "plan")!;
    const job = (await claimWritingJob(userId))!;
    const revisionId = plan.revisionId;
    const followUps = ["finance", "rhythm", "production"];
    const review = {
      status: "unknown" as const,
      summary: "主线已闭合，现实资料待核实。",
      issues: followUps.map((dimensionKey, i) => ({
        severity: "suggestion" as const,
        status: "VERIFY_REQUIRED" as const,
        priority: "P2" as const,
        dimensionKey,
        location: "旧表交接",
        message: ["旧表价值未确认", "时长待核", "画面待核"][i],
        proposedChange: ["不虚构旧表价格", "读演确认时长", "制作时确认画面"][i],
        evidence: quotes[i],
        citations: [{ revisionId, quote: quotes[i] }],
        episodes: [1],
        followUp: ([undefined, "readthrough", "production"] as const)[i],
      })),
      dimensions: STORY_DOCTOR_DIMENSIONS.map(([key, label]) => ({
        key,
        label,
        status:
          key === "completeness"
            ? ("INSUFFICIENT_EVIDENCE" as const)
            : followUps.includes(key)
              ? ("VERIFY_REQUIRED" as const)
              : ("PASS" as const),
        evidence: key === "completeness" ? [] : quotes,
        score: null,
        reason:
          key === "completeness"
            ? "缺少该维度可定位的当前原文或结构化审核结论，请复审核对。"
            : "原文可定位",
      })),
      contentHash: plan.contentHash,
      dependenciesHash: job.dependenciesHash,
      model: "local-test",
      createdAt: new Date().toISOString(),
      readManifest: [
        { id: revisionId, hash: plan.contentHash, scope: "full" as const },
      ],
      quality: {
        protocol: 2 as const,
        revisionId,
        version: 1,
        coveredEpisodes: [1],
        chains: [],
        counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
        keyIssueIds: [],
        repairOrder: [],
        nextStage: "evidence_required" as const,
      },
    };
    const current = {
      ...plan,
      review: { ...review, id: "latest", action: "review" as const },
    };
    expect(directorStructureEvidence(current, [1])).toEqual(quotes);
    const broken = {
      ...content,
      events: content.events.map((e, i) =>
        i === 2 ? { ...e, causedByEventIds: [] } : e
      ),
    };
    expect(
      directorStructureEvidence(
        { ...current, content: broken, text: JSON.stringify(broken) },
        [1]
      )
    ).toBeUndefined();
    expect(
      directorStructureEvidence({ ...current, locked: true }, [1])
    ).toBeUndefined();
    expect(directorStructureEvidence(current, [1, 2])).toBeUndefined();
    for (const patch of [
      { readManifest: [] },
      { summary: "修复后仍缺必要复审依据。" },
      { issues: [{ ...review.issues[0], repair: "author" as const }] },
      { issues: [{ ...review.issues[0], status: "FIX_REQUIRED" as const }] },
      { issues: [{ ...review.issues[0], priority: "P1" as const }] },
      {
        dimensions: review.dimensions.map((d) => ({
          ...d,
          unlocatedPass: false,
        })),
      },
      { dimensions: review.dimensions.filter((d) => d.key !== "causality") },
      { dependenciesHash: "old" },
    ]) {
      expect(
        directorStructureEvidence(
          { ...current, review: { ...current.review, ...patch } },
          [1]
        )
      ).toBeUndefined();
    }
    const reviewCtx = await buildWritingGenerationContext(
      prisma,
      userId,
      id,
      "review",
      "plan",
      "global"
    );
    const raw = {
      protocol: 2,
      summary: "主线已闭合",
      coveredEpisodes: [1],
      chains: [],
      issues: [],
      dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
        key,
        status: "PASS",
        reason: "主线转折完整",
        score: 8,
        evidence: [
          {
            revisionId,
            episode: 1,
            quote:
              key === "completeness" ? "独立的规划阶段目标" : "姐姐取出旧表。",
          },
        ],
      })),
    };
    const unlocated = readWritingReviewResponse(
      JSON.stringify(raw),
      reviewCtx,
      "mock"
    ).review!;
    expect(unlocated.status, JSON.stringify(unlocated.issues)).toBe("unknown");
    expect(
      directorStructureEvidence(
        { ...plan, review: { ...unlocated, id: "new", action: "review" } },
        [1]
      )
    ).toEqual(quotes);
    const globalQuote = content.parts[0].goal;
    raw.dimensions[0].evidence[0].quote = globalQuote;
    expect(
      readWritingReviewResponse(JSON.stringify(raw), reviewCtx, "mock").review
        ?.status
    ).toBe("pass");
    // 另有空维度时只能带入下一阶段，不能写入一份通过报告。
    if (carry) {
      const empty = review.dimensions.find((d) => d.key === "continuity")!;
      empty.status = "INSUFFICIENT_EVIDENCE";
      empty.reason = "缺少该维度可定位的当前原文或结构化审核结论，请复审核对。";
      empty.evidence = [];
      expect(directorStructureEvidence(current, [1])).toBeUndefined();
    }
    if (paused)
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetUsed: draft.budgetLimit },
      });
    const result = { text, content, review };
    await commitWritingResult(job.id, job.leaseToken!, job.fence, result);
    await commitWritingResult(job.id, job.leaseToken!, job.fence, result);
    if (paused) {
      expect((await state()).activeJob).toBeNull();
      expect((await read()).writingNotice?.request).toBeUndefined();
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetUsed: draft.budgetUsed },
      });
      const notice = (await read()).writingNotice!;
      if (carry) {
        expect(notice.continueStage).toBe("分集大纲");
        expect(notice.text).toContain("待核事项");
        expect(notice.issues?.[0].suggestion).toContain("不虚构旧表价格");
      } else expect(notice.title).toContain("可继续");
      expect(notice.request).toMatchObject({
        action: "resume",
        revisionId,
        jobId: job.id,
        reviewId: expect.any(String),
      });
      expect(await prisma.writingReview.count({ where: { revisionId } })).toBe(
        1
      );
      await send(
        {
          message: writingRequestMessages.resume,
          writingRequest: { ...notice.request!, reviewId: "old" },
        },
        "failed"
      );
      expect((await state()).activeJob).toBeNull();
      await send({
        message: writingRequestMessages.resume,
        writingRequest: notice.request,
      });
    }
    const next = await state();
    expect(next.activeJob).toMatchObject({ action: "outline", unitKey: key });
    expect(next.budgetUsed).toBe(draft.budgetUsed);
    const history = await prisma.writingReview.findMany({
      where: { revisionId },
      orderBy: { createdAt: "asc" },
    });
    expect(history.map((r) => r.status)).toEqual(
      carry ? ["unknown"] : ["unknown", "pass"]
    );
    const supplemented = next.artifacts.find((a) => a.kind === "plan")!.review!;
    expect(supplemented.quality?.nextStage).toBe(
      carry ? "evidence_required" : "ready_with_verification"
    );
    expect(supplemented.issues).toHaveLength(3);
    expect(
      supplemented.dimensions.find((d) => d.key === "completeness")
    ).toMatchObject({ score: null, evidence: carry ? [] : quotes });
    const ctx = await buildWritingGenerationContext(
      prisma,
      userId,
      id,
      "outline",
      "outline",
      key
    );
    const payload = JSON.parse(
      preflightWritingGeneration(ctx).built.serialized
    );
    expect(
      payload.carryForward.map((v: { dimensionKey: string }) => v.dimensionKey)
    ).toEqual(carry ? [...followUps, "completeness", "continuity"] : followUps);
    expect(
      await prisma.writingJob.count({
        where: { userId, artifactKind: "plan", action: "review" },
      })
    ).toBe(1);
    const steps = await drain(userId, state, undefined, true);
    expect(steps).toContain("revise:script");
    expect(steps.filter((step) => step === "final_review:plan")).toHaveLength(
      1
    );
    expect((await state()).status).toBe("completed");
    expect((await read()).writingNotice?.request).toBeUndefined();
  }
);

it("恢复旧需求审核只保存本版报告，确认后才开写", async () => {
  const { userId, read, state, send, card } = await showBrief();
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: card,
  });
  const draft = await state();
  const idea = draft.artifacts.find((a) => a.kind === "idea")!;
  const jobId = draft.activeJob!.id;
  classify.mockResolvedValueOnce('{"invalid":true}');
  expect(await runOneWritingJob(userId)).toBe(true);
  const candidateText = JSON.stringify({
    protocol: 2,
    summary: "当前需求明确",
    dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
      key,
      status: "PASS",
      score: 8,
      reason: "已核对",
      evidence: [{ revisionId: idea.revisionId, quote: idea.text }],
    })),
    issues: [],
    chains: [],
    coveredEpisodes: [],
  }).replace('},{"key":', '}},{"key":');
  await prisma.writingAttempt.updateMany({
    where: { jobId },
    data: { response: { candidateText } },
  });
  const notice = (await read()).writingNotice!;
  expect(notice.request).toMatchObject({
    action: "recover_review",
    revisionId: idea.revisionId,
    jobId,
  });
  await send({
    message: writingRequestMessages.recover_review,
    writingRequest: notice.request,
  });
  const restored = await state();
  expect(restored.activeJob).toBeNull();
  expect(restored.requirementsBaseline).toBeFalsy();
  expect(restored.budgetUsed).toBe(draft.budgetUsed + 1);
  expect(
    restored.artifacts.find((a) => a.kind === "idea")?.review?.status
  ).toBe("pass");
  const confirm = (await read()).writingNotice!.request!;
  expect(confirm.action).toBe("confirm_brief");
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: confirm,
  });
  expect((await state()).activeJob?.action).toBe("skeleton");
});

it("A-139 还没有正文时回答“整集”，进入写作，不重复追问范围", async () => {
  const { read, send, state } = await showBrief();
  expect((await state()).artifacts.some((a) => a.kind === "script")).toBe(
    false
  );
  for (const [range, scene] of [
    ["scene", 2],
    ["episode", undefined],
  ] as const) {
    judge.mockResolvedValueOnce(
      JSON.stringify({
        mode: "execute",
        scope: "revision",
        range,
        scene,
        doneWhen: "改好这一集",
      })
    );
    if (range === "episode")
      classify.mockResolvedValueOnce(tool).mockResolvedValueOnce(finish);
    await send({ message: scene ? "改第2场" : "整集" });
    const last = (await read()).turns.at(-1)?.receipt;
    if (scene) expect(JSON.stringify(last?.questions)).toContain("要改哪一场");
    else {
      expect(last?.questions).toBeUndefined();
      expect(last?.writingJobId).toBeTruthy();
      expect((await state()).activeJob).toBeTruthy();
    }
  }
});
it("审核收到空报告保持原稿和原委托，作者重新审核前不重复发起调用", async () => {
  const advice = "先让姐姐看一眼旧表";
  judge.mockResolvedValueOnce(
    JSON.stringify({
      mode: "execute",
      scope: "writing",
      doneWhen: "写完这集",
      revisionAdvice: advice,
    })
  );
  const { userId, read, send, state, card } = await showBrief();
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: card,
  });
  await drain(userId, state, undefined, false, "plan");
  const before = await state();
  const jobId = before.activeJob!.id;
  classify.mockResolvedValueOnce("").mockResolvedValueOnce("");
  expect(await runOneWritingJob(userId)).toBe(true);
  const paused = await state();
  expect(paused.jobs[0].status).toBe("FAILED_CONTENT");
  expect(paused.error).toContain("空报告");
  expect(paused.budgetUsed).toBe(before.budgetUsed + 2);
  expect(await prisma.writingAttempt.count({ where: { jobId } })).toBe(2);
  expect(paused.activeJob).toBeNull();
  expect(await runOneWritingJob(userId)).toBe(false);
  expect(
    await prisma.writingAttempt.findFirst({ where: { jobId } })
  ).toMatchObject({ errorCode: "EMPTY_REVIEW", status: "RESPONSE_SAVED" });
  const notice = (await read()).writingNotice!;
  expect(notice.retryReview).toBe("全剧规划");
  expect(notice.request?.action).toBe("resume");
  await send({
    message: writingRequestMessages.resume,
    writingRequest: notice.request,
  });
  const retry = await state();
  expect(retry.activeJob).toMatchObject({
    action: "review",
    artifactKind: "plan",
    targetRevisionId: before.activeJob!.targetRevisionId,
  });
  const job = await prisma.writingJob.findUniqueOrThrow({
    where: { id: retry.activeJob!.id },
  });
  expect(readWritingRevisionJob(job.snapshot).directorGuidance?.advice).toBe(
    advice
  );
});
it("模型直接要求开写但需求未展示，只给一张卡，点击立即提交", async () => {
  const { send, state, card } = await showBrief();
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: card,
  });
  expect((await state()).activeJob?.confirmRequirements).toBe(true);
});

it.each([
  "同版已展示",
  "确认新版卡片",
  "已定情节缺失",
  "无原文依据",
  "旧版末次报告格式错误",
  "旧版报告失败后口语续写",
  "候选复审仍需修改",
  "手动复审丢失委托",
  "重写后仍未通过",
])("旧基准留有骨架修复候选，%s 后按当前依据继续或暂停", async (mode) => {
  const { userId, id, thread, read, send, state } = await setup();
  const old = (await read()).writingNotice!.request!;
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: old,
  });
  await drain(userId, state, undefined, false, "skeleton");
  await pauseWritingWorkspace(userId, id);
  const before = await state();
  const original = before.artifacts.find((a) => a.kind === "skeleton")!;
  const obsolete = await prisma.writingRevision.create({
    data: {
      artifactId: original.id,
      number: 2,
      source: "ai",
      candidate: true,
      text: "旧候选保留",
      content: {},
      contentHash: "old",
      dependenciesHash: original.dependenciesHash,
      inputManifest: {
        targetRevisionId: original.revisionId,
        plannedRepair: true,
        skeletonRevision: { changes: [], pending: [] },
      },
    },
  });
  await updateWritingWorkspace(userId, id, {
    expectedVersion: before.version,
    title: before.title,
    settings: {
      ...before.settings,
      requirements: "妹妹在关店前把钥匙递给姐姐。",
    },
  });
  const card = (await read()).writingNotice!.request!;
  expect(card.action).toBe("confirm_brief");
  expect(card.revisionId).not.toBe(old.revisionId);
  if (mode !== "确认新版卡片")
    expect(
      await recordBriefDisplay(userId, {
        thread,
        revisionId: card.revisionId!,
      })
    ).toBe(true);
  const instruction = "照刚才的建议把这一集写完";
  const advice = "交钥匙时让妹妹先把手收回来";
  judge.mockResolvedValueOnce(
    JSON.stringify({
      mode: "execute",
      scope: "writing",
      doneWhen: "写完整集",
      revisionAdvice: advice,
    })
  );
  classify
    .mockResolvedValueOnce(JSON.stringify({ tool: "continue_writing" }))
    .mockResolvedValueOnce(finish);
  await send({ message: instruction });
  if (mode === "确认新版卡片") {
    expect((await state()).activeJob).toBeNull();
    expect((await read()).turns.at(-1)?.receipt?.writingApproval).toEqual(card);
    await send({
      message: writingRequestMessages.confirm_brief,
      writingRequest: card,
    });
  }
  const started = await state();
  expect(started.activeJob).toMatchObject({
    action: "review",
    artifactKind: "idea",
    confirmRequirements: true,
    targetRevisionId: card.revisionId,
  });
  expect(started.requirementsBaseline?.revisionId).toBe(old.revisionId);
  const gap = !["同版已展示", "确认新版卡片"].includes(mode);
  const steps = await drain(
    userId,
    state,
    undefined,
    false,
    gap ? "skeleton" : false
  );
  let change = "姐姐拿起旧表，妹妹递出钥匙又收回手";
  if (gap) {
    expect(steps).toEqual(["review:idea"]);
    const job = (await claimWritingJob(userId))!;
    expect(job.targetRevisionId).toBe(original.revisionId);
    const legacy = mode.startsWith("旧版");
    const snapshot = job.snapshot as Record<string, string>;
    if (legacy) {
      // 模拟旧版保存了有效报告，但没有自动转修订。
      await prisma.writingJob.update({
        where: { id: job.id },
        data: { snapshot: { ...snapshot, directorContinuation: false } },
      });
    }
    const quote = mode === "无原文依据" ? "原稿没有此句" : "姐姐拿起旧表";
    const reviewed = (await commitWritingResult(
      job.id,
      job.leaseToken!,
      job.fence,
      {
        text: "",
        content: {},
        review: {
          status: "unknown",
          summary: "缺少犹豫的动作",
          dimensions: [],
          issues: [
            {
              status: "INSUFFICIENT_EVIDENCE",
              severity: "suggestion",
              dimensionKey: "character",
              location: "人物",
              message: "交钥匙时缺少犹豫",
              evidence: quote,
              citations: [{ revisionId: original.revisionId, quote }],
              proposedChange: advice,
            },
          ],
          quality: {
            protocol: 2,
            revisionId: original.revisionId,
            version: 1,
            coveredEpisodes: [1],
            chains: [],
            counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
            keyIssueIds: [],
            repairOrder: [],
            nextStage: "evidence_required",
          },
          contentHash: original.contentHash,
          dependenciesHash: job.dependenciesHash,
          readManifest: [
            {
              id: original.revisionId,
              hash: original.contentHash,
              scope: "full",
            },
          ],
          model: "mock",
          createdAt: new Date().toISOString(),
        },
      }
    ))!;
    steps.push("review:skeleton");
    if (mode === "无原文依据") {
      expect(reviewed.activeJob).toBeNull();
      expect(reviewed.directorRepair).toBeUndefined();
      const notice = (await read()).writingNotice;
      expect(notice?.request).toBeUndefined();
      expect(notice?.text).toContain("不会自动重复送审");
      return;
    }
    if (legacy) {
      expect(reviewed.activeJob).toBeNull();
      await prisma.writingJob.update({
        where: { id: job.id },
        data: { snapshot },
      });
      await prisma.writingJob.create({
        data: {
          workspaceId: id,
          userId,
          idempotencyKey: randomUUID(),
          inputHash: job.inputHash,
          action: "review",
          artifactKind: "skeleton",
          status: "FAILED_CONTENT",
          baseVersion: reviewed.version,
          targetRevisionId: original.revisionId,
          dependenciesHash: job.dependenciesHash,
          snapshot,
          runEpoch: job.runEpoch,
        },
      });
      await prisma.writingWorkspace.update({
        where: { id },
        data: { version: { increment: 2 } },
      });
      const notice = (await read()).writingNotice!;
      expect(notice.request).toMatchObject({
        action: "resume",
        jobId: job.id,
        revisionId: original.revisionId,
      });
      expect(notice.text).toContain("上次有效");
      expect(notice.issues?.[0].label).toBe("按已定方向修订");
      if (mode === "旧版报告失败后口语续写") {
        classify
          .mockResolvedValueOnce(JSON.stringify({ tool: "continue_writing" }))
          .mockResolvedValueOnce(finish);
        await send({ message: "那就按前面商量的把这集接着写下去" });
      } else {
        await send({
          message: writingRequestMessages.resume,
          writingRequest: notice.request,
        });
      }
    }
    const repairing = await state();
    expect(repairing.activeJob, repairing.error ?? "").toMatchObject({
      action: "revise",
      artifactKind: "skeleton",
      plannedRepair: true,
    });
    const base = repairing.artifacts.find((a) => a.kind === "skeleton")!;
    expect(base.text).toBe(original.text);
    expect(base.review?.status).toBe("unknown");
    expect(base.review?.issues[0].citations?.[0].revisionId).toBe(
      base.revisionId
    );
    const revision = (await claimWritingJob(userId))!;
    const rechecking = (await commitWritingResult(
      revision.id,
      revision.leaseToken!,
      revision.fence,
      {
        text: original.text.replace(quote, change),
        content: { title: "旧表", synopsis: change },
        skeletonRevision: {
          changes: [
            {
              issue: 1,
              section: "synopsis",
              before: quote,
              after: change,
              reason: advice,
            },
          ],
          pending: [],
        },
      }
    ))!;
    let candidate = rechecking.artifacts.find(
      (a) => a.kind === "skeleton"
    )!.candidate!;
    expect(rechecking.activeJob).toMatchObject({
      action: "review",
      reviewCandidateRevisionId: candidate.revisionId,
    });
    const manual = mode === "手动复审丢失委托";
    const stuck = mode === "重写后仍未通过";
    const rounds = stuck ? 3 : manual || mode === "候选复审仍需修改" ? 1 : 0;
    for (let round = 1; round <= rounds; round++) {
      const reviewJob = (await claimWritingJob(userId))!;
      if (manual) {
        await prisma.writingJob.update({
          where: { id: reviewJob.id },
          data: {
            snapshot: {
              ...(reviewJob.snapshot as Record<string, string>),
              directorContinuation: false,
            },
          },
        });
      }
      const missing = manual || round > 1;
      const saved = (await commitWritingResult(
        reviewJob.id,
        reviewJob.leaseToken!,
        reviewJob.fence,
        {
          text: "",
          content: {},
          review: {
            status: missing ? "unknown" : "needs_review",
            summary: "人物与梗概未同步",
            dimensions: [],
            issues: [
              {
                status: missing ? "INSUFFICIENT_EVIDENCE" : "FIX_REQUIRED",
                severity: "warning",
                dimensionKey: "character",
                location: "人物",
                message: "人物与梗概未同步",
                evidence: change,
                citations: [
                  { revisionId: candidate.revisionId, quote: change },
                ],
                proposedChange: "同步人物与梗概",
              },
            ],
            quality: {
              protocol: 2,
              revisionId: candidate.revisionId,
              version: round + 1,
              coveredEpisodes: [1],
              chains: [],
              counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
              keyIssueIds: [],
              repairOrder: [],
              nextStage: missing ? "evidence_required" : "repair_required",
            },
            contentHash: candidate.contentHash!,
            dependenciesHash: reviewJob.dependenciesHash,
            readManifest: [
              {
                id: candidate.revisionId,
                hash: candidate.contentHash!,
                scope: "full",
              },
            ],
            model: "mock",
            createdAt: new Date().toISOString(),
          },
        }
      ))!;
      const report = saved.artifacts.find((a) => a.kind === "skeleton")!
        .candidate!.skeletonRevision!.review!;
      if (round === 3) {
        expect(saved.activeJob).toBeNull();
        const notice = (await read()).writingNotice!;
        expect(notice.request).toBeUndefined();
        expect(notice.title).toContain("重写后");
        expect(saved.artifacts.find((a) => a.kind === "skeleton")!.text).toBe(
          original.text
        );
        return;
      }
      if (manual) {
        expect(saved.activeJob).toBeNull();
        const notice = (await read()).writingNotice!;
        expect(notice.request).toMatchObject({
          action: "resume",
          candidateId: candidate.revisionId,
          candidateReviewId: report.id,
        });
        await send({
          message: writingRequestMessages.resume,
          writingRequest: notice.request,
        });
      }
      const next = await state();
      expect(next.activeJob, next.error ?? "").toMatchObject({
        action: "revise",
        plannedRepair: true,
      });
      const job2 = (await claimWritingJob(userId))!;
      const info = readWritingRevisionJob(job2.snapshot);
      expect(info).toMatchObject({
        parentRevisionId: candidate.revisionId,
        parentReviewId: report.id,
        directorGuidance: { instruction, advice },
      });
      const ctx = await buildWritingGenerationContext(
        prisma,
        userId,
        id,
        "revise",
        "skeleton",
        "global",
        undefined,
        { revisionId: info.parentRevisionId!, reviewId: info.parentReviewId }
      );
      expect(ctx.review?.id).toBe(report.id);
      expect(ctx.target?.revisionId).toBe(candidate.revisionId);
      expect(ctx.skeletonContinuation).toBe(round === 1 ? "sync" : "rewrite");
      const beforeChange = change;
      change += round === 1 ? "，姐姐接住她的手" : "，把钥匙放回妹妹手里";
      const result = (await commitWritingResult(
        job2.id,
        job2.leaseToken!,
        job2.fence,
        {
          text: original.text.replace(quote, change),
          content: { title: "旧表", synopsis: change },
          skeletonRevision: {
            changes: [
              {
                issue: 1,
                section: "synopsis",
                before: beforeChange,
                after: change,
                reason: advice,
              },
            ],
            pending: [],
          },
        }
      ))!;
      const prior = candidate.revisionId;
      candidate = result.artifacts.find(
        (a) => a.kind === "skeleton"
      )!.candidate!;
      expect(candidate.revisionId).not.toBe(prior);
      expect(candidate.skeletonRevision).toMatchObject({
        parentRevisionId: prior,
        parentReviewId: report.id,
        directorRound: round + 1,
      });
      expect(result.activeJob).toMatchObject({
        action: "review",
        reviewCandidateRevisionId: candidate.revisionId,
      });
      const reviewCtx = await buildWritingGenerationContext(
        prisma,
        userId,
        id,
        "review",
        "skeleton",
        "global",
        candidate.revisionId
      );
      expect(reviewCtx.priorRepairReview?.id).toBe(report.id);
      expect(reviewCtx.originalSkeleton?.revisionId).toBe(prior);
      steps.push("review:skeleton", "revise:skeleton");
    }
    const recheck = (await claimWritingJob(userId))!;
    const continued = (await commitWritingResult(
      recheck.id,
      recheck.leaseToken!,
      recheck.fence,
      {
        text: "",
        content: {},
        review: {
          status: "pass",
          summary: "已补写",
          dimensions: [],
          issues: [],
          contentHash: candidate.contentHash!,
          dependenciesHash: recheck.dependenciesHash,
          readManifest: [
            {
              id: candidate.revisionId,
              hash: candidate.contentHash!,
              scope: "full",
            },
          ],
          model: "mock",
          createdAt: new Date().toISOString(),
        },
      }
    ))!;
    expect(continued.activeJob, continued.error ?? "").toMatchObject({
      action: "plan",
    });
    steps.push(
      "revise:skeleton",
      "review:skeleton",
      ...(await drain(userId, state))
    );
  }
  expect(steps.slice(0, 2)).toEqual(["review:idea", "review:skeleton"]);
  expect(steps.at(-1)).toBe("final_review:plan");
  const saved = await state();
  expect(saved.requirementsBaseline?.revisionId).toBe(card.revisionId);
  expect(saved.artifacts.find((a) => a.kind === "skeleton")?.text).toBe(
    gap ? original.text.replace("姐姐拿起旧表", change) : original.text
  );
  expect(
    await prisma.writingRevision.count({
      where: { id: { in: [original.revisionId, obsolete.id] } },
    })
  ).toBe(2);
  const jobs = await prisma.writingJob.findMany({
    where: { workspaceId: id, status: "SUCCEEDED" },
    orderBy: { createdAt: "desc" },
    take: steps.length,
  });
  for (const job of jobs)
    if (
      mode !== "手动复审丢失委托" ||
      job.action !== "review" ||
      !readWritingRevisionJob(job.snapshot).candidateId
    )
      expect(readWritingRevisionJob(job.snapshot).directorGuidance).toEqual({
        instruction,
        advice,
      });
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
    .mockResolvedValueOnce(
      '{"intent":"discussion","confidence":1,"text":"已开始"}'
    )
    .mockResolvedValueOnce(
      '{"intent":"discussion","confidence":1,"text":"已提交"}'
    );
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
function persistedReports(userId: string, thread: string) {
  return prisma.generationTask.findMany({
    where: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      AND: [
        { input: { path: ["kind"], equals: "creation_director_report" } },
        { input: { path: ["userId"], equals: userId } },
        { input: { path: ["thread"], equals: thread } },
        { output: { path: ["runId"], equals: thread } },
      ],
    },
    orderBy: { createdAt: "asc" },
  });
}

const generatedNote = {
  highlights: [
    { scene: 1, quote: "姐姐：我还记得。", reason: "姐姐终于说出了心事。" },
  ],
  weak: {
    scene: 1,
    quote: "△妹妹转动发条。",
    problem: "妹妹没有回应姐姐。",
    fix: "转发条前让妹妹先看姐姐一眼。",
  },
};

it.each(["旧会话作者稿定稿", "旧会话优化", "新会话优化"])(
  "终审交稿，%s，按钮绑定当前稿和本次汇报，重放不重复执行",
  async (mode) => {
    try {
      const protectedDraft = mode === "旧会话作者稿定稿";
      const note = protectedDraft ? readNote : generatedNote;
      const { userId, id, thread, read, state, send } =
        await setup(protectedDraft);
      await send({
        message: writingRequestMessages.confirm_brief,
        writingRequest: (await read()).writingNotice!.request!,
      });
      expect((await drain(userId, state)).at(-1)).toBe("final_review:plan");
      const before = await state();
      const script = before.artifacts.find((a) => a.kind === "script")!;
      expect(script.authorProtected).toBe(protectedDraft);
      const binding = {
        runId: thread,
        workspaceId: id,
        version: before.version,
        episode: 1,
        revisionId: script.revisionId,
        reviewId: script.review!.id,
        finalReviewId: before.finalReview!.id,
      };
      const reminders = ["读演核对停顿", "制作核对道具", "核对旧表年代"];
      await prisma.writingReview.update({
        where: { id: binding.finalReviewId },
        data: {
          report: writingJson({
            ...before.finalReview,
            summary: "无阻塞，读演和制作时核对。",
            issues: reminders.map((message, index) => ({
              status: "VERIFY_REQUIRED",
              severity: "suggestion",
              priority: "P2",
              location: "第1场",
              message,
              evidence: note.weak.quote,
              proposedChange: message,
              ...(index < 2 && {
                followUp: index === 0 ? "readthrough" : "production",
              }),
            })),
          }),
        },
      });
      classify.mockClear().mockResolvedValueOnce(JSON.stringify(note));
      await wakeDirector();
      expect(classify).toHaveBeenCalledTimes(1);
      const reports = await persistedReports(userId, thread);
      expect(reports).toHaveLength(1);
      if (mode !== "新会话优化") {
        // 老版本只保存原始文本，仍需根据原事件核对会话、版本和本集原句。
        const {
          receipt: { text },
        } = reports[0].output as { receipt: { text: string } };
        await prisma.generationTask.update({
          where: { id: reports[0].id },
          data: { output: { runId: thread, receipt: { text } } },
        });
        await prisma.directorEvent.updateMany({
          where: {
            directorRunId: directorId(userId, thread),
            actionTaken: "writing_result",
          },
          data: { nextSteps: { delivered: true } },
        });
      }
      classify.mockClear();
      judge.mockClear();
      const view = await read();
      const notice = view.writingNotice!;
      const handoff = notice.handoff!;
      expect(view.turns.filter((t) => t.role === "director")).toHaveLength(0);
      expect(notice.title + notice.text).not.toContain("阻塞");
      expect(handoff.highlights?.join("")).toContain(note.highlights[0].reason);
      expect(handoff).toMatchObject({
        episode: 1,
        total: 1,
        adoptedCount: 0,
        confirmed: false,
        advice: note.weak,
        adopt: { action: "adopt_script", ...binding },
      });
      expect((await read()).writingNotice!.handoff).toEqual(handoff);
      expect(classify).not.toHaveBeenCalled();
      const jobCount = () => prisma.writingJob.count({ where: { userId } });
      const initialJobs = await jobCount();
      if (protectedDraft) {
        expect(handoff.optimize).toBeUndefined();
        expect(handoff.optimizeBlocked).toBeTruthy();
        const message = writingRequestMessages.adopt_script;
        const writingRequest = handoff.adopt!;
        await send(
          {
            message,
            writingRequest: { ...writingRequest, finalReviewId: "old" },
          },
          "failed"
        );
        expect((await state()).version).toBe(before.version);
        const turn = await send({ message, writingRequest });
        const adopted = await state();
        expect(
          adopted.artifacts.find((a) => a.kind === "script")
        ).toMatchObject({
          confirmed: true,
          revisionId: script.revisionId,
          text: original,
        });
        await submitCreationTurn(userId, turn);
        await send({ message, writingRequest }, "failed");
        expect(await state()).toMatchObject({
          version: adopted.version,
          budgetUsed: before.budgetUsed,
          activeJob: null,
        });
        expect(await jobCount()).toBe(initialJobs);
        expect(await prisma.libraryAssetJob.count({ where: { userId } })).toBe(
          0
        );
        expect(classify).not.toHaveBeenCalled();
        expect(judge).not.toHaveBeenCalled();
        const refreshed = await read();
        expect(refreshed.writingNotice?.handoff?.adopt).toBeUndefined();
        expect(refreshed.production).toMatchObject({
          current: "分镜与起画",
          inFlight: [],
          budget: { charged: 0, reserved: 0 },
          stages: { script: { status: "ready" } },
        });
        return;
      }
      const writingRequest = handoff.optimize!;
      const message = writingRequestMessages.optimize_script;
      expect(writingRequest).toMatchObject({
        action: "optimize_script",
        ...binding,
        reportId: expect.any(String),
      });
      expect(JSON.stringify(writingRequest)).not.toContain(note.weak.fix);
      expect(
        (await readCreationConversation(userId, thread, "other-session"))
          .writingNotice?.handoff?.optimize
      ).toBeUndefined();
      await send(
        {
          message,
          writingRequest: { ...writingRequest, reportId: stableHash("旧建议") },
        },
        "failed"
      );
      await send(
        { message, writingRequest: { ...writingRequest, reviewId: "old" } },
        "failed"
      );
      await send(
        { message, writingRequest: { ...writingRequest, episode: 2 } },
        "failed"
      );
      await prisma.writingArtifact.update({
        where: { id: script.id },
        data: { locked: true },
      });
      expect((await read()).writingNotice?.handoff?.optimize).toBeUndefined();
      await send({ message, writingRequest }, "failed");
      await prisma.writingArtifact.update({
        where: { id: script.id },
        data: { locked: false },
      });
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetLimit: before.budgetUsed },
      });
      expect((await read()).writingNotice?.handoff?.optimize).toBeUndefined();
      await send({ message, writingRequest }, "failed");
      await prisma.writingWorkspace.update({
        where: { id },
        data: { budgetLimit: before.budgetLimit },
      });
      expect(await state()).toMatchObject({
        version: before.version,
        budgetUsed: before.budgetUsed,
        activeJob: null,
      });
      expect(await jobCount()).toBe(initialJobs);
      const turn = await send({ message, writingRequest });
      await submitCreationTurn(userId, turn);
      expect(await jobCount()).toBe(initialJobs + 1);
      expect((await read()).writingNotice?.handoff?.optimize).toBeUndefined();
      const job = (await claimWritingJob(userId))!;
      expect(job).toMatchObject({ action: "revise", artifactKind: "script" });
      expect(JSON.stringify(job.snapshot)).toContain(note.weak.fix);
      const quote = "△妹妹抬头看了姐姐一眼，才转动发条。";
      const text = script.text.replace(note.weak.quote, quote);
      await commitWritingResult(job.id, job.leaseToken!, job.fence, {
        text,
        content: { title: "旧表" },
      });
      expect((await state()).activeJob).toMatchObject({
        action: "review",
        artifactKind: "script",
      });
      expect((await read()).writingNotice?.handoff).toBeUndefined();
      expect(await drain(userId, state)).toEqual([
        "review:script",
        "final_review:plan",
      ]);
      const revised = await state();
      const current = revised.artifacts.find((a) => a.kind === "script")!;
      expect(current).toMatchObject({
        text,
        confirmed: false,
        review: { status: "pass" },
      });
      expect(current.revisionId).not.toBe(script.revisionId);
      expect(revised.finalReview?.id).not.toBe(before.finalReview?.id);
      expect(
        await prisma.writingRevision.findUniqueOrThrow({
          where: { id: script.revisionId },
        })
      ).toMatchObject({ text: script.text });
      expect(classify).not.toHaveBeenCalled();
      classify.mockResolvedValueOnce(
        JSON.stringify({ ...note, weak: { ...note.weak, quote } })
      );
      await wakeDirector();
      expect((await read()).writingNotice?.handoff?.adopt).toMatchObject({
        revisionId: current.revisionId,
        finalReviewId: revised.finalReview!.id,
      });
      await send({ message, writingRequest }, "failed");
      expect((await state()).activeJob).toBeNull();
      expect(await jobCount()).toBe(initialJobs + 3);
    } finally {
      vi.unstubAllEnvs();
      vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
    }
  },
  60000
);

it("重启恢复、网关与唤醒并发，终审只发一条导演引文汇报，原选择卡仍可答", async () => {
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
    expect(view.turns.filter((t) => t.role === "director")).toHaveLength(0);
    expect(view.writingNotice?.handoff?.advice).toMatchObject(readNote.weak);
    const reports = await persistedReports(userId, thread);
    expect(reports).toHaveLength(1);
    expect(JSON.stringify(reports[0].output)).toContain(readNote.weak.quote);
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
    const view = await read();
    expect(view.writingNotice?.handoff?.advice).toMatchObject(readNote.weak);
    expect(
      view.turns.some(
        (t) =>
          t.role === "director" && t.receipt?.text.includes(readNote.weak.fix)
      )
    ).toBe(false);
    const reports = await persistedReports(userId, thread);
    expect(reports).toHaveLength(2);
    expect(JSON.stringify(reports[1].output)).toContain(readNote.weak.fix);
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
  for (const [message, answer] of [
    ["姐姐为什么不走？", "姐姐还在等她。"],
    ["动手写", "可以从旧表落地这一刻开始。"],
  ]) {
    judge
      .mockRejectedValueOnce(Error("timeout"))
      .mockRejectedValueOnce(Error("timeout"));
    classify.mockClear().mockResolvedValueOnce(answer);
    await send({ message }, message === "动手写" ? "failed" : "ready");
    const reply = (await read()).turns.at(-1)?.receipt;
    expect(reply?.text).toContain(answer);
    if (message === "动手写") {
      expect(reply?.text).toMatch(/^这次还没有开始写.*超时/);
      expect(reply?.retryDecision).toBe(true);
    } else expect(reply?.retryDecision).toBeFalsy();
    expect(classify).toHaveBeenCalledTimes(1);
  }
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

import { resolveScene } from "@/services/screenplay/scene-range";
import { decideScene } from "@/services/screenplay/scene-edit";
import { scriptThread } from "@/services/director/script-thread";
import { editWritingArtifact } from "@/services/screenplay/store";
import {
  readWritingHistory,
  restoreWritingRevision,
} from "@/services/screenplay/history";

const multi =
  original +
  "\n场1-2 夜外·站台\n△风声很紧。\n场1-3 夜内·钟楼\n△姐姐把旧表递了过去。\n妹妹：你怎么来了？\n△姐姐回头看门口。\n场1-4 夜外·街道\n△车开走了。";
const replacement = "△递表。\n妹妹：你怎么来了？\n△回头。";
async function sceneSetup(lock?: "locked" | "confirmed") {
  const { id, userId, state } = await setup(true, 1, multi);
  const { thread } = (await scriptThread(userId, id))!;
  const read = () => readCreationConversation(userId, thread);
  const script = async () =>
    (await state()).artifacts.find((a) => a.kind === "script")!;
  if (lock)
    await prisma.writingArtifact.update({
      where: { id: (await script()).id },
      data: { [lock]: true },
    });
  const history = async () =>
    readWritingHistory(userId, id, { artifactId: (await script()).id });
  const submit = async (
    mode:
      | "select"
      | "ambiguous"
      | "scene"
      | "dirty"
      | "both"
      | "episode" = "select"
  ) => {
    const selection = resolveScene(await state(), { scene: 3 })!;
    judge.mockResolvedValueOnce(
      JSON.stringify({
        mode: "execute",
        scope: "revision",
        doneWhen: "只改这场",
        ...(mode === "scene" && { scene: 3 }),
        ...(mode === "episode" && { range: "episode" }),
      })
    );
    const editor = {
      workspaceId: id,
      episode: 1,
      revisionId: selection.revisionId,
      dirty: mode === "dirty",
      dirtyScenes: mode === "dirty" ? [3] : [],
      selection:
        mode === "episode" || mode === "ambiguous" || mode === "scene"
          ? undefined
          : selection,
    };
    const input = {
      requestId: randomUUID(),
      thread,
      editor,
      message:
        mode === "episode"
          ? "整集台词口语一点"
          : mode === "scene"
            ? "缩短第 3 场"
            : "改短一点",
    };
    const [task, second] = await Promise.all([
      submitCreationTurn(userId, input),
      mode === "both" ? submitCreationTurn(userId, input) : undefined,
    ]);
    if (mode === "both") expect(second?.id).toBe(task.id);
    await expect
      .poll(
        async () =>
          (await prisma.generationTask.findUnique({ where: { id: task.id } }))
            ?.status,
        { timeout: 5000 }
      )
      .toMatch(/^(COMPLETED|FAILED)$/);
    return (await read()).turns.at(-1)!.receipt!;
  };
  const finish = async (text = replacement) => {
    classify.mockResolvedValueOnce(
      JSON.stringify({
        text,
        impacts: [
          {
            episode: 1,
            scene: 4,
            quote: "△车开走了。",
            reason: "检查旧表的去向",
          },
          { episode: 1, scene: 4, quote: "并无此句", reason: "不实" },
        ],
      })
    );
    expect(await runOneWritingJob(userId)).toBe(true);
    return (await read()).turns.at(-1)!.receipt!;
  };
  return { id, userId, state, thread, submit, read, finish, history, script };
}
it("场次改稿只动第三场，两页共用会话和请求，退回保留历史且可继续改", async () => {
  const c = await sceneSetup();
  const receipt = await c.submit("both");
  expect(receipt.text).toContain("已提交");
  expect(await prisma.writingJob.count({ where: { workspaceId: c.id } })).toBe(
    1
  );
  const result = await c.finish();
  expect(result.sceneEdit?.status).toBe("applied");
  expect(result.sceneEdit?.impacts).toHaveLength(1);
  expect((await c.script()).text).toBe(
    multi
      .replace("△姐姐把旧表递了过去。", "△递表。")
      .replace("△姐姐回头看门口。", "△回头。")
  );
  await decideScene(c.userId, { action: "undo", jobId: receipt.writingJobId! });
  expect(await c.script()).toMatchObject({ text: multi, locked: false });
  expect((await c.history()).revisions).toHaveLength(3);
  expect((await c.submit("scene")).writingJobId).toBeTruthy();
  expect((await c.finish()).sceneEdit?.status).toBe("applied");
});
it("场次改稿拒绝整集或越界内容，不存版本", async () => {
  const c = await sceneSetup();
  await c.submit();
  expect((await c.finish(multi)).text).toContain("超出选区");
  expect((await c.history()).revisions).toHaveLength(1);
});
it("场次改稿未指定先问，未保存同场先保存，明确第三场直接改", async () => {
  const c = await sceneSetup();
  expect((await c.submit("ambiguous")).questions?.[0].question).toContain(
    "哪一场"
  );
  expect((await c.submit("dirty")).text).toContain("先保存");
  expect((await c.submit("scene")).writingJobId).toBeTruthy();
});
it.each(["locked", "confirmed"] as const)(
  "场次改稿 %s 只出候选，接受一处拒绝一处只增一版",
  async (lock) => {
    const c = await sceneSetup(lock);
    const jobId = (await c.submit()).writingJobId!;
    const result = await c.finish();
    expect(result.sceneEdit?.status).toBe("candidate");
    expect((await c.script()).text).toBe(multi);
    expect((await c.history()).revisions).toHaveLength(1);
    await decideScene(c.userId, { jobId, action: "choose", accept: [0] });
    expect((await c.script()).text).toBe(
      multi.replace("△姐姐把旧表递了过去。", "△递表。")
    );
    expect((await c.history()).revisions).toHaveLength(2);
    await expect(
      decideScene(c.userId, { jobId, action: "choose", accept: [1] })
    ).rejects.toThrow();
  }
);
it("场次改稿生成中作者另存，旧任务不覆盖也不留候选", async () => {
  const c = await sceneSetup();
  await c.submit();
  const job = (await claimWritingJob(c.userId))!;
  await editWritingArtifact(c.userId, c.id, {
    artifactId: (await c.script()).id,
    expectedVersion: (await c.state()).version,
    text: multi + "新句",
  });
  await commitWritingResult(job.id, job.leaseToken!, job.fence, {
    text: JSON.stringify({ text: replacement }),
    content: {},
  });
  expect((await c.read()).turns.at(-1)?.receipt?.text).toContain("重新选择");
  expect((await c.script()).text).toBe(multi + "新句");
  expect((await c.history()).revisions).toHaveLength(2);
});
it("场次改稿之后又改稿，先预览再退回，关闭导演仍可手动编辑、查历史和恢复", async () => {
  const c = await sceneSetup();
  const jobId = (await c.submit()).writingJobId!;
  await c.finish();
  const artifactId = (await c.script()).id;
  const edit = async () =>
    editWritingArtifact(c.userId, c.id, {
      artifactId,
      expectedVersion: (await c.state()).version,
      text: multi + "新句",
    });
  await edit();
  const result = await decideScene(c.userId, { jobId, action: "undo" });
  expect(result.changes?.some((d) => d.text.includes("新句"))).toBeTruthy();
  expect((await c.script()).text).toContain("新句");
  await decideScene(c.userId, {
    jobId,
    action: "undo",
    preview: result.preview,
  });
  expect(await c.script()).toMatchObject({ text: multi, locked: true });
  vi.stubEnv("CREATION_AGENT_ENABLED", "0");
  try {
    await expect(scriptThread(c.userId, c.id)).rejects.toThrow("关闭");
    const revisionId = (await c.script()).revisionId;
    await edit();
    expect((await c.history()).revisions).toHaveLength(5);
    await restoreWritingRevision(c.userId, c.id, {
      revisionId,
      artifactId,
      expectedVersion: (await c.state()).version,
    });
    expect((await c.script()).text).toBe(multi);
  } finally {
    vi.stubEnv("CREATION_AGENT_ENABLED", "1");
  }
});

it("手动作业只浏览不接管，并发首发只绑定一个会话，两页读到同一轮", async () => {
  const { userId, state } = await setup();
  const { id } = await prisma.writingWorkspace.create({
    data: {
      userId,
      operationId: randomUUID(),
      title: "作者手动创建",
      settings: JSON.parse(JSON.stringify((await state()).settings)),
    },
  });
  expect(await scriptThread(userId, id)).toBeUndefined();
  const input = {
    thread: "new",
    requestId: randomUUID(),
    message: "姐姐在等谁？",
    editor: { workspaceId: id, dirty: false, dirtyScenes: [] },
  };
  judge.mockResolvedValueOnce(
    JSON.stringify({ mode: "discuss", scope: "other", doneWhen: "回答" })
  );
  classify
    .mockResolvedValueOnce('{"intent":"discussion","confidence":1}')
    .mockResolvedValueOnce("在等妹妹。");
  const [first, second] = await Promise.all([
    submitCreationTurn(userId, input),
    submitCreationTurn(userId, input),
  ]);
  expect(first.id).toEqual(second.id);
  const bound = await scriptThread(userId, id);
  expect(bound?.thread).toBeTruthy();
  await expect
    .poll(
      async () =>
        (await readCreationConversation(userId, bound!.thread)).turns.at(-1)
          ?.status,
      { timeout: 5000 }
    )
    .toBe("ready");
  expect(
    await prisma.generationTask.count({
      where: { input: { path: ["linkedWorkspace"], equals: id } },
    })
  ).toBe(1);
  expect(
    (await readCreationConversation(userId, bound!.thread)).turns
  ).toHaveLength(1);
  expect(await prisma.writingJob.count({ where: { workspaceId: id } })).toBe(0);
});
it("正式剧本、连载、画布和导演选用相同个人及覆盖版本，随稿存入历史", async () => {
  const { projectSkills } =
    await import("@/services/screenplay/skill-selection");
  const { serialScreenplayCall } =
    await import("@/services/agents/serial-screenplay");
  const { composeCanvasDraft } = await import("@/services/creation-canvas");
  const c = await sceneSetup();
  const settings = (await c.state()).settings;
  const personal = {
    id: randomUUID(),
    name: "作者的节奏",
    content: "个人技能测试要求",
    version: 7,
  };
  const shared = "episode-screenplay-writer";
  const key = "writing.skill." + shared;
  await prisma.writingWorkspace.update({
    where: { id: c.id },
    data: {
      settings: JSON.parse(
        JSON.stringify({
          ...settings,
          moduleSkills: {
            ...settings.moduleSkills,
            screenplay: { builtinIds: [shared], personalSkills: [personal] },
          },
        })
      ),
    },
  });
  await prisma.systemConfig.create({
    data: {
      key,
      value: {
        label: "共享编剧",
        description: "验收",
        content: "覆盖版测试要求",
        revision: 77,
      },
    },
  });
  try {
    const model: import("@/services/agents/serial-screenplay").SerialModel = {
      userId: c.userId,
      workspaceId: c.id,
      configId: "test",
      modelId: "test",
    };
    const { versions, instructions } = await projectSkills(model);
    expect(versions).toEqual([
      { id: personal.id, label: personal.name, version: "7" },
      {
        id: shared,
        label: "共享编剧",
        version: expect.stringMatching(/[+]77$/),
      },
    ]);
    expect(instructions.indexOf(personal.content)).toBeGreaterThan(0);
    expect(instructions.indexOf("覆盖版测试要求")).toBeGreaterThan(
      instructions.indexOf(personal.content)
    );
    expect((await projectSkills()).instructions).toContain("覆盖版测试要求");
    classify.mockResolvedValueOnce(multi);
    await serialScreenplayCall(model, "write", {});
    expect(model.skills).toEqual(versions);
    expect(classify.mock.calls.at(-1)![0][0].content).toContain(instructions);
    classify.mockResolvedValueOnce(
      JSON.stringify({ brief, text: multi, assets: [] })
    );
    const canvas = await composeCanvasDraft(
      { model: "test" } as import("@/types").AIServiceConfig,
      "script",
      { workspaceId: c.id, userId: c.userId, history: [], request: "写出本集" },
      async () => {}
    );
    expect(canvas.skills).toEqual(versions);
    const messages = classify.mock.calls.at(-1)![0];
    expect(messages[0].content).toContain(instructions);
    expect(messages[1].content).not.toContain(c.userId);
    await c.submit();
    expect((await c.state()).activeJob?.skills).toEqual(versions);
    await c.finish();
    expect((await c.history()).revisions[0].skills).toEqual(versions);
  } finally {
    await prisma.systemConfig.delete({ where: { key } });
  }
});

it("场次改稿候选待选时正文另存或换账号均不能采用", async () => {
  const c = await sceneSetup("locked");
  const jobId = (await c.submit()).writingJobId!;
  await c.finish();
  const choice = { jobId, action: "choose" as const, accept: [0] };
  await expect(decideScene("other", choice)).rejects.toThrow();
  await editWritingArtifact(c.userId, c.id, {
    artifactId: (await c.script()).id,
    expectedVersion: (await c.state()).version,
    text: multi + "作者增补。",
  });
  await expect(decideScene(c.userId, choice)).rejects.toThrow("重新选择并比较");
  expect((await c.script()).text).toBe(multi + "作者增补。");
  expect((await c.history()).revisions).toHaveLength(2);
});

it("新会话先给单集方案，只有同会话按钮能把原话和方案送入一次写作至终审", async () => {
  const { userId } = await setup();
  const thread = "new-" + randomUUID(),
    sessionId = randomUUID();
  const read = () => readCreationConversation(userId, thread, sessionId);
  const message =
    "我想写一个，家庭伦理的小故事，大概2分钟左右，不是靠说，是演出来";
  const proposal =
    "《旧表》\\n0—10秒 妹妹把钟表店的钥匙塞到姐姐手中，转身就走。10—120秒 姐姐解下腕表，手指摁住裂缝，妹妹停下，重新拉起了卷帘门。";
  const requestId = randomUUID();
  judge.mockResolvedValueOnce(
    JSON.stringify({
      mode: "discuss",
      scope: "writing",
      storyIdea: true,
      doneWhen: "获得方案",
    })
  );
  classify.mockClear().mockResolvedValueOnce(proposal);
  await submitCreationTurn(userId, { thread, sessionId, message, requestId });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.storyProposal, {
      timeout: 4000,
    })
    .toBe(true);
  expect((await read()).run).toBeNull();
  expect(classify).toHaveBeenCalledTimes(1);
  judge.mockResolvedValueOnce(
    JSON.stringify({ mode: "discuss", scope: "writing", doneWhen: "解释道具" })
  );
  classify
    .mockResolvedValueOnce(
      JSON.stringify({ intent: "discussion", confidence: 1 })
    )
    .mockResolvedValueOnce("旧表是姐妹共有的。");
  await submitCreationTurn(userId, {
    thread,
    sessionId,
    message: "为什么要用旧表？",
    requestId: randomUUID(),
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.text)
    .toContain("旧表是姐妹");
  const write = {
    message: "按这个写成剧本",
    proposalTurnId: requestId,
    thread,
    sessionId,
    requestId: randomUUID(),
  };
  await expect(
    submitCreationTurn(userId, { ...write, sessionId: randomUUID() })
  ).rejects.toThrow();
  await expect(
    submitCreationTurn(userId, { ...write, proposalTurnId: randomUUID() })
  ).rejects.toThrow();
  const sent = await submitCreationTurn(userId, write);
  expect(await submitCreationTurn(userId, write)).toEqual(sent);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.text, {
      timeout: 5000,
    })
    .toContain("已提交");
  const view = await read();
  const state = () =>
    readWritingWorkspace(userId, view.run!.writingWorkspaceId!);
  const draft = await state();
  expect(draft.activeJob?.id).toEqual(view.turns.at(-1)?.receipt?.writingJobId);
  expect(draft.settings.requirements).toContain(message);
  expect(draft.settings.requirements).toContain(proposal);
  expect(view.run?.brief.seconds).toEqual(120);
  await expect(
    submitCreationTurn(userId, { ...write, requestId: randomUUID() })
  ).rejects.toThrow();
  expect((await drain(userId, state)).at(-1)).toContain("final_review");
  expect((await state()).status).toEqual("completed");
});

it("侧栏整集修订无需先审，锁定稿生成候选与拒绝都保留完成状态", async () => {
  const c = await sceneSetup("locked");
  await prisma.writingWorkspace.update({
    where: { id: c.id },
    data: { status: "completed" },
  });
  const jobId = (await c.submit("episode")).writingJobId!;
  expect(jobId).toBeTruthy();
  expect(
    (await c.finish(multi.replace("你怎么来了", "你咋来了"))).sceneEdit?.status
  ).toBe("candidate");
  expect((await c.state()).status).toBe("completed");
  await decideScene(c.userId, { action: "choose", jobId, accept: [] });
  expect((await c.state()).status).toBe("completed");
  expect((await c.script()).text).toBe(multi);
});
it("场次改稿保留点名场次、通读全稿核实影响并等作者启动本集复审", async () => {
  const c = await sceneSetup();
  const jobId = (await c.submit()).writingJobId!;
  const result = await c.finish();
  const prompt = JSON.parse(classify.mock.calls.at(-1)![0][1].content);
  expect(prompt.readOnly.episodeText).toBe(multi);
  expect(result.sceneEdit?.impacts).toEqual([
    expect.stringContaining("△车开走了。"),
  ]);
  expect((await c.script()).protectedScenes).toEqual([3]);
  expect(result.text).toContain("重新审核");
  expect((await c.state()).activeJob).toBeFalsy();
  await decideScene(c.userId, { action: "review", jobId });
  expect((await c.state()).activeJob?.action).toBe("parse");
  expect(await drain(c.userId, c.state)).toEqual([
    "parse:script",
    "review:script",
  ]);
  expect((await c.script()).protectedScenes).toEqual([3]);
});
it("选区改稿越界失败，原有完成状态不变", async () => {
  const c = await sceneSetup();
  await prisma.writingWorkspace.update({
    where: { id: c.id },
    data: { status: "completed" },
  });
  await c.submit();
  expect((await c.finish(multi)).text).toContain("超出选区");
  expect((await c.state()).status).toBe("completed");
});

it("真实接口和数据库：浏览器选第三场、核对中文 CRLF 和表情、看差异退回再到创作页", async () => {
  const { browserSession } = await import("./screenplay-browser");
  const text = multi
    .replace("△姐姐把旧表", "△姐姐把旧表⌚️🥹")
    .replaceAll("\n", "\r\n");
  const { id, userId, state } = await setup(true, 1, text);
  testSession.user.id = userId;
  const { thread } = (await scriptThread(userId, id))!;
  const before = (await state()).artifacts.find((a) => a.kind === "script")!;
  expect(before.text).toContain("\r\n");
  const { stableHash } = await import("@/lib/stable-hash");
  const { origin, browser, close } = await browserSession();
  try {
    for (const width of [1440, 375]) {
      const page = await browser.newPage({ viewport: { width, height: 910 } });
      page.setDefaultTimeout(17000);
      judge.mockResolvedValueOnce(
        JSON.stringify({
          mode: "execute",
          scope: "revision",
          range: "scene",
          doneWhen: "只改这场",
        })
      );
      const message = "改短一点，保留妹妹的台词。";
      await page.goto(origin + "/screenplay.html?stage=script&workspace=" + id);
      if (width === 375)
        await page
          .getByRole("button", { name: "剧本导演", exact: true })
          .click();
      const panel = page.getByRole("complementary", { name: "剧本导演" });
      await panel.getByRole("button", { name: "第 3 场", exact: true }).click();
      await panel.getByLabel("导演消息").fill(message);
      const posted = page.waitForRequest(
        (req) =>
          req.method() === "POST" &&
          req.url().endsWith("/api/creation-agent/conversation")
      );
      await panel.getByRole("button", { name: "发给导演" }).click();
      const s = (await posted).postDataJSON().editor.selection;
      expect(s.digest).toBe(stableHash(before.text.slice(s.start, s.end)));
      expect(before.text.slice(s.start, s.end)).toContain("🥹");
      await expect
        .poll(async () => !!(await state()).activeJob, { timeout: 12000 })
        .toBe(true);
      classify.mockResolvedValueOnce(
        JSON.stringify({ text: replacement, impacts: [] })
      );
      expect(await runOneWritingJob(userId)).toBe(true);
      const undo = panel.getByRole("button", { name: "退回这次修改" });
      await undo.waitFor();
      await page
        .getByLabel("剧本编辑区")
        .evaluate((e) => e.scrollIntoView({ block: "center" }));
      await undo.scrollIntoViewIfNeeded();
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({
          path: process.env.SCREENSHOT_DIR + "/sidebar-" + width + ".png",
        });
      await undo.click();
      await expect
        .poll(
          async () =>
            (await state()).artifacts.find((a) => a.kind === "script")!.text,
          { timeout: 8000 }
        )
        .toBe(before.text);
      await page.goto(origin + "/creation-conversation.html?project=" + thread);
      await page.getByText(message, { exact: true }).last().waitFor();
      await page
        .getByText("已退回修改前的正文", { exact: false })
        .last()
        .waitFor();
      await page.close();
    }
  } finally {
    await close();
  }
}, 120000);

it("导演接续手动作业从骨架开始也逐集保护已有正文", async () => {
  const { id, userId, state, thread, read, send } = await setup(true);
  await prisma.writingWorkspace.update({
    where: { id },
    data: { operationId: randomUUID() },
  });
  expect((await state()).origin).toBe("writing_workspace");
  const project = await prisma.generationTask.findUniqueOrThrow({
    where: { id: thread },
  });
  await prisma.generationTask.update({
    where: { id: thread },
    data: { input: { ...(project.input as object), linkedWorkspace: id } },
  });
  const button = (await read()).writingNotice!.request!;
  await send({
    message: writingRequestMessages.confirm_brief,
    writingRequest: button,
  });
  const steps = await drain(userId, state, undefined, true);
  expect(steps).toContain("skeleton:skeleton");
  expect(steps.at(-1)).toBe("revise:script");
  const a = (await state()).artifacts.find((a) => a.kind === "script");
  expect(a?.candidate?.text).toBeTruthy();
  expect(a?.text).toBe(original);
});

it("多集故事按钮保留最近一份方案的集数和原话，更新后拒绝旧方案", async () => {
  const { userId } = await setup();
  const thread = "new-" + randomUUID(),
    sessionId = randomUUID();
  const read = () => readCreationConversation(userId, thread, sessionId);
  const proposal = async (title: string) => {
    const requestId = randomUUID();
    judge.mockResolvedValueOnce(
      JSON.stringify({
        mode: "discuss",
        scope: "writing",
        doneWhen: "三集故事",
        episodeCount: 3,
        storyIdea: true,
      })
    );
    classify.mockResolvedValueOnce(
      "《" +
        title +
        "》\n第一集她卖掉钟表，第二集姐姐从当铺买回来，第三集姐妹在修表铺见面，把钟表摆进橱窗，门外的父亲停下脚步。"
    );
    await submitCreationTurn(userId, {
      thread,
      sessionId,
      message: "请想一个三集故事，每集两分钟。",
      requestId,
    });
    await expect
      .poll(
        async () =>
          (await read()).turns.find((t) => t.id === requestId)?.receipt
            ?.storyProposal,
        { timeout: 5000 }
      )
      .toBe(true);
    return requestId;
  };
  const old = await proposal("旧表"),
    next = await proposal("当铺");
  const write = (proposalTurnId: string) =>
    submitCreationTurn(userId, {
      thread,
      sessionId,
      message: "按这个写成剧本",
      requestId: randomUUID(),
      proposalTurnId,
    });
  await expect(write(old)).rejects.toThrow("方案已更新");
  modelConfig.mockResolvedValueOnce(null);
  await write(next);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.status, { timeout: 5000 })
    .toBe("failed");
  const retry = (await read()).turns.at(-1)!;
  expect(retry.receipt?.retryDecision).toBe(true);
  expect(retry.proposalTurnId).toBe(next);
  await write(retry.proposalTurnId!);
  await expect
    .poll(async () => (await read()).run?.brief.episodeCount, { timeout: 5000 })
    .toBe(3);
  expect((await read()).run?.brief.requirements).toContain("《当铺》");
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.writingJobId)
    .toBeTruthy();
});

import { craftStory } from "../fixtures/screenplay-craft";
it("方案方向单独更新，保留原话和作者最后决定，重试与开写分别绑定当前卡", async () => {
  const { userId } = await setup();
  const common = { thread: "new-" + randomUUID(), sessionId: randomUUID() };
  const read = () =>
    readCreationConversation(userId, common.thread, common.sessionId);
  const message = "两分钟的家庭小故事，讲一回母亲和女儿的失约。";
  const original = randomUUID();
  judge.mockResolvedValueOnce(
    JSON.stringify({
      mode: "discuss",
      scope: "writing",
      storyIdea: true,
      doneWhen: "获得故事方案",
    })
  );
  classify.mockClear().mockResolvedValueOnce(JSON.stringify(craftStory));
  await submitCreationTurn(userId, { ...common, message, requestId: original });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.story?.angle)
    .toEqual(craftStory.angle);
  const angle = {
    ...craftStory.angle,
    source: "author" as const,
    payoff: ["一起上车"],
    avoid: ["说教"],
  };
  const edit = {
    ...common,
    proposalTurnId: original,
    proposalAngle: angle,
    message: "按新方向更新故事方案",
    requestId: randomUUID(),
  };
  await expect(
    submitCreationTurn(userId, { ...edit, proposalTurnId: undefined })
  ).rejects.toThrow();
  await expect(
    submitCreationTurn(userId, { ...edit, message: "按这个写成剧本" })
  ).rejects.toThrow();
  classify.mockResolvedValueOnce(
    JSON.stringify({ ...craftStory, ending: "两人一起上车" })
  );
  const sent = await submitCreationTurn(userId, edit);
  expect(await submitCreationTurn(userId, edit)).toEqual(sent);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.story?.angle)
    .toEqual(angle);
  expect((await read()).run).toBeNull();
  expect(classify).toHaveBeenCalledTimes(2);
  expect(classify.mock.calls.at(-1)![0][1].content).toContain("一起上车");
  await expect(
    submitCreationTurn(userId, { ...edit, requestId: randomUUID() })
  ).rejects.toThrow("方案已更新");
  const write = {
    ...common,
    proposalTurnId: edit.requestId,
    requestId: randomUUID(),
    message: "按这个写成剧本",
  };
  await submitCreationTurn(userId, write);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.writingJobId, {
      timeout: 5000,
    })
    .toBeTruthy();
  const run = (await read()).run!;
  expect(run.brief.storySources).toContainEqual({
    source: "author",
    messageId: original,
    text: message,
  });
  expect(run.brief.storySources).toContainEqual(
    expect.objectContaining({
      source: "choice",
      messageId: edit.requestId,
      text: expect.stringContaining("一起上车"),
    })
  );
  expect(run.brief.requirements).toContain(message);
  expect(run.brief.story?.angle).toEqual(angle);
  const workspace = await readWritingWorkspace(userId, run.writingWorkspaceId!);
  expect(workspace.settings.avoid).toContain("说教");
  expect(workspace.settings.storyBrief).toMatchObject({
    emotionalPromise: craftStory.emotionalPromise,
    sellingPoints: craftStory.sellingPoint,
  });
});
it("同次构思给两份不同方案，选第二份只存决定，不调用模型或开写", async () => {
  const { userId } = await setup();
  const common = { thread: "new-" + randomUUID(), sessionId: randomUUID() };
  const read = () =>
    readCreationConversation(userId, common.thread, common.sessionId);
  const original = randomUUID();
  judge.mockResolvedValueOnce(
    JSON.stringify({
      mode: "discuss",
      scope: "writing",
      storyIdea: true,
      storyOptions: 2,
      doneWhen: "比较不同剧情",
    })
  );
  const next = {
    ...craftStory,
    title: "最后一班",
    conflict: "母亲要带女儿去见父亲，女儿不肯",
    ending: "女儿替母亲按下车铃",
  };
  classify
    .mockClear()
    .mockResolvedValueOnce(JSON.stringify({ options: [craftStory, next] }));
  await submitCreationTurn(userId, {
    ...common,
    message: "给我两种不同的母女短剧方向",
    requestId: original,
  });
  await expect
    .poll(
      async () => (await read()).turns.at(-1)?.receipt?.storyOptions?.length
    )
    .toBe(2);
  const select = {
    ...common,
    proposalTurnId: original,
    proposalNumber: 2,
    message: "采用第 2 个故事方向",
    requestId: randomUUID(),
  };
  await expect(
    submitCreationTurn(userId, { ...select, proposalNumber: 3 })
  ).rejects.toThrow();
  await expect(
    submitCreationTurn(userId, {
      ...select,
      message: "按这个写成剧本",
      proposalNumber: undefined,
    })
  ).rejects.toThrow();
  await submitCreationTurn(userId, select);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.story?.title)
    .toBe(next.title);
  expect(classify).toHaveBeenCalledTimes(1);
  expect((await read()).run).toBeNull();
  await expect(
    submitCreationTurn(userId, { ...select, requestId: randomUUID() })
  ).rejects.toThrow();
});

const episodeCases = [
  "单集",
  "全剧",
  "复核画面通过",
  "复核画面有问题",
  "复核画面无效",
  "复核画面未知",
];
it.each(episodeCases)(
  "已审的上游节拍保留锁，导演按当前审核续写%s",
  async (mode) => {
    const { userId, thread, state, read, send, card } = await showBrief(2);
    await send({
      message: writingRequestMessages.confirm_brief,
      writingRequest: card,
    });
    await drain(userId, state, undefined, false, true);
    const before = await state();
    const beat = before.artifacts.find((a) => a.kind === "beats")!;
    const first = before.artifacts.find((a) => a.kind === "script")!;
    await prisma.writingArtifact.update({
      where: { id: beat.id },
      data: { locked: true },
    });
    const job = (await claimWritingJob(userId))!;
    const quote = "妹妹转动发条";
    const needs = mode !== "全剧";
    await commitWritingResult(job.id, job.leaseToken!, job.fence, {
      text: first.text,
      content: first.content,
      review: {
        status: needs ? "needs_review" : "pass",
        summary: "请核对妹妹的动机",
        dimensions: [],
        issues: needs
          ? [
              {
                severity: "warning",
                location: "第1集",
                message: "动机需要作者决定",
                repair: "author",
                status: "FIX_REQUIRED",
                evidence: quote,
                proposedChange: "请核对妹妹的动机",
              },
            ]
          : [],
        contentHash: first.contentHash,
        dependenciesHash: job.dependenciesHash,
        model: "test",
        createdAt: new Date().toISOString(),
        readManifest: [
          { id: first.revisionId, hash: first.contentHash, scope: "full" },
        ],
      },
    });
    if (needs) {
      const draft = await state();
      expect(draft.error).not.toContain("锁定");
      const notice = (await read()).writingNotice!;
      expect(notice.text).not.toContain("解锁");
      const request = notice.options?.find(
        (o) => o.request?.action === "write_episode"
      )?.request;
      expect(request).toMatchObject({
        action: "write_episode",
        episode: 2,
        version: draft.version,
      });
      const run = await readCreationRun(userId, thread);
      const op = {
        runId: thread,
        operation: { name: "continue_writing" as const },
        baseVersion: await observationVersion(userId, run),
      };
      await expect(
        callDirectorTool(userId, op, {
          executionGoal: true,
          episodeRequest: { ...request!, episode: 1 },
        })
      ).rejects.toThrow("范围");
      expect((await state()).activeJob).toBeNull();
      await send({
        message: writingRequestMessages.write_episode,
        writingRequest: request,
      });
      expect((await state()).runScope?.unitKeys).toEqual(["episode-2"]);
      await expect(
        callDirectorTool(userId, op, {
          executionGoal: true,
          episodeRequest: request,
        })
      ).rejects.toThrow();
    }
    const active = await state();
    expect(active.activeJob).toMatchObject({
      action: "outline",
      unitKey: "episode-2",
    });
    if (mode.startsWith("复核画面")) {
      await drain(userId, state, undefined, false, "beforeScript");
      const write = (await claimWritingJob(userId))!;
      const text =
        "2-1 内 日 钟表店\n△姐姐展开纸条，上面写着“表已修好”。妹妹取走旧表。\n妹妹：还给我。";
      await commitWritingResult(write.id, write.leaseToken!, write.fence, {
        text,
        content: { title: "归还旧表", text },
      });
      const draft = await state();
      const target = draft.artifacts.find(
        (a) => a.kind === "script" && a.unitKey === "episode-2"
      )!;
      const check = (await claimWritingJob(userId))!;
      // 模拟已用完两轮自动修订的旧稿，只有这次画面复核由当前代码执行。
      const stored = await prisma.writingRevision.findUniqueOrThrow({
        where: { id: target.revisionId },
      });
      await prisma.writingRevision.update({
        where: { id: stored.id },
        data: {
          inputManifest: {
            ...(stored.inputManifest as Prisma.JsonObject),
            automaticRevisionDepth: 2,
          },
        },
      });
      const old = previousPictureCheck(text, draft.settings.writingAgentId);
      const hash = stableHash({
        revisionId: target.revisionId,
        dependenciesHash: check.dependenciesHash,
        ...old,
      });
      const attempt = await prisma.writingAttempt.create({
        data: {
          jobId: check.id,
          number: 1,
          status: "RESPONSE_SAVED",
          fence: check.fence,
          model: "test",
          configId: "test",
          inputHash: "wrong",
        },
      });
      const report = recordReadthrough(
        {
          status: "pass",
          summary: "主审核通过",
          dimensions: STORY_DOCTOR_DIMENSIONS.map(([key, label]) => ({
            key,
            label,
            status: "PASS",
            score: 9,
            reason: "有原句",
            evidence: ["姐姐展开纸条"],
          })),
          issues: [],
          contentHash: target.contentHash,
          dependenciesHash: check.dependenciesHash,
          model: "test",
          createdAt: new Date().toISOString(),
          readManifest: [
            { id: target.revisionId, hash: target.contentHash, scope: "full" },
          ],
          quality: {
            protocol: 2,
            revisionId: target.revisionId,
            version: target.revisionNumber!,
            coveredEpisodes: [2],
            chains: [],
            counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
            keyIssueIds: [],
            repairOrder: [],
            nextStage: "ready",
          },
        },
        target,
        old,
        JSON.stringify({
          conflict: "旧表",
          answer: "纸条没写完",
          quote: "姐姐展开纸条",
          fix: "交代纸条内容",
        })
      );
      report.summary += "\n只听声音 · 还表\n妹妹要回表。";
      await commitWritingResult(check.id, check.leaseToken!, check.fence, {
        text,
        content: target.content,
        review: report,
      });
      expect((await state()).pictureRecheck).toBeUndefined();
      await prisma.writingAttempt.update({
        where: { id: attempt.id },
        data: { inputHash: hash },
      });
      const pending = await state();
      expect(pending.activeJob).toBeNull();
      const notice = (await read()).writingNotice!;
      const req = notice.options?.[0].request;
      expect(req, notice.title).toMatchObject({
        action: "recheck_pictures",
        episode: 2,
        revisionId: target.revisionId,
        jobId: check.id,
      });
      expect(notice.saved?.href).toContain("unit=episode-2");
      expect(notice.options?.map((o) => o.label).join("")).not.toContain(
        "第 1 集"
      );
      const run = await readCreationRun(userId, thread);
      if (!run) throw new Error("缺少本次创作会话");
      expect(
        await writingContinuation(userId, run, pending, { thread })
      ).toBeUndefined();
      const op = {
        runId: thread,
        operation: { name: "continue_writing" as const },
        baseVersion: await observationVersion(userId, run),
      };
      await expect(
        callDirectorTool(userId, op, {
          executionGoal: true,
          episodeRequest: { ...req!, episode: 1 },
        })
      ).rejects.toThrow("范围");
      await send({
        message: writingRequestMessages.recheck_pictures,
        writingRequest: req,
      });
      expect((await read()).writingNotice?.title).toBe("正在核对第 2 集画面");
      const pass = mode === "复核画面通过",
        unknown = mode === "复核画面未知",
        invalid = mode === "复核画面无效" || unknown;
      classify.mockClear();
      if (unknown) classify.mockRejectedValueOnce(new Error("model offline"));
      else
        classify.mockResolvedValueOnce(
          JSON.stringify({
            conflict: "旧表",
            answer: "妹妹取回表",
            quote: invalid ? "无关原句" : "表已修好",
            fix: pass ? "" : "补动作",
          })
        );
      expect(await runOneWritingJob(userId)).toBe(true);
      const saved = await state();
      expect(classify, saved.error ?? "").toHaveBeenCalledTimes(1);
      expect(classify.mock.calls[0][0][1].content).toContain(
        "“表已修好”。妹妹取走旧表。"
      );
      expect(classify.mock.calls[0][1].purpose).toBe("readthrough_pictures");
      expect(saved.activeJob).toBeNull();
      expect(saved.budgetUsed).toBe(pending.budgetUsed + 1);
      expect(saved.runScope).toEqual(pending.runScope);
      expect(saved.pictureRecheck).toBeUndefined();
      expect(saved.status, saved.error ?? "").toBe(
        unknown ? "unknown" : pass ? "scope_completed" : "needs_review"
      );
      if (unknown) {
        const blocked = (await read()).writingNotice!;
        expect(blocked.title).toContain("画面复核");
        expect(blocked.request?.action).toBe("stop_unknown");
      }
      expect(saved.artifacts.find((a) => a.id === beat.id)?.locked).toBe(true);
      const prior = pending.artifacts.find((a) => a.id === first.id)!;
      expect(saved.artifacts.find((a) => a.id === first.id)?.review?.id).toBe(
        prior.review?.id
      );
      const script = saved.artifacts.find((a) => a.id === target.id)!;
      expect(script.revisionId).toBe(target.revisionId);
      expect(script.text).toBe(text);
      expect(script.review?.summary).toContain("只听声音 · 还表");
      expect(script.review?.quality?.counts.P1).toBe(pass ? 0 : 1);
      expect(script.review?.summary.includes("纸条没写完")).toBe(invalid);
      expect(
        await prisma.writingReview.count({
          where: { revisionId: target.revisionId },
        })
      ).toBe(invalid ? 1 : 2);
      await expect(
        callDirectorTool(userId, op, {
          executionGoal: true,
          episodeRequest: req,
        })
      ).rejects.toThrow();
      return;
    }
    const steps = await drain(userId, state);
    expect(steps).toContain("script:script");
    const after = await state();
    expect(after.artifacts.find((a) => a.id === beat.id)).toMatchObject({
      locked: true,
      revisionId: beat.revisionId,
    });
    expect(after.artifacts.find((a) => a.id === first.id)).toMatchObject({
      revisionId: first.revisionId,
      review: { status: needs ? "needs_review" : "pass" },
    });
    expect(
      after.artifacts.some(
        (a) => a.unitKey === "episode-2" && a.kind === "script" && a.text
      )
    ).toBe(true);
    if (needs) {
      expect(steps).not.toContain("final_review:plan");
      expect(after.status).toBe("scope_completed");
      const complete = (await read()).writingNotice!;
      expect(complete.title).toContain("第 2 集正文已写完");
      expect(complete.options?.[0]).toMatchObject({
        label: "查看第 1 集审核意见",
        href: expect.stringContaining("stage=review&unit=episode-1"),
      });
      expect(complete.options?.[0].request).toBeUndefined();
      expect(complete.episodes?.map((e) => e.stage)).toEqual([
        "script",
        "storyboard",
      ]);
      expect(
        await prisma.directorEvent.count({
          where: {
            directorRunId: directorId(userId, thread),
            actionTaken: "writing_scope_completed",
          },
        })
      ).toBe(1);
    } else expect(steps).toContain("final_review:plan");
  }
);

it("两轮修订解决旧问题后，独立审读的新歧义只再局部修订一次", async () => {
  const { userId, state, revised, recheck, quote } =
    await reviseAfterScriptSupplement();
  const beat = (await state()).artifacts.find((a) => a.kind === "beats")!;
  await prisma.writingArtifact.update({
    where: { id: beat.id },
    data: { locked: true },
  });
  classify.mockResolvedValueOnce(recheck("有缺陷"));
  await runOneWritingJob(userId);
  const edit = (await claimWritingJob(userId))!;
  expect(edit.action).toBe("revise");
  const text = revised.text.replace("妹妹转动发条。", "妹妹接过表，转动发条。");
  await commitWritingResult(edit.id, edit.leaseToken!, edit.fence, {
    text,
    content: { ...revised.content, text },
  });
  const second = (await state()).artifacts.find((a) => a.kind === "script")!;
  expect(second.automaticRevisionDepth).toBe(2);
  const review = async (revisionId: string) => {
    classify.mockResolvedValueOnce(
      recheck("通过").replaceAll(revised.revisionId, revisionId)
    );
    for (const excerpt of [quote, "你还愿意修吗？"])
      classify.mockResolvedValueOnce(
        JSON.stringify({
          conflict: "修表",
          answer: "听众无法判断两人的关系",
          quote: excerpt,
          fix: excerpt === quote ? "" : "将两人改为师徒",
        })
      );
    await runOneWritingJob(userId);
  };
  await review(second.revisionId);
  const third = await state();
  expect(third.activeJob, third.error ?? "").toMatchObject({
    action: "revise",
    artifactKind: "script",
    targetRevisionId: second.revisionId,
  });
  const job = (await claimWritingJob(userId))!;
  expect(readWritingRevisionJob(job.snapshot).directorDraftRepair).toBe(
    "revise"
  );
  const context = await buildWritingGenerationContext(
    prisma,
    userId,
    third.id,
    "revise",
    "script",
    second.unitKey
  );
  const payload = preflightWritingGeneration({
    ...context,
    directorDraftRepair: "revise",
  }).built.payload;
  expect(JSON.stringify(payload.revisionIssues)).toContain("已确认的人物关系");
  expect(JSON.stringify(payload.previousReview)).not.toContain(
    "将两人改为师徒"
  );
  expect(
    third.artifacts.find((a) => a.id === second.id)?.review?.issues.at(-1)
      ?.proposedChange
  ).toBe("将两人改为师徒");
  const changed = text.replace("你还愿意修吗？", "妹妹，你还愿意修吗？");
  await commitWritingResult(job.id, job.leaseToken!, job.fence, {
    text: changed,
    content: { ...second.content, text: changed },
  });
  const last = (await state()).artifacts.find((a) => a.id === second.id)!;
  expect(last.automaticRevisionDepth).toBe(3);
  await review(last.revisionId);
  const done = await state();
  expect(done.activeJob).toBeNull();
  expect(done.directorDraftRepair).toBeUndefined();
  expect(done.artifacts.find((a) => a.id === beat.id)).toMatchObject({
    locked: true,
    revisionId: beat.revisionId,
  });
  expect(done.artifacts.find((a) => a.id === second.id)?.review?.status).toBe(
    "needs_review"
  );
});
