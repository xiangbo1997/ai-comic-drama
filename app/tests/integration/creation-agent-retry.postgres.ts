import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { DramaResearchInputZ } from "@/lib/drama-market-research";
import { buildDramaScriptUserPrompt } from "@/lib/prompts/agent-prompts";
import {
  DramaScriptReviewError,
  generateDramaScript,
  reviewDramaScript,
} from "@/services/drama-script";
import { unavailableDramaHookReview } from "@/lib/drama-hook-review";
import type { DramaScriptArtifact } from "@/types/drama";
import {
  hookReferenceVerdict,
  hookScript,
  hookVerdict,
} from "../fixtures/drama-hooks";
import { validateDramaHookReview } from "@/lib/drama-hook-review";
import { chatCompletion } from "@/services/ai";
import { persistCreationArtifacts } from "@/services/creation-agent-artifacts";
import {
  readCreationRun,
  retryCreationRun,
  runOneCreationTask,
  stopCreationRun,
  sweepCreationAgentTasks,
} from "@/services/creation-agent";

vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({})),
}));
vi.mock("@/services/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ai")>()),
  chatCompletion: vi.fn(),
}));
vi.mock("@/services/drama-script", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/drama-script")>()),
  generateDramaScript: vi.fn(),
  reviewDramaScript: vi.fn(),
}));
vi.mock("@/services/creation-agent-artifacts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/services/creation-agent-artifacts")
  >()),
  persistCreationArtifacts: vi.fn(),
}));

afterAll(() => prisma.$disconnect());

function thirtySecondScript() {
  const script = hookScript();
  script.durationSec = 30;
  script.scenes[2].durationSec += 10;
  return script;
}

async function createOwner() {
  const { id } = await prisma.user.create({
    data: { email: `${randomUUID()}@example.com`, password: "fixture" },
  });
  return id;
}

async function makeHookRetryDue(id: string) {
  await prisma.$executeRaw`
    UPDATE "GenerationTask" SET output = jsonb_set(output, '{leaseUntil}', '0')
    WHERE id = ${id}
  `;
}

it("恢复旧任务的无效报告，按有效意见修稿并审核新版本", async () => {
  const userId = await createOwner();
  const script = thirtySecondScript();
  const meta = { reviewedAt: new Date().toISOString(), model: "test" };
  const invalid = hookVerdict();
  invalid.dimensions[3].evidence = [];
  const original = {
    ...script,
    hookReview: validateDramaHookReview(script, invalid, meta),
  };
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: "creation_agent",
        userId,
        brief: {
          title: "恢复旧任务",
          requirements: "主人公核对欠款凭证后继续追问账户变动",
          episodeCount: 1,
          seconds: 30,
        },
      },
      output: {
        status: "queued",
        hookRetry: {
          round: 24,
          feedback: original.hookReview.issues.join("\n"),
        },
        hookDrafts: [
          {
            episode: 1,
            artifact: JSON.parse(
              JSON.stringify(original)
            ) as Prisma.InputJsonObject,
          },
        ],
      },
    },
  });
  const actual = await vi.importActual<
    typeof import("@/services/drama-script")
  >("@/services/drama-script");
  const review = vi
    .mocked(reviewDramaScript)
    .mockReset()
    .mockImplementation(actual.reviewDramaScript);
  const write = vi.mocked(generateDramaScript).mockReset();
  const model = vi.mocked(chatCompletion).mockReset();
  const save = vi.mocked(persistCreationArtifacts).mockReset();
  const recovered = hookReferenceVerdict();
  recovered.dimensions[3].verdict = "NEEDS_REVISION";
  recovered.dimensions[3].reason =
    "在结尾动作中补上查收款账号变更时间的明确请求";
  model.mockResolvedValueOnce(JSON.stringify(recovered));
  model.mockResolvedValueOnce(JSON.stringify(hookVerdict()));
  write.mockImplementationOnce(async (_input, config, options) => {
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: "writing",
      hookRecovery: "revise",
      completedEpisodes: 0,
    });
    const draft = options?.hookRevision?.draft;
    expect(draft?.hookReview?.status).toBe("NEEDS_REVISION");
    expect(draft?.hookReview?.inputFingerprint).toBe(
      original.hookReview.inputFingerprint
    );
    expect(options?.hookRevision?.feedback).toContain(
      recovered.dimensions[3].reason
    );
    const revision = thirtySecondScript();
    revision.scenes[3].actionBeat += "，请经办人确认账号变更时间";
    return actual.reviewDramaScript(
      revision,
      config,
      options?.repairInvalidReport
    );
  });
  save.mockResolvedValueOnce({
    screenplayId: "script",
    storyboardId: "board",
    episodes: [],
  });
  try {
    await runOneCreationTask(row.id);
    expect(write).toHaveBeenCalledTimes(1);
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: "ready",
      hookReviewedEpisode: 1,
    });
    const output = (
      await prisma.generationTask.findUnique({ where: { id: row.id } })
    )?.output;
    expect(output).toMatchObject({
      hookDrafts: [
        { episode: 1, artifact: original },
        { episode: 1, artifact: { hookReview: { status: "NEEDS_REVISION" } } },
        {
          episode: 1,
          artifact: {
            hookReview: {
              status: "PASS",
              inputFingerprint: expect.not.stringMatching(
                original.hookReview.inputFingerprint
              ),
            },
          },
        },
      ],
    });
    expect(model).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    review.mockReset();
    await prisma.generationTask.delete({ where: { id: row.id } });
  }
});

it("模型超时后保留检查点并自动排队重试", async () => {
  const userId = await createOwner();
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: "creation_agent",
        userId,
        brief: {
          title: "超时恢复",
          requirements: "一位母亲保护自己的房产凭证",
          episodeCount: 1,
          seconds: 30,
        },
      },
      output: { status: "writing", checkpoint: { episodes: [], assets: [] } },
    },
  });
  const write = vi.mocked(generateDramaScript).mockReset();
  write.mockRejectedValueOnce(
    new Error("LLM chatCompletion timeout (300000ms)")
  );
  try {
    await runOneCreationTask(row.id);
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: "queued",
      hookRetry: {
        round: 1,
        feedback: "模型调用超时，已保留当前检查点并安排自动重试。",
      },
      completedEpisodes: 0,
    });
  } finally {
    await prisma.generationTask.delete({ where: { id: row.id } });
  }
});

it("连续超时有界，保留检查点和可重试回执，后台不再盲目重试", async () => {
  const userId = await createOwner();
  const checkpoint = { episodes: [], assets: [] };
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: "creation_agent",
        userId,
        brief: {
          title: "多次超时",
          requirements: "一位母亲保护自己的房产凭证",
          episodeCount: 1,
          seconds: 30,
        },
      },
      output: { status: "writing", checkpoint, episodeRecoveries: 5 },
    },
  });
  const write = vi
    .mocked(generateDramaScript)
    .mockReset()
    .mockRejectedValue(new Error("LLM chatCompletion timeout (300000ms)"));
  try {
    await runOneCreationTask(row.id);
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: "queued",
    });
    await makeHookRetryDue(row.id);
    await runOneCreationTask(row.id);
    await runOneCreationTask(row.id);
    expect(write).toHaveBeenCalledTimes(2);
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: "failed",
      error: expect.stringContaining("超时"),
      retry: { phase: "writing" },
    });
    expect(
      (await prisma.generationTask.findUniqueOrThrow({ where: { id: row.id } }))
        .output
    ).toMatchObject({ checkpoint });
  } finally {
    write.mockReset();
    await prisma.generationTask.delete({ where: { id: row.id } });
  }
});
it.each([true, false])("首次审核退回自动修订，复审通过=%s", async (passes) => {
  const userId = await createOwner();
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: "creation_agent",
        userId,
        brief: {
          title: "自动修复因果",
          requirements: "主人公查清导致店铺停业的账目",
          seconds: 30,
        },
      },
    },
  });
  const meta = { reviewedAt: new Date().toISOString(), model: "test" };
  const script = thirtySecondScript();
  const failedVerdict = hookVerdict();
  failedVerdict.dimensions[3].verdict = "NEEDS_REVISION";
  failedVerdict.dimensions[3].reason = "两处事件同指一物，镜间缺少行动触发";
  const original = {
    ...script,
    hookReview: validateDramaHookReview(script, failedVerdict, meta),
  };
  const amended = thirtySecondScript();
  amended.scenes[3].actionBeat += "，请经办人确认账号变更时间";
  const reviewed = {
    ...amended,
    hookReview: validateDramaHookReview(
      amended,
      passes ? hookVerdict() : failedVerdict,
      meta
    ),
  };
  const write = vi.mocked(generateDramaScript).mockReset();
  const save = vi.mocked(persistCreationArtifacts).mockReset();
  write.mockRejectedValueOnce(new DramaScriptReviewError(original));
  write.mockImplementationOnce(async () => {
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: "writing",
      hookRecovery: "revise",
      completedEpisodes: 0,
    });
    expect(
      (await prisma.generationTask.findUnique({ where: { id: row.id } }))
        ?.output
    ).toMatchObject({ hookDrafts: [{ episode: 1, artifact: original }] });
    if (!passes) throw new DramaScriptReviewError(reviewed);
    return reviewed;
  });
  save.mockResolvedValueOnce({
    screenplayId: "script",
    storyboardId: "board",
    episodes: [],
  });
  try {
    await runOneCreationTask(row.id);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1][2]?.hookRevision).toMatchObject({
      feedback: expect.stringContaining("镜间缺少行动触发"),
      draft: original,
    });
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: passes ? "ready" : "queued",
      ...(passes && { hookReviewedEpisode: 1 }),
    });
    expect(save).toHaveBeenCalledTimes(passes ? 1 : 0);
    if (!passes) {
      expect(await stopCreationRun(userId, row.id)).toMatchObject({
        status: "stopped",
      });
      await makeHookRetryDue(row.id);
      await sweepCreationAgentTasks();
      expect(await readCreationRun(userId, row.id)).toMatchObject({
        status: "stopped",
      });
      expect(write).toHaveBeenCalledTimes(2);
    }
    expect(
      (await prisma.generationTask.findUnique({ where: { id: row.id } }))
        ?.output
    ).toMatchObject({
      hookDrafts: [
        { episode: 1, artifact: original },
        { episode: 1, artifact: reviewed },
      ],
    });
  } finally {
    await prisma.generationTask.delete({ where: { id: row.id } });
  }
});

it("复用成功分集，重试保存跳过模型，旧重试令牌不能再次运行", async () => {
  const userId = await createOwner();
  const brief = {
    title: "分集重试",
    requirements: "一位店主重新拾起旧日梦想的完整故事",
    audience: "大众现实向",
    style: "现实风格",
    aspectRatio: "9:16",
    episodeCount: 2,
    seconds: 30,
  };
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: "creation_agent",
        userId,
        brief,
        configId: "config",
        modelId: "model",
      },
    },
  });
  const artifact = {
    scenes: [
      {
        title: "店内",
        description: "老板推开店门，取出包好的账本放在柜台上",
        durationSec: 30,
      },
    ],
  } as Awaited<ReturnType<typeof generateDramaScript>>;
  const script = vi.mocked(generateDramaScript).mockReset();
  script
    .mockResolvedValueOnce(artifact)
    .mockRejectedValueOnce(new Error("第二集生成失败"))
    .mockResolvedValueOnce(artifact);
  const save = vi.mocked(persistCreationArtifacts).mockReset();
  save
    .mockRejectedValueOnce(new Error("模拟数据库保存失败"))
    .mockResolvedValueOnce({
      screenplayId: "screenplay",
      storyboardId: "storyboard",
      episodes: [],
    });
  try {
    await runOneCreationTask(row.id);
    const first = await readCreationRun(userId, row.id);
    expect(first, first?.error ?? undefined).toMatchObject({
      status: "failed",
      completedEpisodes: 1,
      retry: { phase: "writing" },
    });
    expect(
      await retryCreationRun(randomUUID(), row.id, first!.retry!.token)
    ).toBeNull();
    await retryCreationRun(userId, row.id, first!.retry!.token);
    await vi.waitFor(
      async () =>
        expect(await readCreationRun(userId, row.id)).toMatchObject({
          status: "failed",
          completedEpisodes: 2,
          retry: { phase: "saving" },
        }),
      { timeout: 10_000 }
    );
    const second = await readCreationRun(userId, row.id);
    expect(
      await retryCreationRun(userId, row.id, first!.retry!.token)
    ).toMatchObject({ status: "failed" });
    await retryCreationRun(userId, row.id, second!.retry!.token);
    await vi.waitFor(
      async () =>
        expect(await readCreationRun(userId, row.id)).toMatchObject({
          status: "ready",
        }),
      { timeout: 10_000 }
    );
    expect(script).toHaveBeenCalledTimes(3);
    expect(script.mock.calls[2][0].worldview).toContain("第2集");
    expect(save).toHaveBeenCalledTimes(2);
    expect(
      save.mock.calls[1][4].episodes.map((episode) => episode.title)
    ).toEqual(["第1集", "第2集"]);
  } finally {
    await prisma.generationTask.delete({ where: { id: row.id } });
  }
});

it("十集续写时前情只交给编剧，市场调研不携带前作正文", async () => {
  const userId = await createOwner();
  const brief = {
    title: "旧街",
    requirements: "母女重开老店，十集内解决租约分歧",
    episodeCount: 10,
    seconds: 30,
  };
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: "creation_agent",
        configId: "config",
        modelId: "model",
        userId,
        brief,
      },
    },
  });
  const write = vi.mocked(generateDramaScript).mockReset();
  const save = vi.mocked(persistCreationArtifacts).mockReset();
  save.mockResolvedValueOnce({
    screenplayId: "script",
    storyboardId: "board",
    episodes: [],
  });
  for (let i = 1; i <= 10; i++) {
    write.mockResolvedValueOnce({
      ...thirtySecondScript(),
      scenes: [
        {
          ...thirtySecondScript().scenes[0],
          description: "老店开门。".repeat(310) + `第${i}本账交给女儿`,
          durationSec: 30,
        },
      ],
    });
  }
  try {
    await runOneCreationTask(row.id);
    expect(write).toHaveBeenCalledTimes(10);
    const [last] = write.mock.calls[9];
    const research = DramaResearchInputZ.parse(last);
    expect(research.worldview).toContain("请生成第10集");
    expect(research.worldview).not.toContain("老店开门");
    expect(write.mock.calls[0][0].platformContext).toBeUndefined();
    const prompt = buildDramaScriptUserPrompt(last);
    expect(prompt).toContain(brief.requirements);
    for (let i = 1; i <= 9; i++) expect(prompt).toContain(`第${i}本账交给女儿`);
    expect(prompt).not.toContain("第10本账交给女儿");
  } finally {
    await prisma.generationTask.delete({ where: { id: row.id } });
  }
});

it("自动修订多轮并在审核未知时等待，工作进程随后只重审新版", async () => {
  const userId = await createOwner();
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: "creation_agent",
        userId,
        brief: {
          title: "原稿重试",
          requirements: "一位屋主拒绝卖房并追问还款来由",
          seconds: 30,
          episodeCount: 2,
        },
      },
    },
  });
  const script = vi.mocked(generateDramaScript).mockReset();
  const review = vi.mocked(reviewDramaScript).mockReset();
  const save = vi.mocked(persistCreationArtifacts).mockReset();
  const artifact = {
    scenes: [
      { title: "院门", description: "屋主撕下售房贴纸", durationSec: 30 },
    ],
  } as DramaScriptArtifact;
  const meta = { reviewedAt: new Date().toISOString(), model: "test" };
  const original = {
    ...artifact,
    hookReview: unavailableDramaHookReview(
      artifact,
      ["补上拒售与追问的因果"],
      meta,
      "NEEDS_REVISION"
    ),
  };
  const amended = {
    ...artifact,
    scenes: [
      {
        ...artifact.scenes[0],
        description: "屋主撕下售房贴纸，中介当场取消委托",
      },
    ],
  };
  const stillRejected = {
    ...artifact,
    hookReview: unavailableDramaHookReview(
      artifact,
      ["第二轮意见"],
      meta,
      "NEEDS_REVISION"
    ),
  };
  const waitingForReview = {
    ...amended,
    hookReview: unavailableDramaHookReview(amended, ["审核暂不可用"], meta),
  };
  const approved = {
    ...amended,
    hookReview: {
      ...waitingForReview.hookReview,
      status: "PASS" as const,
      pass: true,
      issues: [],
      summary: "复审通过",
    },
  };
  script
    .mockRejectedValueOnce(new DramaScriptReviewError(original))
    .mockRejectedValueOnce(new DramaScriptReviewError(stillRejected))
    .mockRejectedValueOnce(new DramaScriptReviewError(waitingForReview))
    .mockImplementationOnce(async (input, _config, options) => {
      expect(input.worldview).toContain("请生成第2集");
      expect(options?.hookRevision).toBeUndefined();
      const running = await readCreationRun(userId, row.id);
      expect(running).toMatchObject({
        completedEpisodes: 1,
        hookReviewedEpisode: 1,
        writingWorkspaceId: expect.any(String),
      });
      const workspace = await prisma.writingWorkspace.findUniqueOrThrow({
        where: { id: running?.writingWorkspaceId },
        include: { artifacts: { include: { currentRevision: true } } },
      });
      expect(workspace.settings).toMatchObject({
        requirements: "一位屋主拒绝卖房并追问还款来由",
      });
      expect(
        workspace.artifacts.find(({ kind }) => kind === "script")
      ).toMatchObject({
        unitKey: "episode-1",
        currentRevision: {
          text: expect.stringContaining("中介当场取消委托"),
          inputManifest: { hookReview: { status: "PASS" } },
        },
      });
      expect(input.platformContext).toContain("中介当场取消委托");
      return approved;
    });
  review.mockResolvedValueOnce(approved);
  save.mockResolvedValueOnce({
    screenplayId: "script",
    storyboardId: "board",
    episodes: [],
  });

  try {
    await runOneCreationTask(row.id);
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: "queued",
      hookRecovery: "revise",
      completedEpisodes: 0,
      hookRetry: { round: 2, feedback: "第二轮意见" },
    });
    expect(script.mock.calls[1][2]).toEqual({
      userId,
      repairInvalidReport: true,
      hookRevision: expect.objectContaining({
        feedback: "补上拒售与追问的因果",
        draft: original,
        history: expect.arrayContaining([
          expect.objectContaining({ attempt: 1 }),
        ]),
      }),
    });
    await runOneCreationTask(row.id);
    expect(script).toHaveBeenCalledTimes(2);
    await makeHookRetryDue(row.id);
    await sweepCreationAgentTasks();
    await vi.waitFor(async () =>
      expect(await readCreationRun(userId, row.id)).toMatchObject({
        status: "queued",
        hookRecovery: "review",
        hookRetry: { round: 3, feedback: "审核暂不可用" },
        completedEpisodes: 0,
      })
    );
    expect(script.mock.calls[2][2]).toEqual({
      userId,
      repairInvalidReport: true,
      hookRevision: expect.objectContaining({
        feedback: "第二轮意见",
        draft: stillRejected,
        history: expect.arrayContaining([
          expect.objectContaining({ attempt: 1 }),
          expect.objectContaining({ attempt: 2 }),
        ]),
      }),
    });
    await makeHookRetryDue(row.id);
    await Promise.all([runOneCreationTask(row.id), runOneCreationTask(row.id)]);
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: "ready",
      hookReviewedEpisode: 1,
    });
    expect(script).toHaveBeenCalledTimes(4);
    expect(save.mock.calls[0][4].episodes).toHaveLength(2);

    expect(review).toHaveBeenCalledTimes(1);
    expect(review.mock.calls[0][0]).toEqual(waitingForReview);
    expect(original.hookReview.inputFingerprint).not.toBe(
      waitingForReview.hookReview.inputFingerprint
    );
    expect(
      (await prisma.generationTask.findUnique({ where: { id: row.id } }))
        ?.output
    ).toMatchObject({
      hookDrafts: [
        { episode: 1, artifact: original },
        { episode: 1, artifact: stillRejected },
        { episode: 1, artifact: waitingForReview },
        { episode: 1, artifact: approved },
      ],
    });
    expect(
      (await readCreationRun(userId, row.id))?.hookRecovery
    ).toBeUndefined();
  } finally {
    await prisma.generationTask.delete({ where: { id: row.id } });
  }
});

it("历史任务原稿缺失时把已有审核意见用于失败集重写", async () => {
  const userId = await createOwner();
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "FAILED",
      input: {
        kind: "creation_agent",
        userId,
        brief: {
          title: "历史任务",
          requirements: "一位屋主拒绝卖房并追问还款来由",
          seconds: 30,
        },
      },
      output: {
        status: "failed",
        error: "钩子审核未通过，稿件保留待修：ending_bridge：补齐拒售后的触发",
        retry: { phase: "writing", token: "old" },
        checkpoint: { episodes: [], assets: [] },
      },
    },
  });
  const script = vi.mocked(generateDramaScript).mockReset();
  script.mockRejectedValueOnce(new Error("第二次模型调用暂不可用"));
  try {
    expect(await readCreationRun(userId, row.id)).toMatchObject({
      status: "failed",
      hookRecovery: "rewrite",
    });
    await retryCreationRun(userId, row.id, "old");
    await vi.waitFor(async () =>
      expect(await readCreationRun(userId, row.id)).toMatchObject({
        status: "failed",
        hookRecovery: "rewrite",
        error: "第二次模型调用暂不可用",
      })
    );
    expect(script.mock.calls[0][2]).toEqual({
      userId,
      repairInvalidReport: true,
      hookRevision: expect.objectContaining({
        feedback: "ending_bridge：补齐拒售后的触发",
        history: [],
      }),
    });
  } finally {
    await prisma.generationTask.delete({ where: { id: row.id } });
  }
});

it("只因旧固定时长退回的已审稿按新选择恢复，完整保存对白并显示制作提示", async () => {
  const userId = await createOwner();
  const token = randomUUID();
  const draft = hookScript();
  draft.durationSec = 75;
  draft.scenes.forEach((s, i) => {
    s.durationSec = [4, 32, 34, 5][i];
  });
  draft.scenes[1].dialogue = "问".repeat(264);
  draft.hookReview = validateDramaHookReview(draft, hookVerdict(), {
    reviewedAt: new Date().toISOString(),
    model: "test",
  });
  expect(draft.hookReview.status).toBe("PASS");
  const feedback = "第 1 集时长为 75 秒，目标 90 秒，且口播至少需要 111 秒";
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "FAILED",
      input: {
        kind: "creation_agent",
        userId,
        brief: {
          title: "收据",
          requirements: "核对收据后的母亲亲自追查转账记录。",
          episodeCount: 1,
          seconds: 90,
        },
      },
      output: {
        status: "failed",
        retry: { phase: "writing", token },
        hookRetry: { round: 6, feedback },
        hookFeedback: feedback,
        hookDrafts: [
          { episode: 1, artifact: JSON.parse(JSON.stringify(draft)) },
        ],
      },
    },
  });
  const write = vi.mocked(generateDramaScript).mockReset();
  const save = vi.mocked(persistCreationArtifacts).mockReset();
  const actual = await vi.importActual<
    typeof import("@/services/creation-agent-artifacts")
  >("@/services/creation-agent-artifacts");
  save.mockImplementationOnce(actual.persistCreationArtifacts);
  try {
    const timing = { seconds: 75, secondsRange: { min: 60, max: 90 } };
    await retryCreationRun(userId, row.id, "stale", timing);
    expect(
      (await readCreationRun(userId, row.id))?.brief.secondsRange
    ).toBeUndefined();
    await retryCreationRun(userId, row.id, token, timing);
    const read = () => readCreationRun(userId, row.id);
    await expect
      .poll(async () => (await read())?.status, { timeout: 8000 })
      .not.toMatch(/queued|writing|saving/);
    expect(await read()).toMatchObject({
      status: "ready",
      brief: timing,
      timingNotes: [
        expect.stringMatching(/镜头合计 75 秒.*口播估计约 111 秒.*制作前/u),
      ],
    });
    expect(write).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][4].episodes[0].shots[1].dialogue).toBe(
      draft.scenes[1].dialogue
    );
    expect(
      (await prisma.generationTask.findUniqueOrThrow({ where: { id: row.id } }))
        .input
    ).toMatchObject({ brief: { seconds: 90 } });
  } finally {
    write.mockReset();
    save.mockReset();
  }
});
