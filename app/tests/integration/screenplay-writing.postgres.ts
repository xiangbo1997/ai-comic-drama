import { writingStorySettings } from "@/lib/screenplay/settings";
import { dramaticBeat } from "../fixtures/screenplay-craft";
import { exportWritingDocument } from "@/services/screenplay/export";
import { directorSkeletonStep } from "@/services/director/tools/writing";
import { parseWritingScriptDownload } from "@/lib/screenplay/script-file";
import { readScreenplayStoryboardSource } from "@/lib/screenplay/storyboard-source";
import { writingBaselineSettings } from "@/lib/screenplay/story-requirements";
import { TimeoutAbortError } from "@/services/ai/abort";
import { TruncatedOutputError } from "@/services/ai/errors";
import { chatCompletion } from "@/services/ai";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import {
  deletePersonalWritingSkill,
  listPersonalWritingSkills,
  savePersonalWritingSkill,
} from "@/services/screenplay/personal-skills";
import {
  defaultWritingSettings,
  WritingPlanZ,
} from "@/lib/screenplay/contracts";
import { formatWritingPlan } from "@/lib/screenplay/story-dependencies";
import {
  listBuiltinWritingSkills,
  mutateBuiltinWritingSkill,
  resolveBuiltinWritingSkills,
} from "@/services/screenplay/builtin-skills";
import {
  applyWritingRequirementsSuggestions,
  createWritingWorkspace,
  importWritingScript,
  readWritingWorkspace,
  startWritingJob,
  saveWritingScriptDraft,
  editWritingArtifact,
  pauseWritingWorkspace,
  resumeWritingWorkspace,
  updateWritingWorkspace,
  saveWritingAuthor,
  addWritingReference,
  deleteWritingReference,
  readWritingReference,
  listWritingWorkspaces,
  computeWritingDependencies,
  buildWritingGenerationContext,
} from "@/services/screenplay/store";
import {
  claimWritingJob,
  commitWritingResult,
  recoverWritingLeases,
  runOneWritingJob,
} from "@/services/screenplay/worker";
import { stableHash } from "@/lib/stable-hash";
import { writingRepairBatch } from "@/services/screenplay/repair-batch";
import {
  generateWritingArtifact,
  preflightWritingGeneration,
} from "@/services/screenplay/generation";
import type {
  WritingArtifactSnapshot,
  WritingEngineResult,
  WritingReview,
} from "@/lib/screenplay/types";
import {
  approveWritingDraft,
  createApprovedWritingWorkspace,
} from "../fixtures/screenplay-requirements";
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({
    model: "local-test",
    apiKey: "never-sent",
  })),
}));
vi.mock("@/services/screenplay/generation", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/services/screenplay/generation")
  >()),
  generateWritingArtifact: vi.fn(),
  preflightWritingGeneration: vi.fn(),
}));
vi.mock("@/services/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ai")>()),
  chatCompletion: vi.fn(),
}));
beforeEach(() => {
  // 隔离worker持久化协议测试；纯引擎校验另有测试及下方实际preflight样例。
  vi.mocked(preflightWritingGeneration).mockReset();
});
let owner = "",
  other = "";
const settings = () => ({
  ...defaultWritingSettings(),
  requirements: "一个家庭在老餐馆重建信任",
  configId: "local",
  modelId: "local-test",
  specification: {
    medium: "short_drama" as const,
    episodeCount: 2,
    targetEpisodeSeconds: 90,
  },
});
const draft: WritingEngineResult = {
  content: { title: "老号", ending: "重建家业" },
  text: "林秀兰重新开门，三个年轻人各自成长。",
};
const pass = (hash: string, deps: string): WritingReview => ({
  status: "pass",
  summary: "本地固定审核样例",
  dimensions: [],
  issues: [],
  contentHash: hash,
  dependenciesHash: deps,
  readManifest: [],
  model: "local-test",
  createdAt: new Date().toISOString(),
});
beforeAll(async () => {
  process.env.SCREENPLAY_WRITING_ENABLED = "true";
  owner = `writing-owner-${randomUUID()}`;
  other = `writing-other-${randomUUID()}`;
  await prisma.user.createMany({
    data: [
      { id: owner, email: `${owner}@example.test` },
      { id: other, email: `${other}@example.test` },
    ],
  });
});
afterAll(async () => {
  await prisma.$disconnect();
});
async function workspace() {
  return createApprovedWritingWorkspace(owner, {
    title: "老号",
    settings: settings(),
    operationId: randomUUID(),
  });
}
async function queue(id: string, version: number, key = randomUUID()) {
  return startWritingJob(owner, id, {
    action: "skeleton",
    artifactKind: "skeleton",
    unitKey: "global",
    idempotencyKey: key,
    expectedVersion: version,
  });
}

it("真实DB：骨架修订入队绑定原审核和作者所选建议", async () => {
  let state = await workspace();
  await queue(state.id, state.version);
  const skeletonJob = (await claimWritingJob(owner))!;
  state = (await commitWritingResult(
    skeletonJob.id,
    skeletonJob.leaseToken!,
    skeletonJob.fence,
    draft
  ))!;
  const before = "林秀兰重新开门";
  const original = state.artifacts.find(({ kind }) => kind === "skeleton")!;
  const issue = {
    severity: "suggestion" as const,
    repair: "author" as const,
    location: "开场",
    message: "让进店动作可见",
    evidence: before,
    proposedChange: "先取出钥匙",
    comparison: { before, after: "林秀兰用钥匙重新开门" },
  };
  const request = { artifactKind: "skeleton" as const, unitKey: "global" };
  await startWritingJob(owner, state.id, {
    ...request,
    action: "review",
    idempotencyKey: randomUUID(),
    expectedVersion: state.version,
  });
  const reviewJob = (await claimWritingJob(owner))!;
  state = (await commitWritingResult(
    reviewJob.id,
    reviewJob.leaseToken!,
    reviewJob.fence,
    {
      ...draft,
      review: {
        ...pass(original.contentHash, original.dependenciesHash),
        issues: [
          issue,
          { ...issue, repair: "follow_up", followUp: "production" },
        ],
      },
    }
  ))!;
  const revision = {
    ...request,
    action: "revise" as const,
    idempotencyKey: randomUUID(),
    expectedVersion: state.version,
  };
  for (const revisionIssueNumbers of [[2], [1, 1], [99]]) {
    await expect(
      startWritingJob(owner, state.id, { ...revision, revisionIssueNumbers })
    ).rejects.toThrow("所选建议已变化或无法定位");
  }
  const queued = await startWritingJob(owner, state.id, {
    ...revision,
    revisionIssueNumbers: [1],
  });
  const job = await prisma.writingJob.findUniqueOrThrow({
    where: { id: queued.activeJob!.id },
  });
  expect(job.snapshot).toMatchObject({
    baseReviewId: state.artifacts.find(({ kind }) => kind === "skeleton")!
      .review!.id,
    revisionIssueNumbers: [1],
  });
  expect(queued.artifacts.find(({ kind }) => kind === "skeleton")!.text).toBe(
    draft.text
  );
  vi.mocked(generateWritingArtifact).mockResolvedValueOnce({
    ...draft,
    text: draft.text.replace(before, issue.comparison.after),
    skeletonRevision: { changes: [], pending: [] },
  });
  expect(await runOneWritingJob(owner)).toBe(true);
  expect(
    vi.mocked(generateWritingArtifact).mock.lastCall?.[0].revisionIssueNumbers
  ).toEqual([1]);
  const completed = await readWritingWorkspace(owner, state.id);
  expect(completed.activeJob).toMatchObject({ action: "review" });
  expect(
    completed.artifacts.find(({ kind }) => kind === "skeleton")!.text
  ).toContain(issue.comparison.after);
  expect(
    completed.artifacts.find(({ kind }) => kind === "skeleton")!.review
  ).toBeNull();
  expect(
    completed.artifacts.find(({ kind }) => kind === "skeleton")!.candidate
  ).toBeUndefined();
  await pauseWritingWorkspace(owner, state.id);
});

it("真实DB：续写预留来源末块，引用可按原文坐标回看", async () => {
  const w = await createWritingWorkspace(owner, {
    title: "继续老店",
    settings: { ...settings(), referenceIntent: "continue" },
    operationId: randomUUID(),
  });
  await expect(queue(w.id, w.version)).rejects.toThrow("请先确认故事需求基准");
  const extra = await addWritingReference(owner, w.id, {
    title: "补充资料",
    text: "不能当作原稿结局。",
  });
  const text =
    "一个家庭在老餐馆重建信任。".repeat(1200) + "结局：钥匙交给姐姐。";
  const source = await addWritingReference(owner, w.id, {
    title: "未完原稿",
    text,
  });
  const current = await readWritingWorkspace(owner, w.id);
  const draftWithSource = await updateWritingWorkspace(owner, w.id, {
    expectedVersion: current.version,
    settings: { ...current.settings, referencePrimaryId: source.id },
  });
  await approveWritingDraft(owner, draftWithSource);
  const context = await buildWritingGenerationContext(
    prisma,
    owner,
    w.id,
    "skeleton",
    "skeleton",
    "global"
  );
  expect(context.workspaceTitle).toBe("继续老店");
  expect(context.referenceExcerpts).toHaveLength(6);
  expect(
    context.referenceExcerpts.filter((excerpt) => excerpt.isEnding)
  ).toEqual([context.referenceExcerpts[0]]);
  expect(context.referenceExcerpts[0]).toMatchObject({
    id: source.id,
    hash: source.hash,
    end: text.length,
    isEnding: true,
    title: "未完原稿",
  });
  expect(context.referenceExcerpts[1].end).toBe(
    context.referenceExcerpts[0].start
  );
  for (const excerpt of context.referenceExcerpts.filter(
    (item) => item.id !== extra.id
  )) {
    expect(excerpt.text).toBe(text.slice(excerpt.start, excerpt.end));
  }
});
it("真实DB：创建幂等、用户隔离、同key异输入拒绝", async () => {
  const operationId = randomUUID();
  const a = await createWritingWorkspace(owner, {
    title: "老号",
    settings: settings(),
    operationId,
  });
  const b = await createWritingWorkspace(owner, {
    title: "老号",
    settings: settings(),
    operationId,
  });
  expect(a.id).toBe(b.id);
  await expect(readWritingWorkspace(other, a.id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    createWritingWorkspace(owner, {
      title: "另一部",
      settings: settings(),
      operationId,
    })
  ).rejects.toMatchObject({ status: 409 });
});
it("真实DB：双标签提交只建一个job，两个worker只领取一次", async () => {
  const w = await workspace();
  const key = randomUUID();
  const out = await Promise.all([
    queue(w.id, w.version, key),
    queue(w.id, w.version, key),
  ]);
  expect(out[0].activeJob?.id).toBe(out[1].activeJob?.id);
  const jobs = await Promise.all([
    claimWritingJob(owner),
    claimWritingJob(owner),
  ]);
  expect(jobs.filter(Boolean)).toHaveLength(1);
  const job = jobs.find(Boolean)!;
  await commitWritingResult(job.id, job.leaseToken!, job.fence, draft);
  const now = await readWritingWorkspace(owner, w.id);
  expect(now.artifacts.find(({ kind }) => kind === "skeleton")!.text).toBe(
    draft.text
  );
});
it("真实DB：暂停后的晚结果仅保留候选，不继续或伪报成功", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  const job = await claimWritingJob(owner);
  expect(job).toBeTruthy();
  await pauseWritingWorkspace(owner, w.id);
  const result = await commitWritingResult(
    job!.id,
    job!.leaseToken!,
    job!.fence,
    draft
  );
  expect(result?.status).toBe("paused");
  expect(result?.artifacts.find(({ kind }) => kind === "skeleton")!.text).toBe(
    ""
  );
  expect(
    result?.artifacts.find(({ kind }) => kind === "skeleton")!.candidate?.text
  ).toBe(draft.text);
  const row = await prisma.writingRevision.findFirst({
    where: { jobId: job!.id },
  });
  expect(row?.candidate).toBe(true);
  expect(
    (await prisma.writingJob.findUnique({ where: { id: job!.id } }))?.status
  ).toBe("CONFLICT");
  // A-160 晚到的结果不能盖掉“你点了暂停”。
  expect(result?.jobs[0].stop).toMatchObject({
    code: "author_paused",
    stage: "skeleton",
  });
});
it("真实DB：提交意图后租约失效变unknown，不重新排队或释放预算", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  const job = await claimWritingJob(owner);
  expect(job).toBeTruthy();
  await prisma.writingAttempt.create({
    data: {
      jobId: job!.id,
      number: 1,
      status: "SUBMITTING",
      fence: job!.fence,
      inputHash: "test",
      configId: "local",
      model: "local-test",
      submissionIntentAt: new Date(),
    },
  });
  await prisma.writingWorkspace.update({
    where: { id: w.id },
    data: { budgetUsed: 1 },
  });
  await prisma.writingJob.update({
    where: { id: job!.id },
    data: { leaseUntil: new Date(Date.now() - 1000) },
  });
  await recoverWritingLeases(owner);
  const current = await readWritingWorkspace(owner, w.id);
  expect(current.status).toBe("unknown");
  expect(current.jobs[0].stop?.code).toBe("outcome_unknown");
  expect(current.budgetUsed).toBe(1);
  await expect(
    resumeWritingWorkspace(owner, w.id, { expectedVersion: current.version })
  ).rejects.toThrow("未知");
  expect(await claimWritingJob(owner)).toBeNull();
});
it.each([true, false])(
  "A-20 并行审读中断，未返回的调用逐条保留为未知，另一条已返回 %s",
  async (returned) => {
    const w = await workspace();
    await queue(w.id, w.version);
    const job = await claimWritingJob(owner);
    for (const number of [1, 2]) {
      const saved = number === 2 && returned;
      await prisma.writingAttempt.create({
        data: {
          jobId: job!.id,
          number,
          status: saved ? "RESPONSE_SAVED" : "SUBMITTING",
          fence: job!.fence,
          inputHash: "track-" + number,
          configId: "local",
          model: "local-test",
          submissionIntentAt: new Date(),
          ...(saved
            ? { responseSavedAt: new Date(), response: draft as never }
            : {}),
        },
      });
    }
    await prisma.writingWorkspace.update({
      where: { id: w.id },
      data: { budgetUsed: 2 },
    });
    await prisma.writingJob.update({
      where: { id: job!.id },
      data: { leaseUntil: new Date(Date.now() - 1000) },
    });
    await recoverWritingLeases(owner);
    await recoverWritingLeases(owner);
    const current = await readWritingWorkspace(owner, w.id);
    expect(current.budgetUsed).toBe(2);
    expect(current.status).toBe("unknown");
    const attempts = await prisma.writingAttempt.findMany({
      where: { jobId: job!.id },
      orderBy: { number: "asc" },
    });
    expect(attempts.map((a) => a.status)).toEqual([
      "UNKNOWN",
      returned ? "RESPONSE_SAVED" : "UNKNOWN",
    ]);
    expect(await claimWritingJob(owner)).toBeNull();
  }
);
it("真实DB：过期旧fence不能覆盖新fence的稿件", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  const old = await claimWritingJob(owner);
  expect(old).toBeTruthy();
  await prisma.writingJob.update({
    where: { id: old!.id },
    data: { leaseUntil: new Date(Date.now() - 1000) },
  });
  await recoverWritingLeases(owner);
  const fresh = await claimWritingJob(owner);
  expect(fresh!.fence).toBeGreaterThan(old!.fence);
  expect(
    await commitWritingResult(old!.id, old!.leaseToken!, old!.fence, {
      ...draft,
      text: "旧返回",
    })
  ).toBeNull();
  await commitWritingResult(fresh!.id, fresh!.leaseToken!, fresh!.fence, draft);
  expect(
    (await readWritingWorkspace(owner, w.id)).artifacts.find(
      ({ kind }) => kind === "skeleton"
    )!.text
  ).toBe(draft.text);
});
it("真实DB：人工原文保存并锁定，旧版本CAS失败不丢正文", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  const job = await claimWritingJob(owner);
  await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, draft);
  const current = await readWritingWorkspace(owner, w.id);
  const edited = await editWritingArtifact(owner, w.id, {
    artifactId: current.artifacts.find(({ kind }) => kind === "skeleton")!.id,
    expectedVersion: current.version,
    text: "我手写的完整原文",
  });
  expect(
    edited.artifacts.find(({ kind }) => kind === "skeleton")!
  ).toMatchObject({
    locked: true,
    projectionStatus: "stale",
    text: "我手写的完整原文",
  });
  await expect(
    editWritingArtifact(owner, w.id, {
      artifactId: current.artifacts.find(({ kind }) => kind === "skeleton")!.id,
      expectedVersion: current.version,
      text: "陈旧标签页",
    })
  ).rejects.toThrow("较新版本");
});
it("真实DB：每次调用先持久attempt与预算，响应/正文回执落盘", async () => {
  const w = await workspace();
  const queued = await queue(w.id, w.version);
  await updateWritingWorkspace(owner, w.id, {
    expectedVersion: queued.version,
    title: "改名后的老号",
  });
  vi.mocked(generateWritingArtifact).mockImplementation(async (context) => {
    expect(context.workspaceTitle).toBe("老号");
    const attempt = await prisma.writingAttempt.findFirst({
      where: { job: { workspaceId: w.id } },
    });
    expect(attempt?.submissionIntentAt).toBeTruthy();
    expect(
      (await prisma.writingWorkspace.findUnique({ where: { id: w.id } }))
        ?.budgetUsed
    ).toBe(1);
    return draft;
  });
  expect(await runOneWritingJob(owner)).toBe(true);
  const current = await readWritingWorkspace(owner, w.id);
  expect(current.artifacts.find(({ kind }) => kind === "skeleton")!.text).toBe(
    draft.text
  );
  expect(current.budgetUsed).toBe(1);
  expect(
    (
      await prisma.writingAttempt.findFirst({
        where: { job: { workspaceId: w.id } },
      })
    )?.status
  ).toBe("RESPONSE_SAVED");
});
it("真实DB：资料与作者私有、外部workspace资料不能越权读取", async () => {
  const author = await saveWritingAuthor(owner, {
    name: "家庭编剧",
    profile: "重视行动和道具衔接",
  });
  const w = await workspace();
  const ref = await addWritingReference(owner, w.id, {
    title: "资料",
    text: "完整私有文本\n第二段",
  });
  expect((await readWritingReference(owner, w.id, ref.id)).text).toContain(
    "私有文本"
  );
  await expect(readWritingReference(other, w.id, ref.id)).rejects.toMatchObject(
    { status: 404 }
  );
  const current = await readWritingWorkspace(owner, w.id);
  await expect(
    updateWritingWorkspace(other, w.id, {
      expectedVersion: current.version,
      settings: { ...settings(), authorId: author.id },
    })
  ).rejects.toMatchObject({ status: 404 });
});
it("真实DB：满额参考资料可原子替换，旧版本冲突和越权不会删除原文", async () => {
  const w = await workspace();
  const old = await addWritingReference(owner, w.id, {
    title: "旧稿",
    text: "旧原文",
  });
  const second = await addWritingReference(owner, w.id, {
    title: "资料二",
    text: "二",
  });
  const third = await addWritingReference(owner, w.id, {
    title: "资料三",
    text: "三",
  });
  const uploaded = await readWritingWorkspace(owner, w.id);
  const current = await updateWritingWorkspace(owner, w.id, {
    expectedVersion: uploaded.version,
    settings: { ...uploaded.settings, referencePrimaryId: old.id },
  });
  const replacement = {
    title: "新稿",
    text: "故".repeat(1999) + "𠮷新原文",
    replaceId: old.id,
    expectedVersion: current.version,
  };
  await expect(
    addWritingReference(other, w.id, replacement)
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    addWritingReference(owner, w.id, {
      ...replacement,
      expectedVersion: w.version,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect((await readWritingReference(owner, w.id, old.id)).text).toBe("旧原文");
  const fresh = await addWritingReference(owner, w.id, replacement);
  const updated = await readWritingWorkspace(owner, w.id);
  expect(updated.settings.referenceIds).toEqual([
    fresh.id,
    second.id,
    third.id,
  ]);
  expect(updated.settings.referencePrimaryId).toBe(fresh.id);
  expect(updated.references).toHaveLength(3);
  const reference = await readWritingReference(owner, w.id, fresh.id);
  expect(reference.text).toBe(replacement.text);
  expect(reference.sourceBlocks).toEqual([
    { index: 1, start: 0, end: 1999, text: "故".repeat(1999) },
    { index: 2, start: 1999, end: replacement.text.length, text: "𠮷新原文" },
  ]);
  await expect(readWritingReference(owner, w.id, old.id)).rejects.toMatchObject(
    { status: 404 }
  );
  await deleteWritingReference(owner, w.id, fresh.id);
  const removed = await readWritingWorkspace(owner, w.id);
  expect(removed.settings.referenceIds).toEqual([second.id, third.id]);
  expect(removed.settings.referencePrimaryId).toBeUndefined();
});
const cut = () =>
  new TruncatedOutputError({
    finishReason: "length",
    requestedMaxTokens: 24000,
    partialContent: "残缺内容",
  });
it("A-134 真实DB：截断后自动精简重试一次，成功即保存并继续，两次回执和用量都保留", async () => {
  const state = await workspace();
  const queued = await queue(state.id, state.version);
  const generate = vi.mocked(generateWritingArtifact);
  generate.mockReset();
  generate.mockRejectedValueOnce(cut()).mockResolvedValueOnce(draft);
  expect(await runOneWritingJob(owner)).toBe(true);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(generate.mock.calls[1][0].outputRetry).toBe("truncated");
  const saved = await readWritingWorkspace(owner, state.id);
  expect(saved.artifacts.find((a) => a.kind === "skeleton")?.text).toBe(
    draft.text
  );
  expect(saved.error).toBeNull();
  expect(saved.budgetUsed).toBe(state.budgetUsed + 2);
  const attempts = await prisma.writingAttempt.findMany({
    where: { jobId: queued.activeJob!.id },
    orderBy: { number: "asc" },
  });
  expect(attempts).toMatchObject([
    {
      status: "RESPONSE_SAVED",
      errorCode: "OUTPUT_TRUNCATED",
      response: { finishReason: "length", partialChars: 4 },
    },
    { status: "RESPONSE_SAVED", errorCode: null },
  ]);
});
it.each([
  ["两次都失败", 5, [cut(), cut()], 2, "needs_review"],
  ["额度只够一次", 1, [cut()], 1, "needs_review"],
  ["超时", 5, [new TimeoutAbortError("timeout")], 1, "unknown"],
  ["断线", 5, [new Error("connection closed")], 1, "unknown"],
] as const)(
  "A-135 A-136 真实DB：%s时停下，不发多余请求",
  async (_, budgetLimit, errors, calls, status) => {
    const state = await workspace();
    await queue(state.id, state.version);
    await prisma.writingWorkspace.update({
      where: { id: state.id },
      data: { budgetLimit: state.budgetUsed + budgetLimit },
    });
    const generate = vi.mocked(generateWritingArtifact);
    generate.mockReset();
    for (const error of errors) generate.mockRejectedValueOnce(error);
    expect(await runOneWritingJob(owner)).toBe(true);
    expect(generate).toHaveBeenCalledTimes(calls);
    const stopped = await readWritingWorkspace(owner, state.id);
    expect(stopped).toMatchObject({
      status,
      activeJob: null,
      budgetUsed: state.budgetUsed + calls,
    });
    expect(!!stopped.error?.includes("已自动精简重试一次")).toBe(calls === 2);
    expect(stopped.jobs[0].stop).toMatchObject({
      code: status === "unknown" ? "outcome_unknown" : "output_truncated",
      stage: "skeleton",
    });
    if (budgetLimit === 1)
      expect(
        await prisma.writingAttempt.findFirst({
          where: { job: { workspaceId: state.id } },
        })
      ).toMatchObject({ response: { retryBlocked: "BUDGET_EXHAUSTED" } });
    if (status === "needs_review")
      expect(stopped.error).toContain("达到输出上限");
    // 结果未知会占住该账号的队列，核对后再跑下一例。
    await prisma.writingJob.updateMany({
      where: { workspaceId: state.id },
      data: { status: "CANCELLED" },
    });
  }
);
it("A-141 真实DB：重试前数据库断开一次，仍完成自动重试", async () => {
  const state = await workspace();
  await queue(state.id, state.version);
  const generate = vi.mocked(generateWritingArtifact);
  generate.mockReset();
  generate.mockImplementationOnce(async () => {
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(
      new Error("Connection terminated unexpectedly")
    );
    throw cut();
  });
  generate.mockResolvedValueOnce(draft);
  expect(await runOneWritingJob(owner)).toBe(true);
  expect(generate).toHaveBeenCalledTimes(2);
  expect((await readWritingWorkspace(owner, state.id)).budgetUsed).toBe(
    state.budgetUsed + 2
  );
  vi.mocked(prisma.$transaction).mockRestore();
});
it("真实DB：预算用尽时仍保存当前单元，不回滚已产生的模型结果", async () => {
  const w = await workspace();
  await startWritingJob(owner, w.id, {
    action: "skeleton",
    artifactKind: "skeleton",
    unitKey: "global",
    expectedVersion: w.version,
    idempotencyKey: randomUUID(),
    auto: true,
    budgetLimit: 1,
  });
  vi.mocked(generateWritingArtifact).mockResolvedValue(draft);
  await runOneWritingJob(owner);
  const current = await readWritingWorkspace(owner, w.id);
  expect(
    current.artifacts.filter(({ kind }) => kind === "skeleton")
  ).toHaveLength(1);
  expect(current.activeJob).toBeNull();
  expect(current.status).toBe("needs_review");
  expect(current.error).toContain("预算");
  // 只追加 stop，不改动任务已有的快照内容（A-160）。
  const job = await prisma.writingJob.findFirstOrThrow({
    where: { workspaceId: w.id },
  });
  expect(job.snapshot).toMatchObject({
    auto: true,
    stop: { code: "budget_exhausted", stage: "skeleton" },
  });
});
it("真实DB：修改故事需求保留原稿，重审使用新依赖版本", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  let job = await claimWritingJob(owner);
  await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, draft);
  let current = await readWritingWorkspace(owner, w.id);
  const a = current.artifacts.find(({ kind }) => kind === "skeleton")!;
  await prisma.writingReview.create({
    data: {
      revisionId: a.revisionId,
      contentHash: a.contentHash,
      dependenciesHash: a.dependenciesHash,
      status: "pass",
      report: pass(a.contentHash, a.dependenciesHash) as never,
    },
  });
  current = await readWritingWorkspace(owner, w.id);
  const drafted = await updateWritingWorkspace(owner, w.id, {
    expectedVersion: current.version,
    settings: {
      ...current.settings,
      requirements:
        current.settings.requirements + "。高潮让主角当面完成交接。",
    },
  });
  expect(drafted.artifacts.find(({ kind }) => kind === "skeleton")?.stale).toBe(
    false
  );
  const changed = await approveWritingDraft(owner, drafted);
  expect(changed.artifacts.find(({ kind }) => kind === "skeleton")!.stale).toBe(
    true
  );
  expect(changed.artifacts.find(({ kind }) => kind === "skeleton")!.text).toBe(
    draft.text
  );
  await startWritingJob(owner, w.id, {
    action: "review",
    artifactKind: "skeleton",
    unitKey: "global",
    expectedVersion: changed.version,
    idempotencyKey: randomUUID(),
  });
  job = await claimWritingJob(owner);
  const context = await buildWritingGenerationContext(
    prisma,
    owner,
    w.id,
    "review",
    "skeleton",
    "global"
  );
  expect(context.settings.skillIds).toBeUndefined();
  const report = pass(a.contentHash, job!.dependenciesHash);
  report.readManifest = [
    { id: a.revisionId, hash: a.contentHash, scope: "full" },
  ];
  await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, {
    ...draft,
    review: report,
  });
  const reviewed = await readWritingWorkspace(owner, w.id);
  expect(
    reviewed.artifacts.find(({ kind }) => kind === "skeleton")!.revisionId
  ).not.toBe(a.revisionId);
  expect(
    reviewed.artifacts.find(({ kind }) => kind === "skeleton")!.stale
  ).toBe(false);
  expect(
    reviewed.artifacts.find(({ kind }) => kind === "skeleton")!.review?.status
  ).toBe("pass");
  expect(reviewed.artifacts.find(({ kind }) => kind === "skeleton")!.text).toBe(
    draft.text
  );
});

it("真实DB：骨架生成、骨架审核修订与全局规划使用各自配置", async () => {
  const w = await createApprovedWritingWorkspace(owner, {
    title: "配置隔离",
    operationId: randomUUID(),
    settings: { ...settings(), skillIds: ["short-drama-story-architect"] },
  });
  const personalSkill = await savePersonalWritingSkill(owner, {
    name: "骨架动作",
    content: "交代主角在高潮承担的代价。",
  });
  const model = { configId: "skeleton-channel", modelId: "skeleton-model" };
  const save = (personalSkills: (typeof personalSkill)[]) =>
    updateWritingWorkspace(owner, w.id, {
      expectedVersion: w.version,
      settings: {
        ...w.settings,
        skeletonSettings: {
          model,
          skills: { skillIds: ["short-drama-story-architect"], personalSkills },
        },
        planSettings: {
          model: { configId: "plan-channel", modelId: "plan-model" },
          skillId: "story-continuity-planner",
        },
      },
    });
  const updated = await save([{ ...personalSkill, content: "客户端自填" }]);
  expect(updated.settings.skeletonSettings?.skills).toBeUndefined();
  expect(computeWritingDependencies(updated, "plan", "global")).toBe(
    computeWritingDependencies(w, "plan", "global")
  );
  expect(computeWritingDependencies(updated, "skeleton", "global")).not.toBe(
    computeWritingDependencies(w, "skeleton", "global")
  );

  const queued = await queue(w.id, updated.version);
  vi.mocked(generateWritingArtifact).mockResolvedValueOnce(draft);
  expect(await runOneWritingJob(owner)).toBe(true);
  expect(getUserLLMConfig).toHaveBeenLastCalledWith(
    owner,
    w.settings.configId,
    w.settings.modelId
  );
  expect(generateWritingArtifact).toHaveBeenLastCalledWith(
    expect.objectContaining({
      settings: writingBaselineSettings(w.settings, w.requirementsBaseline),
    }),
    expect.anything()
  );
  const attempt = await prisma.writingAttempt.findFirstOrThrow({
    where: { jobId: queued.activeJob!.id },
  });
  expect(attempt).toMatchObject({
    configId: w.settings.configId,
    model: w.settings.modelId,
  });
  const generated = await readWritingWorkspace(owner, w.id);
  const audit = await startWritingJob(owner, w.id, {
    action: "review",
    artifactKind: "skeleton",
    unitKey: "global",
    idempotencyKey: randomUUID(),
    expectedVersion: generated.version,
  });
  vi.mocked(generateWritingArtifact).mockResolvedValueOnce(draft);
  expect(await runOneWritingJob(owner)).toBe(true);
  expect(getUserLLMConfig).toHaveBeenLastCalledWith(
    owner,
    model.configId,
    model.modelId
  );
  expect(generateWritingArtifact).toHaveBeenLastCalledWith(
    expect.objectContaining({
      settings: expect.objectContaining({
        ...model,
        skillIds: undefined,
      }),
      builtinSkills: [expect.objectContaining({ id: "drama-story-doctor" })],
    }),
    expect.anything()
  );
  const reviewAttempt = await prisma.writingAttempt.findFirstOrThrow({
    where: { jobId: audit.activeJob!.id },
  });
  expect(reviewAttempt).toMatchObject({
    configId: model.configId,
    model: model.modelId,
  });
  const revision = await buildWritingGenerationContext(
    prisma,
    owner,
    w.id,
    "revise",
    "skeleton",
    "global"
  );
  expect(revision.settings).toMatchObject(model);
  expect(revision.builtinSkills?.map((skill) => skill.id)).toEqual([
    "drama-story-doctor",
  ]);
  const plan = await buildWritingGenerationContext(
    prisma,
    owner,
    w.id,
    "plan",
    "plan",
    "global"
  );
  expect(plan.settings).toMatchObject({
    configId: "plan-channel",
    modelId: "plan-model",
  });
  expect(plan.builtinSkills?.map((skill) => skill.id)).toEqual([
    "story-continuity-planner",
  ]);
});
it("真实DB：保留旧系统配置中的内置版本，任务入队固定指令", async () => {
  const id = "short-drama-story-architect";
  const key = `writing.skill.${id}`;
  const [previous] = await resolveBuiltinWritingSkills(prisma, [id]);
  const first = await workspace();
  await queue(first.id, first.version);
  try {
    await prisma.systemConfig.create({
      data: {
        key,
        value: {
          label: previous.label,
          description: previous.description,
          content: "版本验收：核对每个情节的可见因果。",
          revision: 1,
        },
      },
    });
    const [published] = await resolveBuiltinWritingSkills(prisma, [id]);
    expect(published.version).toBe(`${previous.version}+1`);
    const second = await workspace();
    await queue(second.id, second.version);
    vi.mocked(generateWritingArtifact)
      .mockResolvedValueOnce(draft)
      .mockResolvedValueOnce(draft);
    expect(await runOneWritingJob(owner)).toBe(true);
    expect(generateWritingArtifact).toHaveBeenLastCalledWith(
      expect.objectContaining({ builtinSkills: [previous] }),
      expect.anything()
    );
    expect(await runOneWritingJob(owner)).toBe(true);
    expect(generateWritingArtifact).toHaveBeenLastCalledWith(
      expect.objectContaining({ builtinSkills: [published] }),
      expect.anything()
    );
  } finally {
    await prisma.systemConfig.deleteMany({ where: { key } });
  }
});
it("真实DB：内置 Skill 可发布、下架和恢复，排队快照仍使用已选版本", async () => {
  const input = {
    label: "经营动作验收",
    description: "按集检查角色如何行动",
    content: "先给角色一个带代价的选择。",
    scope: "story" as const,
    shortDrama: true,
  };
  const created = await mutateBuiltinWritingSkill(
    { action: "create", input },
    owner
  );
  const selected = {
    ...settings(),
    moduleSkills: {
      story: { builtinIds: [created.id as `shared-${string}`] },
    },
  };
  const w = await createApprovedWritingWorkspace(owner, {
    title: "经营动作",
    settings: selected,
    operationId: randomUUID(),
  });
  await queue(w.id, w.version);
  const update = {
    action: "update" as const,
    input: {
      ...input,
      id: created.id as `shared-${string}`,
      expectedVersion: created.version,
      content: "用动作兑现承诺。",
    },
  };
  const updated = await mutateBuiltinWritingSkill(update, owner);
  await expect(mutateBuiltinWritingSkill(update, owner)).rejects.toMatchObject({
    status: 409,
  });
  const removed = await mutateBuiltinWritingSkill(
    {
      action: "delete",
      input: { id: created.id, expectedVersion: updated.version },
    },
    owner
  );
  expect(
    (await listBuiltinWritingSkills()).some(({ id }) => id === created.id)
  ).toBe(false);
  expect(
    (await listBuiltinWritingSkills(true)).find(({ id }) => id === created.id)
      ?.removed
  ).toBe(true);
  expect(
    (
      await buildWritingGenerationContext(
        prisma,
        owner,
        w.id,
        "skeleton",
        "skeleton",
        "global"
      )
    ).builtinSkills
  ).toEqual([]);
  vi.mocked(generateWritingArtifact).mockResolvedValueOnce(draft);
  expect(await runOneWritingJob(owner)).toBe(true);
  expect(generateWritingArtifact).toHaveBeenLastCalledWith(
    expect.objectContaining({
      builtinSkills: [
        expect.objectContaining({
          id: created.id,
          version: created.version,
          content: created.content,
        }),
      ],
    }),
    expect.anything()
  );
  const restored = await mutateBuiltinWritingSkill(
    {
      action: "update",
      input: {
        id: created.id,
        expectedVersion: removed.version,
        restore: true,
      },
    },
    owner
  );
  expect(restored).toMatchObject({
    version: "4",
    content: updated.content,
    removed: false,
  });
  expect(
    await prisma.adminAuditLog.count({ where: { targetId: created.id } })
  ).toBe(4);
});
it("真实DB：失败初稿候选可读但不计正文，也不可直接确认", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  vi.mocked(generateWritingArtifact).mockRejectedValueOnce(
    Object.assign(new Error("invalid"), {
      candidateText: '{"partial":"候选"}',
      issues: ["missing_ending"],
    })
  );
  await runOneWritingJob(owner);
  const current = await readWritingWorkspace(owner, w.id);
  expect(current.status).toBe("needs_review");
  expect(current.artifacts.find(({ kind }) => kind === "skeleton")!.text).toBe(
    ""
  );
  expect(
    current.artifacts.find(({ kind }) => kind === "skeleton")!.candidate?.text
  ).toContain("候选");
  expect(
    current.artifacts.find(({ kind }) => kind === "skeleton")!.projectionStatus
  ).toBe("stale");
  await expect(
    editWritingArtifact(owner, w.id, {
      artifactId: current.artifacts.find(({ kind }) => kind === "skeleton")!.id,
      expectedVersion: current.version,
      confirmed: true,
    })
  ).rejects.toThrow();
});
it("真实DB：显式核对未知状态才可解除阻断，预算和旧attempt保留", async () => {
  const { acknowledgeWritingUnknown } =
    await import("@/services/screenplay/store");
  const w = await workspace();
  await queue(w.id, w.version);
  const job = await claimWritingJob(owner);
  await prisma.writingAttempt.create({
    data: {
      jobId: job!.id,
      number: 1,
      status: "UNKNOWN",
      fence: job!.fence,
      inputHash: "test",
      configId: "local",
      model: "local-test",
      submissionIntentAt: new Date(),
    },
  });
  await prisma.writingJob.update({
    where: { id: job!.id },
    data: { status: "UNKNOWN", leaseToken: null, leaseUntil: null },
  });
  await prisma.writingWorkspace.update({
    where: { id: w.id },
    data: { status: "unknown", budgetUsed: 1, activeJobId: null },
  });
  const current = await readWritingWorkspace(owner, w.id);
  await expect(
    acknowledgeWritingUnknown(other, w.id, {
      jobId: job!.id,
      expectedVersion: current.version,
      decision: "retry",
    })
  ).rejects.toMatchObject({ status: 404 });
  const resolved = await acknowledgeWritingUnknown(owner, w.id, {
    jobId: job!.id,
    expectedVersion: current.version,
    decision: "retry",
  });
  expect(resolved.status).toBe("paused");
  expect(resolved.budgetUsed).toBe(1);
  expect(
    (await prisma.writingAttempt.findFirst({ where: { jobId: job!.id } }))
      ?.status
  ).toBe("UNKNOWN");
  expect(resolved.activeJob).toBeNull();
  const duplicate = await acknowledgeWritingUnknown(owner, w.id, {
    jobId: job!.id,
    expectedVersion: current.version,
    decision: "retry",
  });
  expect(duplicate.version).toBe(resolved.version);
});
it("真实DB：响应已保存的过期租约只补提交，不变unknown或再计费", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  const job = await claimWritingJob(owner);
  await prisma.writingAttempt.create({
    data: {
      jobId: job!.id,
      number: 1,
      status: "RESPONSE_SAVED",
      fence: job!.fence,
      inputHash: "saved",
      configId: "local",
      model: "local-test",
      submissionIntentAt: new Date(),
      responseSavedAt: new Date(),
      response: draft as never,
    },
  });
  await prisma.writingJob.update({
    where: { id: job!.id },
    data: { leaseUntil: new Date(Date.now() - 1000) },
  });
  const before = vi.mocked(generateWritingArtifact).mock.calls.length;
  await recoverWritingLeases(owner);
  const current = await readWritingWorkspace(owner, w.id);
  expect(current.artifacts.find(({ kind }) => kind === "skeleton")!.text).toBe(
    draft.text
  );
  expect(current.jobs[0].status).toBe("SUCCEEDED");
  expect(vi.mocked(generateWritingArtifact).mock.calls.length).toBe(before);
});
it("真实DB：全局审稿未读齐或不通过，所有分集pass也不能completed", async () => {
  const { writingFullyReviewed } = await import("@/services/screenplay/store");
  const base = await workspace();
  const global = {
    id: "plan",
    kind: "plan" as const,
    unitKey: "global",
    revisionId: "plan-r",
    version: 1,
    content: {},
    text: "全剧规划",
    contentHash: "p",
    dependenciesHash: "d",
    locked: false,
    stale: false,
    confirmed: false,
    projectionStatus: "current" as const,
    review: pass("p", "d"),
  };
  const scripts = [1, 2].map((n) => ({
    ...global,
    id: `s${n}`,
    kind: "script" as const,
    unitKey: `e${n}`,
    revisionId: `r${n}`,
    contentHash: `h${n}`,
    text: `第${n}集\n${n}-1 内 日 店\n△她开门。\n林秀兰：开始。`,
    review: pass(`h${n}`, "d"),
  }));
  const snap: import("@/lib/screenplay/types").WritingSnapshot = {
    ...base,
    units: [1, 2].map((n) => ({
      id: `u${n}`,
      key: `e${n}`,
      order: n,
      title: `${n}`,
      unitType: "episode" as const,
      parentKey: null,
      summary: "",
    })),
    artifacts: [global, ...scripts],
  };
  expect(writingFullyReviewed(snap)).toBe(false);
  snap.finalReview = {
    ...global.review,
    readManifest: scripts.map((a) => ({
      id: a.revisionId,
      hash: a.contentHash,
      scope: "summary" as const,
    })),
  };
  expect(writingFullyReviewed(snap)).toBe(true);
  snap.finalReview.status = "unknown";
  expect(writingFullyReviewed(snap)).toBe(false);
});
it("真实DB：变更集数与体裁时新规划成为activeunit，旧稿归档不阻断", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  let job = await claimWritingJob(owner);
  await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, draft);
  let current = await readWritingWorkspace(owner, w.id);
  const skeleton = current.artifacts.find(({ kind }) => kind === "skeleton")!;
  await prisma.writingReview.create({
    data: {
      revisionId: skeleton.revisionId,
      contentHash: skeleton.contentHash,
      dependenciesHash: skeleton.dependenciesHash,
      status: "pass",
      report: pass(skeleton.contentHash, skeleton.dependenciesHash) as never,
    },
  });
  async function planUnits(keys: string[], type: "episode" | "segment") {
    current = await readWritingWorkspace(owner, w.id);
    await startWritingJob(owner, w.id, {
      action: "plan",
      artifactKind: "plan",
      unitKey: "global",
      expectedVersion: current.version,
      idempotencyKey: randomUUID(),
    });
    job = await claimWritingJob(owner);
    const units = keys.map((key, i) => ({
      key,
      order: i + 1,
      title: key,
      unitType: type,
      parentKey: null,
      summary: key,
    }));
    await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, {
      content: { units },
      text: "当前规划",
      units,
    });
    const planned = await readWritingWorkspace(owner, w.id);
    expect(planned.activeJob).toMatchObject({
      action: "review",
      artifactKind: "plan",
    });
    const plan = planned.artifacts.find(
      (artifact) => artifact.kind === "plan"
    )!;
    const reviewJob = (await claimWritingJob(owner))!;
    await commitWritingResult(
      reviewJob.id,
      reviewJob.leaseToken!,
      reviewJob.fence,
      {
        content: plan.content,
        text: plan.text,
        review: pass(plan.contentHash, plan.dependenciesHash),
      }
    );
    return readWritingWorkspace(owner, w.id);
  }
  current = await planUnits(["e1", "e2", "e3"], "episode");
  expect(current.units).toHaveLength(3);
  current = await planUnits(["e1", "e2"], "episode");
  expect(current.units.map((u) => u.key)).toEqual(["e1", "e2"]);
  expect(await prisma.writingUnit.count({ where: { workspaceId: w.id } })).toBe(
    3
  );
  // 这里只验证计划单元替换协议，模型体裁/规格合同由engine测试分别验证。
  current = await planUnits(["segment1", "segment2"], "segment");
  expect(current.units.map((u) => u.key)).toEqual(["segment1", "segment2"]);
  expect(await prisma.writingUnit.count({ where: { workspaceId: w.id } })).toBe(
    5
  );
});
it("真实DB：锁定稿修订在排队前拒绝，不预占调用预算或生成unknown", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  const job = await claimWritingJob(owner);
  await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, draft);
  let now = await readWritingWorkspace(owner, w.id);
  now = await editWritingArtifact(owner, w.id, {
    artifactId: now.artifacts.find(({ kind }) => kind === "skeleton")!.id,
    expectedVersion: now.version,
    locked: true,
  });
  await expect(
    startWritingJob(owner, w.id, {
      action: "revise",
      artifactKind: "skeleton",
      unitKey: "global",
      expectedVersion: now.version,
      idempotencyKey: randomUUID(),
    })
  ).rejects.toThrow("锁定");
  expect((await readWritingWorkspace(owner, w.id)).budgetUsed).toBe(0);
  expect(
    await prisma.writingJob.count({
      where: { workspaceId: w.id, status: "UNKNOWN" },
    })
  ).toBe(0);
});
it("真实DB：扫描租约后响应才落盘，恢复锁内重读会补提交而非unknown", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  const job = await claimWritingJob(owner);
  const attempt = await prisma.writingAttempt.create({
    data: {
      jobId: job!.id,
      number: 1,
      status: "SUBMITTING",
      fence: job!.fence,
      inputHash: "race",
      configId: "local",
      model: "local-test",
      submissionIntentAt: new Date(),
    },
  });
  await prisma.writingJob.update({
    where: { id: job!.id },
    data: { leaseUntil: new Date(Date.now() - 1000) },
  });
  const original = prisma.writingJob.findMany.bind(prisma.writingJob);
  const spy = vi
    .spyOn(prisma.writingJob, "findMany")
    .mockImplementationOnce((async (args: Parameters<typeof original>[0]) => {
      const rows = await original(args);
      await prisma.writingAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "RESPONSE_SAVED",
          responseSavedAt: new Date(),
          response: draft as never,
        },
      });
      return rows;
    }) as unknown as typeof original);
  try {
    await recoverWritingLeases(owner);
  } finally {
    spy.mockRestore();
  }
  expect(
    (await readWritingWorkspace(owner, w.id)).artifacts.find(
      ({ kind }) => kind === "skeleton"
    )!.text
  ).toBe(draft.text);
  expect(
    (await prisma.writingJob.findUnique({ where: { id: job!.id } }))?.status
  ).toBe("SUCCEEDED");
});

async function fullyReviewedUnits(completeScripts = false) {
  const w = await workspace();
  const units = [1, 2].map((n) => ({
    key: `e${n}`,
    order: n,
    title: `第${n}集`,
    unitType: "episode",
    parentKey: null,
    summary: "开门",
  }));
  await prisma.writingUnit.createMany({
    data: units.map((u) => ({ workspaceId: w.id, ...u })),
  });
  for (const [kind, key] of [
    ["skeleton", "global"],
    ["plan", "global"],
    ...units.flatMap((u) => [
      ["outline", u.key],
      ["beats", u.key],
      ["script", u.key],
    ]),
  ] as Array<["skeleton" | "plan" | "outline" | "beats" | "script", string]>) {
    const snapshot = await readWritingWorkspace(owner, w.id);
    const dependenciesHash = computeWritingDependencies(snapshot, kind, key);
    const text =
      key === "global"
        ? "全剧开门计划"
        : `${key.slice(1)}-1 内 日 店\n△她推开门。\n林秀兰：开始。`;
    const content =
      kind === "plan"
        ? { units }
        : kind === "skeleton"
          ? { title: "开门", characters: [{ id: "lin", name: "林秀兰" }] }
          : kind === "script" && completeScripts
            ? {
                title: "开门",
                unitKey: key,
                text,
                characterIds: ["lin"],
                props: [],
                estimatedSeconds: 10,
                events: [
                  {
                    id: `${key}.open`,
                    unitKey: key,
                    actorId: "lin",
                    action: "推开门",
                    object: "门",
                    outcome: "开门营业",
                    characterIds: ["lin"],
                    props: [],
                    evidence: "她推开门。",
                  },
                ],
              }
            : { title: "开门" };
    const contentHash = stableHash({ content, text });
    const artifact = await prisma.writingArtifact.create({
      data: { workspaceId: w.id, kind, unitKey: key, version: 1 },
    });
    const rev = await prisma.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: 1,
        content,
        text,
        contentHash,
        dependenciesHash,
        inputManifest: {},
        source: "manual",
      },
    });
    await prisma.writingArtifact.update({
      where: { id: artifact.id },
      data: { currentRevisionId: rev.id },
    });
    const report = pass(contentHash, dependenciesHash);
    report.readManifest = [{ id: rev.id, hash: contentHash, scope: "full" }];
    await prisma.writingReview.create({
      data: {
        revisionId: rev.id,
        contentHash,
        dependenciesHash,
        status: "pass",
        report: report as never,
      },
    });
  }
  return readWritingWorkspace(owner, w.id);
}

it("真实DB：本集首稿逐字落盘且并发保存只写一次，待上游审核后才能解析", async () => {
  const state = await workspace();
  await prisma.writingUnit.create({
    data: {
      workspaceId: state.id,
      key: "e1",
      order: 1,
      title: "开门",
      unitType: "episode",
      summary: "林秀兰开店",
    },
  });
  const text =
    "  \r\n1-1 内 日 老店\r\n△林秀兰用钥匙推开门。\r\n林秀兰：今天还开门。\r\n";
  const input = { unitKey: "e1", expectedVersion: state.version, text };
  await expect(saveWritingScriptDraft(other, state.id, input)).rejects.toThrow(
    "找不到剧本工作区"
  );
  await expect(
    saveWritingScriptDraft(owner, state.id, {
      ...input,
      text: text.replace("1-1", "2-1"),
    })
  ).rejects.toThrow("缺少本集/场1");
  const pending = await queue(state.id, state.version);
  await expect(
    saveWritingScriptDraft(owner, state.id, {
      ...input,
      expectedVersion: pending.version,
    })
  ).rejects.toThrow("本作品有写作任务");
  const paused = await pauseWritingWorkspace(owner, state.id);
  const request = { ...input, expectedVersion: paused.version };
  const results = await Promise.allSettled([
    saveWritingScriptDraft(owner, state.id, request),
    saveWritingScriptDraft(owner, state.id, request),
  ]);
  expect(results.map(({ status }) => status).sort()).toEqual([
    "fulfilled",
    "rejected",
  ]);
  const saved = await readWritingWorkspace(owner, state.id);
  const script = saved.artifacts.find(({ kind }) => kind === "script")!;
  expect(script).toMatchObject({
    text,
    version: 1,
    revisionNumber: 1,
    locked: true,
    confirmed: false,
    projectionStatus: "stale",
    review: null,
  });
  expect(
    await prisma.writingRevision.count({ where: { artifactId: script.id } })
  ).toBe(1);
  expect(saved.budgetUsed).toBe(state.budgetUsed);
  await expect(
    saveWritingScriptDraft(owner, state.id, {
      ...input,
      expectedVersion: saved.version,
    })
  ).rejects.toThrow("已有当前正文");
  const action = {
    artifactKind: "script" as const,
    unitKey: "e1",
    expectedVersion: saved.version,
  };
  await expect(
    startWritingJob(owner, state.id, {
      ...action,
      action: "parse",
      idempotencyKey: randomUUID(),
    })
  ).rejects.toThrow("上游稿件需要先完成当前版本审核");
  await expect(
    startWritingJob(owner, state.id, {
      ...action,
      action: "review",
      idempotencyKey: randomUUID(),
    })
  ).rejects.toThrow("请先解析确认结构");
});

it("真实DB：全剧规划直接修复时同步分集并独立审核新稿", async () => {
  const original = await fullyReviewedUnits();
  const base = original.artifacts.find((a) => a.kind === "plan")!;
  const script = original.artifacts.find((a) => a.kind === "script")!;
  const enqueue = (
    version: number,
    action: "revise" | "review",
    budgetLimit?: number
  ) =>
    startWritingJob(owner, original.id, {
      action,
      artifactKind: "plan",
      unitKey: "global",
      expectedVersion: version,
      idempotencyKey: randomUUID(),
      budgetLimit,
    });
  const commit = async (result: WritingEngineResult) => {
    const job = (await claimWritingJob(owner))!;
    return (await commitWritingResult(
      job.id,
      job.leaseToken!,
      job.fence,
      result
    ))!;
  };
  const units = (
    base.content.units as NonNullable<WritingEngineResult["units"]>
  ).map((unit) => ({ ...unit, title: unit.title + "修复" }));
  const revised = {
    content: { ...base.content, units },
    text: "修复后的全剧规划",
    units,
  };
  await enqueue(original.version, "review");
  const reviewed = await commit({
    ...base,
    review: {
      ...pass(base.contentHash, base.dependenciesHash),
      status: "needs_review",
      issues: [
        {
          severity: "warning",
          dimensionKey: "rhythm",
          evidence: base.text,
          location: "规划",
          message: "补充分集目标",
          proposedChange: "明确每集目标",
        },
      ],
    },
  });
  await expect(
    enqueue(reviewed.version, "revise", reviewed.budgetUsed + 1)
  ).rejects.toThrow("需要两次文字调用");
  await enqueue(reviewed.version, "revise");
  const pending = await commit(revised);
  const savedPlan = pending.artifacts.find((a) => a.id === base.id)!;
  expect(savedPlan.revisionId).not.toBe(base.revisionId);
  expect(savedPlan).toMatchObject({ text: revised.text, review: null });
  expect(savedPlan.candidate).toBeUndefined();
  expect(pending.units.map((unit) => unit.title)).toEqual(
    units.map((unit) => unit.title)
  );
  expect(pending.artifacts.find((a) => a.id === script.id)).toMatchObject({
    text: script.text,
    revisionId: script.revisionId,
    stale: true,
  });
  expect(pending.activeJob).toMatchObject({
    action: "review",
    artifactKind: "plan",
    directRepair: true,
  });
  const ctx = await buildWritingGenerationContext(
    prisma,
    owner,
    original.id,
    "review",
    "plan",
    "global"
  );
  expect(ctx.target?.revisionId).toBe(savedPlan.revisionId);
  expect(ctx.priorRepairReview?.issues[0].message).toBe("补充分集目标");

  vi.mocked(generateWritingArtifact).mockRejectedValueOnce(
    Object.assign(new Error("无效审核"), { candidateText: "bad report" })
  );
  expect(await runOneWritingJob(owner)).toBe(true);
  const failed = await readWritingWorkspace(owner, original.id);
  expect(failed.jobs[0]).toMatchObject({
    action: "review",
    status: "FAILED_CONTENT",
    directRepair: true,
  });
  expect(failed.artifacts.find((a) => a.id === base.id)?.revisionId).toBe(
    savedPlan.revisionId
  );
  await enqueue(failed.version, "review");
  const checked = await commit({
    ...revised,
    review: pass(savedPlan.contentHash, savedPlan.dependenciesHash),
  });
  expect(checked.artifacts.find((a) => a.id === base.id)).toMatchObject({
    revisionId: savedPlan.revisionId,
    review: { status: "pass", contentHash: savedPlan.contentHash },
  });
  expect(checked.activeJob).toBeNull();
  expect(
    await prisma.writingRevision.findUnique({ where: { id: base.revisionId } })
  ).toMatchObject({ text: base.text, candidate: false });
});

it("真实DB：终审跨集修复先保留全部候选，独立复审后才原子采用", async () => {
  const original = await fullyReviewedUnits(true);
  const plan = original.artifacts.find(({ kind }) => kind === "plan")!;
  const scripts = original.artifacts
    .filter(({ kind }) => kind === "script")
    .sort((a, b) => a.unitKey.localeCompare(b.unitKey));
  await startWritingJob(owner, original.id, {
    action: "final_review",
    artifactKind: "plan",
    unitKey: "global",
    expectedVersion: original.version,
    idempotencyKey: randomUUID(),
  });
  const job = (await claimWritingJob(owner))!;
  const quote = "林秀兰：开始。";
  const readManifest = [plan, ...scripts].map(
    ({ revisionId: id, contentHash: hash }) => ({
      id,
      hash,
      scope: "full" as const,
    })
  );
  const reviewed = (await commitWritingResult(
    job.id,
    job.leaseToken!,
    job.fence,
    {
      text: plan.text,
      content: plan.content,
      review: {
        ...pass(plan.contentHash, plan.dependenciesHash),
        status: "needs_review",
        readManifest,
        issues: [
          {
            id: "QC-cross-1",
            status: "FIX_REQUIRED",
            severity: "warning",
            location: "第1、2集",
            dimensionKey: "causality",
            evidence: quote,
            message: "交接的台词混淆",
            proposedChange: "说明交接阶段",
            crossEpisode: true,
            episodes: [1, 2],
            citations: scripts.map(({ revisionId }, index) => ({
              revisionId,
              quote,
              episode: index + 1,
            })),
          },
        ],
      },
    }
  ))!;
  const prepare = {
    action: "prepare" as const,
    reviewId: reviewed.finalReview!.id!,
    issueId: "QC-cross-1",
    expectedVersion: reviewed.version,
    patches: scripts.map(({ revisionId }, index) => ({
      revisionId,
      before: quote,
      after: index === 0 ? "林秀兰：先等交接。" : "林秀兰：现在开门。",
    })),
  };
  await expect(
    writingRepairBatch(owner, original.id, {
      ...prepare,
      patches: [
        prepare.patches[0],
        { ...prepare.patches[1], before: "未在报告引用的句子" },
      ],
    })
  ).rejects.toThrow("第2集");
  expect(
    await prisma.writingRevision.count({
      where: {
        artifactId: { in: scripts.map(({ id }) => id) },
        candidate: true,
      },
    })
  ).toBe(0);
  let state = await writingRepairBatch(owner, original.id, prepare);
  const stagedScripts = scripts.map(
    ({ id }) => state.artifacts.find((a) => a.id === id)!
  );
  expect(stagedScripts.map(({ revisionId }) => revisionId)).toEqual(
    scripts.map(({ revisionId }) => revisionId)
  );
  const candidateRevisionIds = stagedScripts.map(
    ({ candidate }) => candidate!.revisionId
  );
  const apply = () =>
    writingRepairBatch(owner, original.id, {
      action: "apply",
      expectedVersion: state.version,
      candidateRevisionIds,
    });
  await expect(apply()).rejects.toThrow("独立复审");

  for (const script of stagedScripts) {
    const candidate = script.candidate!;
    await startWritingJob(owner, original.id, {
      action: "review",
      artifactKind: "script",
      unitKey: script.unitKey,
      reviewCandidateRevisionId: candidate.revisionId,
      idempotencyKey: randomUUID(),
      expectedVersion: state.version,
    });
    const review = (await claimWritingJob(owner))!;
    const record = await prisma.writingRevision.findUniqueOrThrow({
      where: { id: candidate.revisionId },
    });
    state = (await commitWritingResult(
      review.id,
      review.leaseToken!,
      review.fence,
      {
        text: candidate.text,
        content: candidate.content,
        review: {
          ...pass(record.contentHash, record.dependenciesHash),
          readManifest: [
            { id: record.id, hash: record.contentHash, scope: "full" },
          ],
        },
      }
    ))!;
  }
  await expect(apply()).resolves.toMatchObject({ status: "needs_review" });
  const fresh = await readWritingWorkspace(owner, original.id);
  const adoptedScripts = scripts.map(
    ({ id }) => fresh.artifacts.find((a) => a.id === id)!
  );
  expect(adoptedScripts.map(({ revisionId }) => revisionId)).toEqual(
    candidateRevisionIds
  );
  expect(adoptedScripts[1].stale).toBe(true);
  expect(
    await prisma.writingRevision.count({
      where: { id: { in: scripts.map(({ revisionId }) => revisionId) } },
    })
  ).toBe(2);
});

it.each([
  ["outline", "revise"],
  ["beats", "revise"],
  ["script", "revise"],
  ["script", "polish"],
] as const)("真实DB：分集%s %s 应用新稿并保留旧版本", async (kind, action) => {
  const original = await fullyReviewedUnits();
  const base = original.artifacts.find(
    (a) => a.kind === kind && a.unitKey === "e1"
  )!;
  let expectedVersion = original.version;
  const request = {
    action,
    artifactKind: kind,
    unitKey: "e1",
    expectedVersion,
    idempotencyKey: randomUUID(),
  };
  if (action === "revise") {
    await prisma.writingArtifact.update({
      where: { id: base.id },
      data: { stale: true },
    });
    await expect(startWritingJob(owner, original.id, request)).rejects.toThrow(
      "审核当前版本"
    );
    await prisma.writingArtifact.update({
      where: { id: base.id },
      data: { stale: false },
    });
    await startWritingJob(owner, original.id, {
      ...request,
      action: "review",
      idempotencyKey: randomUUID(),
    });
    const audit = (await claimWritingJob(owner))!;
    const reviewed = (await commitWritingResult(
      audit.id,
      audit.leaseToken!,
      audit.fence,
      {
        ...base,
        review: {
          ...pass(base.contentHash, base.dependenciesHash),
          status: "needs_review",
          issues: [
            {
              severity: "warning",
              evidence: base.text,
              location: "开场",
              message: "补充行动",
              proposedChange: "补充行动后果",
            },
          ],
        },
      }
    ))!;
    expectedVersion = reviewed.version;
  }
  await startWritingJob(owner, original.id, { ...request, expectedVersion });
  const job = (await claimWritingJob(owner))!;
  const text = base.text + "\n林秀兰：还有一件事。";
  const finished = (await commitWritingResult(
    job.id,
    job.leaseToken!,
    job.fence,
    {
      content: base.content,
      text,
    }
  ))!;
  expect(finished.artifacts.find((item) => item.id === base.id)).toMatchObject({
    text,
    review: null,
  });
  const previous = await prisma.writingRevision.findUnique({
    where: { id: base.revisionId },
  });
  expect(previous?.text).toBe(base.text);
  if (action === "revise") {
    const repaired = finished.artifacts.find((item) => item.id === base.id)!;
    expect(finished.activeJob).toMatchObject({
      action: "review",
      artifactKind: kind,
      unitKey: "e1",
      directRepair: true,
    });
    const audit = (await claimWritingJob(owner))!;
    expect(audit.targetRevisionId).toBe(repaired.revisionId);
    const checked = await commitWritingResult(
      audit.id,
      audit.leaseToken!,
      audit.fence,
      {
        content: base.content,
        text,
        review: pass(repaired.contentHash, repaired.dependenciesHash),
      }
    );
    expect(checked?.activeJob).toBeNull();
    expect(
      checked?.artifacts.find((item) => item.id === base.id)?.review?.status
    ).toBe("pass");
  } else {
    expect(finished.activeJob).toBeNull();
  }
});

it("真实DB：超长正文修复保留已确认稿件和审核，记录校验失败及模型回执", async () => {
  const original = await fullyReviewedUnits();
  const base = original.artifacts.find(
    ({ kind, unitKey }) => kind === "script" && unitKey === "e1"
  )!;
  const confirmed = await editWritingArtifact(owner, original.id, {
    artifactId: base.id,
    expectedVersion: original.version,
    confirmed: true,
  });
  const submit = (action: "review" | "revise", expectedVersion: number) =>
    startWritingJob(owner, original.id, {
      action,
      artifactKind: "script",
      unitKey: "e1",
      expectedVersion,
      idempotencyKey: randomUUID(),
    });
  await submit("review", confirmed.version);
  const audit = (await claimWritingJob(owner))!;
  const reviewed = (await commitWritingResult(
    audit.id,
    audit.leaseToken!,
    audit.fence,
    {
      content: base.content,
      text: base.text,
      review: {
        ...pass(base.contentHash, base.dependenciesHash),
        status: "needs_review",
        issues: [
          {
            severity: "warning",
            dimensionKey: "rhythm",
            location: "时长",
            evidence: "林秀兰：开始。",
            message: "收紧开场节奏",
            proposedChange: "聚焦开门动作",
          },
        ],
      },
    }
  ))!;
  const before = reviewed.artifacts.find(({ id }) => id === base.id)!;
  expect(before.confirmed).toBe(true);
  await expect(
    startWritingJob(owner, original.id, {
      action: "revise",
      artifactKind: "script",
      unitKey: "e1",
      expectedVersion: reviewed.version,
      auto: true,
      directorContinuation: true,
      idempotencyKey: randomUUID(),
    })
  ).rejects.toThrow("人工锁定");
  const queued = await submit("revise", reviewed.version);
  const jobId = queued.activeJob!.id;
  const response = JSON.stringify({
    title: "开门",
    unitKey: "e1",
    text: `${base.text}\n△${"她在门口反复等待".repeat(30)}。`,
    estimatedSeconds: 18,
    characterIds: ["lin"],
    props: [],
    events: [
      {
        id: "e1.open",
        unitKey: "e1",
        actorId: "lin",
        action: "推开门",
        object: "门",
        outcome: "开门营业",
        characterIds: ["lin"],
        props: [],
        evidence: "她推开门。",
      },
    ],
  });
  const actual = await vi.importActual<
    typeof import("@/services/screenplay/generation")
  >("@/services/screenplay/generation");
  vi.mocked(preflightWritingGeneration).mockImplementationOnce(
    actual.preflightWritingGeneration
  );
  vi.mocked(generateWritingArtifact).mockImplementationOnce(
    actual.generateWritingArtifact
  );
  vi.mocked(chatCompletion).mockResolvedValueOnce(response);
  expect(await runOneWritingJob(owner)).toBe(true);

  const refreshed = await readWritingWorkspace(owner, original.id);
  expect(refreshed).toMatchObject({
    status: "needs_review",
    activeJob: null,
    error: expect.stringContaining("请合并重复表述或以短句替换"),
  });
  expect(refreshed.jobs[0]).toMatchObject({
    id: jobId,
    action: "revise",
    status: "FAILED_CONTENT",
  });
  expect(refreshed.artifacts.find(({ id }) => id === base.id)).toMatchObject({
    revisionId: before.revisionId,
    text: before.text,
    confirmed: true,
    review: before.review,
  });
  expect(
    await prisma.writingAttempt.findFirstOrThrow({ where: { jobId } })
  ).toMatchObject({
    status: "RESPONSE_SAVED",
    errorCode: "CONTENT_VALIDATION",
    response: { candidateText: response },
  });
  expect(
    await prisma.writingRevision.findFirstOrThrow({ where: { jobId } })
  ).toMatchObject({
    candidate: true,
    content: { rejectedDraft: true },
  });
  expect(
    await prisma.writingJob.count({ where: { workspaceId: original.id } })
  ).toBe(2);
});

it("真实DB：列表与工作区均排除历史规划的正文和过时审核", async () => {
  const w = await fullyReviewedUnits();
  const historical = await prisma.writingArtifact.create({
    data: { workspaceId: w.id, kind: "script", unitKey: "e99" },
  });
  const revision = await prisma.writingRevision.create({
    data: {
      artifactId: historical.id,
      number: 1,
      text: "旧99集",
      content: {},
      contentHash: "old",
      dependenciesHash: "old",
      inputManifest: {},
      source: "ai",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: historical.id },
    data: { currentRevisionId: revision.id },
  });
  const current = await readWritingWorkspace(owner, w.id);
  expect(current.artifacts.filter((a) => a.kind === "script")).toHaveLength(2);
  const row = (await listWritingWorkspaces(owner)).find((r) => r.id === w.id)!;
  expect(row.progress.scripts).toBe(2);
  expect(row.progress.reviewed).toBe(2);
  await prisma.writingWorkspace.update({
    where: { id: w.id },
    data: { settings: { ...settings(), expression: "修改表达" } as never },
  });
  const staleRow = (await listWritingWorkspaces(owner)).find(
    (r) => r.id === w.id
  )!;
  expect(staleRow.progress.reviewed).toBe(0);
});

it.each(["unknown", "needs_review"] as const)(
  "真实DB：final_review %s 不会把逐集通过误报completed",
  async (status) => {
    const w = await fullyReviewedUnits();
    await startWritingJob(owner, w.id, {
      action: "final_review",
      artifactKind: "plan",
      unitKey: "global",
      expectedVersion: w.version,
      idempotencyKey: randomUUID(),
      auto: true,
      budgetLimit: 3,
    });
    vi.mocked(generateWritingArtifact).mockImplementationOnce(async (ctx) => {
      const review = pass(
        ctx.target!.contentHash,
        ctx.target!.dependenciesHash
      );
      review.status = status;
      review.readManifest = ctx.artifacts
        .filter((a) => a.kind === "script")
        .map((a) => ({
          id: a.revisionId,
          hash: a.contentHash,
          scope: "summary",
        }));
      return { content: ctx.target!.content, text: ctx.target!.text, review };
    });
    await runOneWritingJob(owner);
    const current = await readWritingWorkspace(owner, w.id);
    expect(current.status).toBe("needs_review");
    expect(current.activeJob).toBeNull();
    expect(current.budgetUsed).toBe(1);
    expect(current.finalReview?.status).toBe(status);
    expect(
      current.artifacts.find((a) => a.kind === "plan")?.review?.status
    ).toBe("pass");
    expect(current.artifacts.filter((a) => a.kind === "script")).toHaveLength(
      2
    );
  }
);

it("真实DB：两轮自动修订分别保留审核来源并完成独立复审后暂停", async () => {
  const w = await fullyReviewedUnits();
  await startWritingJob(owner, w.id, {
    action: "review",
    artifactKind: "outline",
    unitKey: "e1",
    expectedVersion: w.version,
    idempotencyKey: randomUUID(),
    auto: true,
    budgetLimit: 10,
  });
  let revisionCount = 0;
  let reviewedRepairCount = 0;
  const respond = vi.mocked(generateWritingArtifact);
  respond.mockImplementation(async (ctx) => {
    const target = ctx.target!;
    if (ctx.action === "revise") {
      expect(ctx.review?.status).toBe("needs_review");
      revisionCount++;
      return {
        content: target.content,
        text: `${target.text}\n修订${revisionCount}`,
      };
    }
    if (ctx.priorRepairReview?.id) reviewedRepairCount++;
    return {
      content: target.content,
      text: target.text,
      review: {
        ...pass(target.contentHash, target.dependenciesHash),
        status: "needs_review",
        issues: [
          {
            severity: "warning",
            location: "开场",
            message: "仍待明确行动",
            evidence: "△她推开门。",
            proposedChange: "明确开门后的选择",
          },
        ],
      },
    };
  });
  try {
    for (let step = 0; step < 5; step++) await runOneWritingJob(owner);
    const current = await readWritingWorkspace(owner, w.id);
    expect(revisionCount).toBe(2);
    expect(reviewedRepairCount).toBe(2);
    expect(
      current.artifacts.find((a) => a.kind === "outline" && a.unitKey === "e1")
    ).toMatchObject({
      automaticRevisionDepth: 2,
      review: { status: "needs_review" },
    });
    expect(current.activeJob).toBeNull();
    expect(current.status).toBe("needs_review");
    expect(current.budgetUsed).toBe(5);
    expect(current.jobs[0].stop).toMatchObject({
      code: "issues_left",
      stage: "outline",
    });
    // 中间自动续写的任务没有停下，不记录。
    expect(current.jobs.slice(1).every((j) => !j.stop)).toBe(true);
  } finally {
    respond.mockReset();
  }
});

it("真实DB：逐集末次review耗尽预算时仍等待全局终审", async () => {
  const w = await fullyReviewedUnits();
  await startWritingJob(owner, w.id, {
    action: "review",
    artifactKind: "script",
    unitKey: "e2",
    expectedVersion: w.version,
    idempotencyKey: randomUUID(),
    auto: true,
    budgetLimit: 1,
  });
  vi.mocked(generateWritingArtifact).mockImplementationOnce(async (ctx) => ({
    content: ctx.target!.content,
    text: ctx.target!.text,
    review: pass(ctx.target!.contentHash, ctx.target!.dependenciesHash),
  }));
  await runOneWritingJob(owner);
  const current = await readWritingWorkspace(owner, w.id);
  expect(current.status).toBe("needs_review");
  expect(current.activeJob).toBeNull();
  expect(current.budgetUsed).toBe(1);
});

it("真实DB：恢复已保存的末集复审并对锁定规划启动只读终审", async () => {
  const w = await fullyReviewedUnits();
  const plan = w.artifacts.find((a) => a.kind === "plan")!;
  await editWritingArtifact(owner, w.id, {
    artifactId: plan.id,
    expectedVersion: w.version,
    locked: true,
  });
  const before = await readWritingWorkspace(owner, w.id);
  await startWritingJob(owner, w.id, {
    action: "review",
    artifactKind: "script",
    unitKey: "e2",
    expectedVersion: before.version,
    idempotencyKey: randomUUID(),
    auto: true,
    budgetLimit: 3,
  });
  const job = (await claimWritingJob(owner))!;
  const target = before.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === "e2"
  )!;
  await prisma.writingAttempt.create({
    data: {
      jobId: job.id,
      fence: job.fence,
      number: 1,
      inputHash: "saved",
      configId: "test",
      model: "test",
      status: "RESPONSE_SAVED",
      responseSavedAt: new Date(),
      response: {
        content: target.content,
        text: target.text,
        review: pass(target.contentHash, target.dependenciesHash),
      } as never,
    },
  });
  await prisma.writingJob.update({
    where: { id: job.id },
    data: { status: "COMMITTING", leaseUntil: new Date(0) },
  });
  const callsBefore = vi.mocked(generateWritingArtifact).mock.calls.length;
  await recoverWritingLeases(owner);
  const current = await readWritingWorkspace(owner, w.id);
  expect(current.jobs.find((row) => row.id === job.id)?.status).toBe(
    "SUCCEEDED"
  );
  expect(current.activeJob).toMatchObject({
    action: "final_review",
    unitKey: "global",
    status: "QUEUED",
  });
  expect(current.artifacts.find((a) => a.kind === "plan")).toMatchObject({
    revisionId: plan.revisionId,
    locked: true,
    review: { status: "pass" },
  });
  expect(vi.mocked(generateWritingArtifact).mock.calls.length).toBe(
    callsBefore
  );
  vi.mocked(generateWritingArtifact).mockImplementationOnce(async (ctx) => {
    const review = pass(ctx.target!.contentHash, ctx.target!.dependenciesHash);
    review.readManifest = ctx.artifacts
      .filter((a) => a.kind === "script")
      .map((a) => ({
        id: a.revisionId,
        hash: a.contentHash,
        scope: "summary",
      }));
    return { content: ctx.target!.content, text: ctx.target!.text, review };
  });
  await runOneWritingJob(owner);
  const complete = await readWritingWorkspace(owner, w.id);
  expect(complete.status).toBe("completed");
  const confirmed = await editWritingArtifact(owner, w.id, {
    artifactId: target.id,
    expectedVersion: complete.version,
    confirmed: true,
  });
  expect(confirmed).toMatchObject({
    status: "completed",
    finalReview: { status: "pass" },
  });
  expect(confirmed.artifacts.find((a) => a.id === target.id)).toMatchObject({
    revisionId: target.revisionId,
    confirmed: true,
    review: { status: "pass" },
  });
});

it("真实DB：续写前置条件拒绝时仍提交已保存的末集报告", async () => {
  const w = await fullyReviewedUnits();
  await startWritingJob(owner, w.id, {
    action: "review",
    artifactKind: "script",
    unitKey: "e2",
    expectedVersion: w.version,
    idempotencyKey: randomUUID(),
    auto: true,
    budgetLimit: 3,
  });
  const job = (await claimWritingJob(owner))!;
  const target = w.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === "e2"
  )!;
  await prisma.writingJob.create({
    data: {
      workspaceId: job.workspaceId,
      userId: job.userId,
      idempotencyKey: randomUUID(),
      inputHash: "unknown-call",
      action: "review",
      artifactKind: "script",
      unitKey: "e1",
      status: "UNKNOWN",
      baseVersion: job.baseVersion,
      dependenciesHash: job.dependenciesHash,
      snapshot: {},
      runEpoch: job.runEpoch,
    },
  });
  await commitWritingResult(job.id, job.leaseToken!, job.fence, {
    content: target.content,
    text: target.text,
    review: pass(target.contentHash, target.dependenciesHash),
  });
  const current = await readWritingWorkspace(owner, w.id);
  expect(current).toMatchObject({ status: "needs_review", activeJob: null });
  expect(current.error).toContain("有调用结果未知");
  expect(current.jobs.find((row) => row.id === job.id)?.status).toBe(
    "SUCCEEDED"
  );
  expect(current.jobs.some((row) => row.action === "final_review")).toBe(false);
});

it("真实DB：个人 Skill 隔离账号和模块，已保存版本可在删除后执行", async () => {
  const skill = await savePersonalWritingSkill(owner, {
    name: "分集节奏",
    content: "先写可见行动。",
  });
  expect(await listPersonalWritingSkills(other)).not.toContainEqual(skill);
  await expect(
    savePersonalWritingSkill(other, { ...skill, expectedVersion: 1 })
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    deletePersonalWritingSkill(other, skill.id, 1)
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    createWritingWorkspace(other, {
      title: "跨账号",
      operationId: randomUUID(),
      settings: {
        ...settings(),
        moduleSkills: { story: { personalSkills: [skill] } },
      },
    })
  ).rejects.toMatchObject({ status: 409 });
  const initial = await createApprovedWritingWorkspace(owner, {
    title: "私人规则",
    operationId: randomUUID(),
    settings: {
      ...settings(),
      personalSkills: [skill],
      moduleSkills: {
        story: {
          personalSkills: [{ ...skill, content: "请求中篡改的正文。" }],
        },
      },
    },
  });
  expect(initial.settings.personalSkills).toBeUndefined();
  expect(initial.settings.moduleSkills?.story?.personalSkills).toEqual([skill]);
  const pending = await queue(initial.id, initial.version);
  const latest = await savePersonalWritingSkill(owner, {
    ...skill,
    expectedVersion: 1,
    content: "下一集承接行动后果。",
  });
  await expect(
    deletePersonalWritingSkill(owner, skill.id, 1)
  ).rejects.toMatchObject({ status: 409 });
  await deletePersonalWritingSkill(owner, skill.id, latest.version);
  expect(await listPersonalWritingSkills(owner)).not.toContainEqual(latest);
  vi.mocked(generateWritingArtifact).mockResolvedValueOnce(draft);
  expect(await runOneWritingJob(owner)).toBe(true);
  expect(generateWritingArtifact).toHaveBeenLastCalledWith(
    expect.objectContaining({ personalSkills: [skill] }),
    expect.anything()
  );
  const current = await readWritingWorkspace(owner, pending.id);
  const plan = await buildWritingGenerationContext(
    prisma,
    owner,
    initial.id,
    "plan",
    "plan",
    "global"
  );
  expect(plan.personalSkills).toBeUndefined();
  const saved = await updateWritingWorkspace(owner, initial.id, {
    expectedVersion: current.version,
    settings: current.settings,
  });
  expect(saved.settings.moduleSkills?.story?.personalSkills).toEqual([skill]);
});

it("真实DB：实际preflight缺目标在提交意图前失败，零调用零预算", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  // 模拟入队后目标消失/任务不再满足条件，worker必须再次预检。
  await prisma.writingJob.updateMany({
    where: { workspaceId: w.id },
    data: { action: "review" },
  });
  const actual = await vi.importActual<
    typeof import("@/services/screenplay/generation")
  >("@/services/screenplay/generation");
  vi.mocked(preflightWritingGeneration).mockImplementationOnce(
    actual.preflightWritingGeneration
  );
  const callsBefore = vi.mocked(generateWritingArtifact).mock.calls.length;
  await runOneWritingJob(owner);
  const current = await readWritingWorkspace(owner, w.id);
  expect(current.status).toBe("failed");
  expect(current.budgetUsed).toBe(0);
  expect(current.jobs[0].status).toBe("FAILED");
  expect(current.jobs[0].stop?.code).toBe("changed");
  expect(
    await prisma.writingAttempt.count({ where: { job: { workspaceId: w.id } } })
  ).toBe(0);
  expect(vi.mocked(generateWritingArtifact).mock.calls.length).toBe(
    callsBefore
  );
});

it("真实DB：确认12集后旧模型失效保留旧稿，换模型重试使用新规格", async () => {
  const initial = await workspace();
  await queue(initial.id, initial.version);
  const originalJob = (await claimWritingJob(owner))!;
  await commitWritingResult(
    originalJob.id,
    originalJob.leaseToken!,
    originalJob.fence,
    draft
  );
  const old = await readWritingWorkspace(owner, initial.id);
  const draftEdited = await updateWritingWorkspace(owner, initial.id, {
    expectedVersion: old.version,
    settings: {
      ...old.settings,
      wordsPerUnit: 600,
      specification: {
        medium: "short_drama",
        episodeCount: 12,
        targetEpisodeSeconds: 75,
      },
    },
  });
  const edited = await approveWritingDraft(owner, draftEdited);
  await queue(initial.id, edited.version);
  vi.mocked(getUserLLMConfig).mockRejectedValueOnce(
    new Error("所选模型不在当前配置的可用模型列表中")
  );
  await runOneWritingJob(owner);
  const failed = await readWritingWorkspace(owner, initial.id);
  expect(failed.error).toContain("重新选择可用模型并保存");
  expect(failed.budgetUsed).toBe(edited.budgetUsed);
  expect(
    failed.artifacts.find(({ kind }) => kind === "skeleton")!
  ).toMatchObject({
    revisionId: old.artifacts.find(({ kind }) => kind === "skeleton")!
      .revisionId,
    stale: true,
  });
  const reconfigured = await updateWritingWorkspace(owner, initial.id, {
    expectedVersion: failed.version,
    settings: { ...failed.settings, modelId: "new-model" },
  });
  await queue(initial.id, reconfigured.version);
  vi.mocked(generateWritingArtifact).mockResolvedValueOnce({
    ...draft,
    text: "重新生成的12集骨架",
  });
  await runOneWritingJob(owner);
  expect(vi.mocked(generateWritingArtifact)).toHaveBeenLastCalledWith(
    expect.objectContaining({
      settings: writingStorySettings(
        writingBaselineSettings(
          reconfigured.settings,
          reconfigured.requirementsBaseline
        )
      ),
    }),
    expect.anything()
  );
  const updated = await readWritingWorkspace(owner, initial.id);
  expect(
    updated.artifacts.find(({ kind }) => kind === "skeleton")!
  ).toMatchObject({
    text: "重新生成的12集骨架",
    stale: false,
  });
});

it("真实DB：写好以后换文字模型、画风或画幅，稿子不过期；改故事设定才过期", async () => {
  const initial = await workspace();
  await queue(initial.id, initial.version);
  const job = (await claimWritingJob(owner))!;
  await commitWritingResult(job.id, job.leaseToken!, job.fence, draft);
  const written = await readWritingWorkspace(owner, initial.id);
  const skeleton = (snapshot: typeof written) =>
    snapshot.artifacts.find(({ kind }) => kind === "skeleton")!;
  expect(skeleton(written).stale).toBe(false);
  const change = async (
    from: typeof written,
    patch: Partial<typeof written.settings>
  ) =>
    updateWritingWorkspace(owner, initial.id, {
      expectedVersion: from.version,
      settings: { ...from.settings, ...patch },
    });
  const model = await change(written, { configId: "other", modelId: "new" });
  expect(model.settings).toMatchObject({ configId: "other", modelId: "new" });
  expect(skeleton(model).stale).toBe(false);
  const wide = await change(model, { style: "realistic", aspectRatio: "16:9" });
  expect(skeleton(wide).stale).toBe(false);
  const story = await approveWritingDraft(
    owner,
    await change(wide, { wordsPerUnit: 700 })
  );
  expect(skeleton(story).stale).toBe(true);
});

it("真实DB：多套骨架只占一次预算，明确采用指定候选才切换当前稿", async () => {
  const workspaceSnapshot = await workspace();
  await queue(workspaceSnapshot.id, workspaceSnapshot.version);
  const first = await claimWritingJob(owner);
  await commitWritingResult(first!.id, first!.leaseToken!, first!.fence, draft);
  const current = await readWritingWorkspace(owner, workspaceSnapshot.id);
  const idempotencyKey = randomUUID();
  const request = {
    action: "skeleton" as const,
    artifactKind: "skeleton" as const,
    unitKey: "global",
    expectedVersion: current.version,
    idempotencyKey,
    skeletonOptionCount: 2,
  };
  await startWritingJob(owner, workspaceSnapshot.id, request);
  await expect(
    startWritingJob(owner, workspaceSnapshot.id, {
      ...request,
      skeletonOptionCount: 3,
    })
  ).rejects.toThrow("同一操作凭证");
  vi.mocked(generateWritingArtifact).mockResolvedValueOnce({
    text: "",
    content: {},
    skeletonAlternatives: [
      {
        text: "第一套独立骨架",
        content: { title: "第一套", ending: "结局一" },
      },
      {
        text: "第二套独立骨架",
        content: { title: "第二套", ending: "结局二" },
      },
    ],
  });
  expect(await runOneWritingJob(owner)).toBe(true);
  const generated = await readWritingWorkspace(owner, workspaceSnapshot.id);
  const artifact = generated.artifacts.find(({ kind }) => kind === "skeleton")!;
  expect(generated.budgetUsed).toBe(1);
  expect(generated.jobs[0].status).toBe("SUCCEEDED");
  expect(artifact.revisionId).toBe(
    current.artifacts.find(({ kind }) => kind === "skeleton")!.revisionId
  );
  expect(artifact.skeletonCandidates?.map((option) => option.text)).toEqual([
    "第一套独立骨架",
    "第二套独立骨架",
  ]);
  const adopted = await editWritingArtifact(owner, workspaceSnapshot.id, {
    artifactId: artifact.id,
    expectedVersion: generated.version,
    applyCandidateRevisionId: artifact.skeletonCandidates![1].revisionId,
  });
  expect(
    adopted.artifacts.find(({ kind }) => kind === "skeleton")!.content.ending
  ).toBe("结局二");
  expect(
    adopted.artifacts.find(({ kind }) => kind === "skeleton")!
      .skeletonCandidates?.[0].content.ending
  ).toBe("结局一");
  expect(
    adopted.artifacts.find(({ kind }) => kind === "skeleton")!.review
  ).toBeNull();
});

it("真实DB：候选未采用时更新需求，旧方案不可采用并可重新生成", async () => {
  const initial = await workspace();
  const request = {
    action: "skeleton" as const,
    artifactKind: "skeleton" as const,
    unitKey: "global",
    skeletonOptionCount: 2,
  };
  await startWritingJob(owner, initial.id, {
    ...request,
    expectedVersion: initial.version,
    idempotencyKey: randomUUID(),
  });
  const job = await claimWritingJob(owner);
  await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, {
    text: "",
    content: {},
    skeletonAlternatives: [
      { text: "原方案一", content: { title: "方案一" } },
      { text: "原方案二", content: { title: "方案二" } },
    ],
  });
  const current = await readWritingWorkspace(owner, initial.id);
  expect(
    current.artifacts.find(({ kind }) => kind === "skeleton")!.revisionId
  ).toBe("");
  const draftUpdated = await updateWritingWorkspace(owner, initial.id, {
    title: current.title,
    expectedVersion: current.version,
    settings: { ...current.settings, requirements: "调整后的故事需求" },
  });
  const revised = await approveWritingDraft(owner, draftUpdated);
  expect(
    revised.artifacts
      .find(({ kind }) => kind === "skeleton")!
      .skeletonCandidates?.every((option) => option.stale)
  ).toBe(true);
  await expect(
    editWritingArtifact(owner, initial.id, {
      artifactId: revised.artifacts.find(({ kind }) => kind === "skeleton")!.id,
      expectedVersion: revised.version,
      applyCandidateRevisionId: current.artifacts.find(
        ({ kind }) => kind === "skeleton"
      )!.skeletonCandidates![0].revisionId,
    })
  ).rejects.toThrow("候选依赖已变化");
  const regenerated = await startWritingJob(owner, initial.id, {
    ...request,
    expectedVersion: revised.version,
    idempotencyKey: randomUUID(),
  });
  expect(regenerated.activeJob?.action).toBe("skeleton");
  await pauseWritingWorkspace(owner, initial.id);
});

it("真实DB：应用超时单独记账，等待核对且不自动再次调用", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  vi.mocked(generateWritingArtifact).mockClear();
  vi.mocked(generateWritingArtifact).mockRejectedValueOnce(
    new TimeoutAbortError("LLM chatCompletion timeout (660000ms)")
  );
  expect(await runOneWritingJob(owner)).toBe(true);
  const result = await readWritingWorkspace(owner, w.id);
  expect(result.status).toBe("unknown");
  expect(result.budgetUsed).toBe(1);
  expect(result.error).toContain("等待模型返回超时");
  const attempt = await prisma.writingAttempt.findFirstOrThrow({
    where: { jobId: result.jobs[0].id },
  });
  expect(attempt).toMatchObject({
    status: "UNKNOWN",
    errorCode: "UPSTREAM_TIMEOUT",
    responseSavedAt: null,
  });
  expect(await runOneWritingJob(owner)).toBe(false);
  expect(generateWritingArtifact).toHaveBeenCalledTimes(1);
});

it.each(["manual", "doctor", "doctor_auto"])(
  "真实DB：直接修复保存新骨架并自动审核该版本（%s）",
  async (mode) => {
    const doctor = mode !== "manual";
    const workspaceSnapshot = doctor
      ? await workspace()
      : await createApprovedWritingWorkspace(owner, {
          title: "电影",
          settings: {
            ...settings(),
            specification: defaultWritingSettings("film").specification,
          },
          operationId: randomUUID(),
        });
    await queue(workspaceSnapshot.id, workspaceSnapshot.version);
    const generated = (await claimWritingJob(owner))!;
    const original = await commitWritingResult(
      generated.id,
      generated.leaseToken!,
      generated.fence,
      draft
    );
    const base = original!.artifacts.find(({ kind }) => kind === "skeleton")!;
    const enqueue = (
      version: number,
      action: "review" | "revise",
      reviewCandidateRevisionId?: string
    ) =>
      startWritingJob(owner, workspaceSnapshot.id, {
        action,
        artifactKind: "skeleton",
        unitKey: "global",
        idempotencyKey: randomUUID(),
        expectedVersion: version,
        reviewCandidateRevisionId,
        auto: mode === "doctor_auto" && action === "revise",
      });
    await enqueue(original!.version, "review");
    const audit = (await claimWritingJob(owner))!;
    const reported = await commitWritingResult(
      audit.id,
      audit.leaseToken!,
      audit.fence,
      {
        ...draft,
        review: {
          ...pass(base.contentHash, base.dependenciesHash),
          ...(doctor
            ? {
                reviewSkill: {
                  id: "drama-story-doctor",
                  version: "2.0.0",
                  digest: "test",
                  sourceRevisionId: base.revisionId,
                },
              }
            : {}),
          status: "needs_review",
          issues: [
            {
              severity: "warning",
              location: "开场",
              message: "动机薄弱",
              evidence: "林秀兰重新开门",
              proposedChange: "增加行动代价",
            },
          ],
        },
      }
    );
    await enqueue(reported!.version, "revise");
    const revision = (await claimWritingJob(owner))!;
    const revised = {
      ...draft,
      text: "林秀兰典当首饰重新开门，三个年轻人各自成长。",
    };
    const pending = await commitWritingResult(
      revision.id,
      revision.leaseToken!,
      revision.fence,
      {
        ...revised,
        skeletonRevision: {
          changes: [
            {
              section: "synopsis",
              issue: 1,
              before: "重新开门",
              after: "典当首饰重新开门",
              reason: "行动代价",
            },
          ],
          pending: [],
        },
      }
    );
    const saved = pending!.artifacts.find(({ kind }) => kind === "skeleton")!;
    expect(saved.revisionId).not.toBe(base.revisionId);
    expect(saved.text).toBe(revised.text);
    expect(saved.review).toBeNull();
    expect(saved.candidate).toBeUndefined();
    expect(pending!.activeJob).toMatchObject({
      action: "review",
      directRepair: true,
    });
    const reopen = await readWritingWorkspace(owner, workspaceSnapshot.id);
    expect(reopen.activeJob?.id).toBe(pending!.activeJob?.id);
    const context = await buildWritingGenerationContext(
      prisma,
      owner,
      workspaceSnapshot.id,
      "review",
      "skeleton",
      "global"
    );
    expect(context.target?.revisionId).toBe(saved.revisionId);
    expect(context.originalSkeleton?.revisionId).toBe(base.revisionId);
    expect(context.skeletonRepairChanges?.changes[0].reason).toBe("行动代价");
    expect(context.priorRepairReview?.issues[0].message).toBe("动机薄弱");
    const review = (await claimWritingJob(owner))!;
    expect(review.targetRevisionId).toBe(saved.revisionId);
    const checked = await commitWritingResult(
      review.id,
      review.leaseToken!,
      review.fence,
      {
        ...revised,
        review: {
          ...pass(saved.contentHash, saved.dependenciesHash),
          readManifest: [
            {
              id: base.revisionId,
              hash: base.contentHash,
              scope: "full",
              historical: true,
            },
            { id: saved.revisionId, hash: saved.contentHash, scope: "full" },
          ],
        },
      }
    );
    expect(
      checked!.artifacts.find(({ kind }) => kind === "skeleton")!
    ).toMatchObject({
      revisionId: saved.revisionId,
      text: revised.text,
      stale: false,
      review: { status: "pass", contentHash: saved.contentHash },
    });
    expect(checked!.activeJob?.action).toBe(
      mode === "doctor_auto" ? "plan" : undefined
    );
    if (checked!.activeJob)
      await pauseWritingWorkspace(owner, workspaceSnapshot.id);
    const old = await prisma.writingRevision.findUniqueOrThrow({
      where: { id: base.revisionId },
      include: { reviews: true },
    });
    expect(old.text).toBe(draft.text);
    expect(old.reviews[0].status).toBe("needs_review");
  }
);

it("真实DB：审核输出无效时只保留调用响应，原稿与修订候选不变", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  const generated = (await claimWritingJob(owner))!;
  const original = (await commitWritingResult(
    generated.id,
    generated.leaseToken!,
    generated.fence,
    draft
  ))!;
  const queued = await startWritingJob(owner, w.id, {
    action: "review",
    artifactKind: "skeleton",
    unitKey: "global",
    idempotencyKey: randomUUID(),
    expectedVersion: original.version,
  });
  vi.mocked(generateWritingArtifact).mockRejectedValueOnce(
    Object.assign(new Error("结果无效"), { candidateText: "不完整的报告" })
  );
  expect(await runOneWritingJob(owner)).toBe(true);
  const current = await readWritingWorkspace(owner, w.id);
  expect(current.artifacts).toEqual(original.artifacts);
  expect(current.error).toContain("审核未返回有效报告");
  const attempt = await prisma.writingAttempt.findFirstOrThrow({
    where: { jobId: queued.activeJob!.id },
  });
  expect(attempt.response).toEqual({ candidateText: "不完整的报告" });
});

it("骨架自动审核失败后可重新审核当前稿，再按新意见修复", async () => {
  const ws = await workspace();
  const request = { artifactKind: "skeleton" as const, unitKey: "global" };
  const start = (version: number, action: "review" | "revise") =>
    startWritingJob(owner, ws.id, {
      ...request,
      action,
      expectedVersion: version,
      idempotencyKey: randomUUID(),
    });
  const commit = async (result: WritingEngineResult) => {
    const job = (await claimWritingJob(owner))!;
    return (await commitWritingResult(
      job.id,
      job.leaseToken!,
      job.fence,
      result
    ))!;
  };
  const report = (
    target: WritingArtifactSnapshot,
    evidence: string
  ): WritingReview => ({
    ...pass(target.contentHash, target.dependenciesHash),
    status: "needs_review",
    issues: [
      {
        severity: "warning",
        location: "开场",
        message: "待修",
        evidence,
        proposedChange: "补足行动",
      },
    ],
  });

  await queue(ws.id, ws.version);
  const origin = await commit(draft);
  const base = origin.artifacts.find(({ kind }) => kind === "skeleton")!;
  await start(origin.version, "review");
  const reviewed = await commit({
    ...draft,
    review: report(base, "林秀兰重新开门"),
  });
  await start(reviewed.version, "revise");
  const revised = {
    ...draft,
    text: draft.text.replace("重新开门", "典当首饰重新开门"),
  };
  const changes = {
    changes: [
      {
        section: "synopsis" as const,
        issue: 1,
        before: "重新开门",
        after: "典当首饰重新开门",
        reason: "补足代价",
      },
    ],
    pending: [],
  };
  const saved = await commit({ ...revised, skeletonRevision: changes });
  const repaired = saved.artifacts.find(({ kind }) => kind === "skeleton")!;
  await expect(start(saved.version, "revise")).rejects.toThrow("已有写作任务");
  vi.mocked(generateWritingArtifact)
    .mockReset()
    .mockRejectedValueOnce(
      Object.assign(new Error("无效审核"), { candidateText: "bad report" })
    );
  expect(await runOneWritingJob(owner)).toBe(true);
  const failed = await readWritingWorkspace(owner, ws.id);
  expect(failed.jobs[0]).toMatchObject({
    action: "review",
    status: "FAILED_CONTENT",
    directRepair: true,
  });
  expect(
    failed.artifacts.find(({ kind }) => kind === "skeleton")!
  ).toMatchObject({
    revisionId: repaired.revisionId,
    text: revised.text,
    review: null,
  });
  await expect(start(failed.version, "revise")).rejects.toThrow(
    "请先审核当前版本"
  );
  await start(failed.version, "review");
  const checked = await commit({
    ...revised,
    review: report(repaired, "三个年轻人各自成长"),
  });
  await start(checked.version, "revise");
  vi.mocked(generateWritingArtifact)
    .mockReset()
    .mockImplementationOnce(async (ctx) => {
      expect(ctx.target?.revisionId).toBe(repaired.revisionId);
      expect(ctx.review?.issues[0].evidence).toBe("三个年轻人各自成长");
      expect(ctx.revisionMemory?.[0].changes).toEqual(["补足代价"]);
      return {
        ...revised,
        text: revised.text.replace("各自成长", "在店里完成交接"),
        skeletonRevision: changes,
      };
    });
  expect(await runOneWritingJob(owner)).toBe(true);
  const next = await readWritingWorkspace(owner, ws.id);
  expect(
    next.artifacts.find(({ kind }) => kind === "skeleton")!.text
  ).toContain("典当首饰重新开门，三个年轻人在店里完成交接");
  expect(next.activeJob).toMatchObject({
    action: "review",
    directRepair: true,
  });
  await pauseWritingWorkspace(owner, ws.id);
});

it("画布仅保存所选事件，新规划自动审核关联且保留相邻集", async () => {
  const baseSettings = settings();
  const w = await createApprovedWritingWorkspace(owner, {
    title: "老号",
    settings: {
      ...baseSettings,
      specification: { ...baseSettings.specification, episodeCount: 3 },
    },
    operationId: randomUUID(),
  });
  const execute = async (result: WritingEngineResult) => {
    const job = (await claimWritingJob(owner))!;
    return (await commitWritingResult(
      job.id,
      job.leaseToken!,
      job.fence,
      result
    ))!;
  };
  await queue(w.id, w.version);
  const seeded = await execute({
    ...draft,
    content: { ...draft.content, characters: [{ id: "c1" }, { id: "c2" }] },
  });
  const base = seeded.artifacts.find(({ kind }) => kind === "skeleton")!;
  await startWritingJob(owner, w.id, {
    action: "review",
    artifactKind: "skeleton",
    unitKey: "global",
    expectedVersion: seeded.version,
    idempotencyKey: randomUUID(),
  });
  const reviewed = await execute({
    ...draft,
    review: pass(base.contentHash, base.dependenciesHash),
  });
  await startWritingJob(owner, w.id, {
    action: "plan",
    artifactKind: "plan",
    unitKey: "global",
    expectedVersion: reviewed.version,
    idempotencyKey: randomUUID(),
  });
  const units = [1, 2, 3].map((order) => ({
    key: `e${order}`,
    order,
    title: `第${order}集`,
    unitType: "episode" as const,
    parentKey: "part",
    summary: "她开门迎客。",
    ...(order === 1 && {
      dramaticBeat: { ...dramaticBeat, eventId: "e1.event" },
    }),
  }));
  const content = {
    title: "老号",
    ending: "重建家业",
    parts: [{ id: "part", title: "重建", start: 1, end: 3, goal: "开门营业" }],
    units,
    events: units.map(({ key }) => ({
      id: `${key}.event`,
      unitKey: key,
      causedByEventIds: key === "e2" ? ["e1.event"] : [],
      actorId: "c1",
      action: "开门迎客",
      object: "店铺",
      outcome: "恢复营业",
      characterIds: ["c1"],
      props: [],
      evidence: "",
    })),
    continuityRecords: [
      {
        id: "payment",
        kind: "finance",
        unitKey: "e1",
        eventId: "e1.event",
        change: "支付首笔订金",
      },
    ],
    storylines: [
      {
        id: "main",
        kind: "main",
        title: "重建餐馆",
        start: "打烊",
        turns: [],
        ending: "重新开门",
        unitKeys: ["e1", "e2"],
        eventIds: ["e1.event", "e2.event"],
      },
    ],
    relationships: [],
    threads: [],
  };
  const planned = await execute({
    content,
    text: formatWritingPlan(WritingPlanZ.parse(content)),
    units,
  });
  const plan = planned.artifacts.find((artifact) => artifact.kind === "plan")!;
  const reviewedPlan = await execute({
    content,
    text: plan.text,
    review: pass(plan.contentHash, plan.dependenciesHash),
  });
  expect(
    reviewedPlan.factLedger?.find((fact) => fact.kind === "finance")
  ).toMatchObject({
    status: "proposed",
    source: { kind: "ai_inference", revisionId: plan.revisionId },
  });
  let ready = await editWritingArtifact(owner, w.id, {
    artifactId: plan.id,
    expectedVersion: reviewedPlan.version,
    confirmed: true,
  });
  const context = await buildWritingGenerationContext(
    prisma,
    owner,
    w.id,
    "outline",
    "outline",
    "e1"
  );
  expect(
    context.storyFacts?.find((fact) => fact.kind === "finance")
  ).toMatchObject({
    status: "confirmed",
    source: { kind: "confirmed_stage", revisionId: plan.revisionId },
  });
  expect(
    context.artifacts.find((a) => a.kind === "plan")?.content.units
  ).toEqual(units);
  expect(plan.text).toContain(dramaticBeat.detail);
  const actual = await vi.importActual<
    typeof import("@/services/screenplay/generation")
  >("@/services/screenplay/generation");
  for (const unitKey of ["e1", "e2", "e3"]) {
    const request = { artifactKind: "outline" as const, unitKey };
    const output = { content: {}, text: `分集大纲 ${unitKey}` };
    await startWritingJob(owner, w.id, {
      ...request,
      action: "outline",
      expectedVersion: ready.version,
      idempotencyKey: randomUUID(),
    });
    ready = await execute(output);
    const outline = ready.artifacts.find(
      (artifact) => artifact.kind === "outline" && artifact.unitKey === unitKey
    )!;
    const reviewContext = await buildWritingGenerationContext(
      prisma,
      owner,
      w.id,
      "review",
      "outline",
      unitKey
    );
    const { built } = actual.preflightWritingGeneration(reviewContext);
    if (unitKey === "e1")
      expect(built.payload).toMatchObject({
        dramaticBeat: { ...dramaticBeat, eventId: "e1.event" },
      });
    else expect(built.payload).not.toHaveProperty("dramaticBeat");
    expect(
      built.readManifest.find(({ id }) => id === plan.revisionId)
    ).toMatchObject({
      scope: "excerpt",
      planUnitHash: expect.any(String),
    });
    const selectedPlan = built.payload.artifacts.find(
      ({ kind }) => kind === "plan"
    );
    if (unitKey === "e3")
      expect(selectedPlan?.content?.events).toEqual([content.events[2]]);
    await startWritingJob(owner, w.id, {
      ...request,
      action: "review",
      expectedVersion: ready.version,
      idempotencyKey: randomUUID(),
    });
    ready = await execute({
      ...output,
      review: {
        ...pass(outline.contentHash, outline.dependenciesHash),
        readManifest: built.readManifest,
      },
    });
  }
  const nextContent = structuredClone(content);
  nextContent.events[0].actorId = "c2";
  nextContent.events[0].action = "带来收购合同";
  nextContent.units[0].dramaticBeat!.detail = "母亲捏住合同一角";
  const save = (next: typeof content) =>
    editWritingArtifact(owner, w.id, {
      artifactId: plan.id,
      expectedVersion: ready.version,
      planningEventId: "e1.event",
      content: next,
      text: JSON.stringify(next, null, 2),
    });
  const invalid = structuredClone(nextContent);
  const misbound = structuredClone(nextContent);
  misbound.units[0].dramaticBeat!.eventId = "e2.event";
  await expect(save(misbound)).rejects.toThrow("仅允许更新当前集所选事件");
  const extra = structuredClone(nextContent);
  extra.units[0].summary = "夹带改动摘要";
  await expect(save(extra)).rejects.toThrow("仅允许更新当前集所选事件");
  invalid.events[1].action = "夹带改动下一集";
  await expect(save(invalid)).rejects.toThrow("仅允许更新当前集所选事件");
  const moveInput = {
    artifactId: plan.id,
    expectedVersion: ready.version,
    planningMove: {
      eventId: "e3.event",
      toUnitKey: "e2",
      exchangeId: "e2.event",
    },
  };
  await expect(
    editWritingArtifact(owner, w.id, { ...moveInput, text: "夹带改稿" })
  ).rejects.toThrow("单独移动");
  await expect(
    editWritingArtifact(owner, w.id, {
      ...moveInput,
      planningMove: { ...moveInput.planningMove, exchangeId: "e1.event" },
    })
  ).rejects.toThrow("重新预览");
  await expect(
    editWritingArtifact(owner, w.id, {
      ...moveInput,
      planningMove: {
        eventId: "e1.event",
        toUnitKey: "e2",
        exchangeId: "e2.event",
      },
    })
  ).rejects.toThrow("前因");
  const saved = await save(nextContent);
  const current = saved.artifacts.find((artifact) => artifact.kind === "plan")!;
  expect(current.revisionId).not.toBe(plan.revisionId);
  expect(current).toMatchObject({
    locked: true,
    projectionStatus: "current",
    review: null,
    planningImpact: {
      changedUnits: ["e1"],
      nextUnits: ["e2"],
      characters: ["c1", "c2"],
      storylines: ["main"],
    },
  });
  expect(current.content.units).toEqual(nextContent.units);
  expect(current.content.events).toEqual([
    nextContent.events[0],
    content.events[1],
    content.events[2],
  ]);
  expect(saved.causalLinks).toEqual([
    {
      causeEventId: "e1.event",
      causeUnitKey: "e1",
      effectEventId: "e2.event",
      effectUnitKey: "e2",
      revisionId: current.revisionId,
    },
  ]);
  expect(saved.dependencyImpact).toContainEqual({
    artifactKind: "plan",
    unitKey: "global",
    revisionId: current.revisionId,
    affectedUnitKeys: ["e1", "e2"],
    characterIds: ["c1", "c2"],
    eventIds: ["e1.event", "e2.event"],
  });
  expect((await readWritingWorkspace(owner, w.id)).dependencyImpact).toEqual(
    saved.dependencyImpact
  );
  expect(
    saved.artifacts
      .filter((artifact) => artifact.kind === "outline")
      .map(({ unitKey, stale, review }) => [unitKey, stale, review?.status])
  ).toEqual(
    expect.arrayContaining([
      ["e1", true, "stale"],
      ["e2", true, "stale"],
      ["e3", false, "pass"],
    ])
  );
  expect(saved.activeJob).toMatchObject({
    action: "review",
    targetRevisionId: current.revisionId,
  });
  await execute({
    content: nextContent,
    text: current.text,
    review: pass(current.contentHash, current.dependenciesHash),
  });
  expect(
    await prisma.writingReview.count({
      where: { revisionId: current.revisionId },
    })
  ).toBe(1);
  expect(
    await prisma.writingReview.count({ where: { revisionId: plan.revisionId } })
  ).toBe(1);
  await expect(editWritingArtifact(owner, w.id, moveInput)).rejects.toThrow();
  const latest = await readWritingWorkspace(owner, w.id);
  const moved = await editWritingArtifact(owner, w.id, {
    ...moveInput,
    expectedVersion: latest.version,
  });
  const after = moved.artifacts.find((a) => a.kind === "plan")!;
  expect(after.content.events).toContainEqual({
    ...content.events[2],
    unitKey: "e2",
  });
  expect(after.content.events).toContainEqual({
    ...content.events[1],
    unitKey: "e3",
  });
  expect(after.locked).toBe(true);
  expect(moved.activeJob).toMatchObject({
    action: "review",
    targetRevisionId: after.revisionId,
  });
  expect(
    moved.artifacts
      .filter((a) => a.kind === "outline")
      .map((a) => a.text)
      .sort()
  ).toEqual(["分集大纲 e1", "分集大纲 e2", "分集大纲 e3"]);
  await pauseWritingWorkspace(owner, w.id);
});

it("真实DB：需求修复先保存建议，作者采用后版本和来源原子更新并重新审核", async () => {
  let state = await createWritingWorkspace(owner, {
    title: "老号",
    settings: {
      ...settings(),
      storyBrief: { audience: "家庭剧观众", endingDirection: "   " },
    },
    operationId: randomUUID(),
  });
  const original = state.settings.requirements;
  expect(state.storyRequirements).toMatchObject({
    brief: { audience: "家庭剧观众" },
    ending: { status: "undecided" },
  });
  const ideaOnSave = state.artifacts.find((item) => item.kind === "idea");
  expect(ideaOnSave?.content.storyRequirements).toEqual(
    state.storyRequirements
  );
  expect(state.factLedger).toContainEqual(
    expect.objectContaining({
      path: "storyRequirements.ending",
      value: { status: "undecided" },
      source: expect.objectContaining({
        kind: "user_setting",
        revisionId: ideaOnSave?.revisionId,
      }),
    })
  );
  const context = await buildWritingGenerationContext(
    prisma,
    owner,
    state.id,
    "skeleton",
    "skeleton",
    "global"
  );
  expect(context.storyRequirements).toEqual(state.storyRequirements);
  const request = { artifactKind: "idea" as const, unitKey: "global" };
  await startWritingJob(owner, state.id, {
    ...request,
    action: "review",
    expectedVersion: state.version,
    idempotencyKey: randomUUID(),
  });
  const job = (await claimWritingJob(owner))!;
  state = await readWritingWorkspace(owner, state.id);
  const idea = state.artifacts.find((item) => item.kind === "idea")!;
  expect(idea.text).toBe(original);
  state = (await commitWritingResult(job.id, job.leaseToken!, job.fence, {
    content: idea.content,
    text: idea.text,
    review: {
      ...pass(idea.contentHash, idea.dependenciesHash),
      status: "needs_review",
      quality: {
        protocol: 2,
        revisionId: idea.revisionId,
        version: 1,
        coveredEpisodes: [],
        chains: [],
        counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
        keyIssueIds: ["QC-test"],
        repairOrder: ["QC-test"],
        nextStage: "repair_required",
      },
      issues: [
        {
          id: "QC-test",
          status: "FIX_REQUIRED",
          dimensionKey: "character",
          priority: "P1",
          severity: "warning",
          repair: "automatic",
          location: "创意",
          evidence: original,
          message: "主角尚无选择",
          proposedChange: "让母亲先选择重开",
        },
      ],
    },
  }))!;
  await startWritingJob(owner, state.id, {
    ...request,
    action: "revise",
    expectedVersion: state.version,
    idempotencyKey: randomUUID(),
  });
  const revise = (await claimWritingJob(owner))!;
  const text = "母亲选择重开老餐馆，儿女以劳动补偿当初毁约造成的损失。";
  state = (await commitWritingResult(
    revise.id,
    revise.leaseToken!,
    revise.fence,
    {
      content: {
        ...idea.content,
        text,
        requirementsSuggestions: {
          analysis: "补充主角的行动",
          suggestions: [
            {
              id: "suggestion-1",
              field: "requirements",
              value: text,
              reason: "让主角主动重开餐馆",
              evidence: original,
            },
          ],
        },
      },
      text,
    }
  ))!;
  expect(state.settings.requirements).toBe(original);
  expect(state.artifacts.find(({ kind }) => kind === "idea")?.revisionId).toBe(
    idea.revisionId
  );
  const suggestion = state.artifacts.find(
    ({ kind }) => kind === "idea"
  )?.candidate;
  state = await applyWritingRequirementsSuggestions(owner, state.id, {
    expectedVersion: state.version,
    candidateRevisionId: suggestion!.revisionId,
    suggestionIds: ["suggestion-1"],
  });
  expect(state.settings.requirements).toBe(text);
  const repaired = state.artifacts.find((item) => item.kind === "idea")!;
  expect(repaired.content.storyRequirements).toEqual(state.storyRequirements);
  expect(state.storyRequirements?.ending).toEqual({ status: "undecided" });
  expect(repaired.revisionId).not.toBe(idea.revisionId);
  expect(repaired.stale).toBe(false);
  expect(
    (
      await prisma.writingRevision.findUniqueOrThrow({
        where: { id: idea.revisionId },
      })
    ).text
  ).toBe(original);
  const refreshed = await readWritingWorkspace(owner, state.id);
  expect(refreshed.activeJob).toMatchObject({
    action: "review",
    artifactKind: "idea",
  });
  await pauseWritingWorkspace(owner, state.id);
});

it.each([
  "手动",
  "导演修复",
  "导演续写",
  "补评",
  "阶段不适用",
  "复审未解决",
  "复审依赖不符",
  "复审中暂停",
])("真实DB：定向修复 %s 只根据复审问题决定采纳，保留原稿", async (mode) => {
  const directorContinuation = mode !== "手动";
  const auto = mode === "导演续写";
  let state = await workspace();
  const commit = async (result: WritingEngineResult) => {
    const job = (await claimWritingJob(owner))!;
    return (await commitWritingResult(
      job.id,
      job.leaseToken!,
      job.fence,
      result
    ))!;
  };
  const start = (action: "review" | "revise", extra = {}) =>
    startWritingJob(owner, state.id, {
      artifactKind: "skeleton",
      unitKey: "global",
      action,
      idempotencyKey: randomUUID(),
      expectedVersion: state.version,
      ...extra,
    });
  await queue(state.id, state.version);
  state = await commit(draft);
  const original = state.artifacts.find(({ kind }) => kind === "skeleton")!;
  const evidence = "林秀兰重新开门";
  const dimensions = (
    completeness: number,
    character: number
  ): WritingReview["dimensions"] => [
    {
      key: "completeness",
      label: "故事完整性",
      status: "PASS",
      score: completeness,
      reason: "有完整结局",
      evidence: [evidence],
    },
    {
      key: "character",
      label: "人物塑造",
      status: "PASS",
      score: character,
      reason: "角色有选择",
      evidence: [evidence],
    },
  ];
  await start("review", { directorContinuation: auto, auto });
  state = await commit({
    ...draft,
    review: {
      ...pass(original.contentHash, original.dependenciesHash),
      status: "needs_review",
      dimensions: dimensions(9, 8),
      issues: [
        {
          severity: "warning",
          location: "第1集",
          evidence,
          message: "补足开门动作",
          proposedChange: "出示钥匙",
        },
      ],
      quality: {
        protocol: 2,
        revisionId: original.revisionId,
        version: 1,
        coveredEpisodes: [1, 2],
        chains: [],
        counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
        keyIssueIds: [],
        repairOrder: [],
        nextStage: "repair_required",
      },
    },
  });
  if (auto) {
    expect(state.activeJob).toMatchObject({
      action: "revise",
      plannedRepair: true,
    });
  } else {
    await expect(start("revise")).rejects.toThrow("请先查看当前骨架的修复方案");
    await expect(
      start("revise", { repairBaseReviewId: "expired" })
    ).rejects.toThrow("审核已更新");
    const repairBaseReviewId = state.artifacts.find(
      ({ kind }) => kind === "skeleton"
    )!.review!.id;
    expect(directorSkeletonStep(state)).toMatchObject({
      action: "revise",
      repairBaseReviewId,
    });
    await start("revise", { directorContinuation, repairBaseReviewId });
  }
  const after = "林秀兰取出钥匙，重新开门";
  const candidateDraft = {
    ...draft,
    text: draft.text.replace(evidence, after),
    skeletonRevision: {
      changes: [
        {
          issue: 1,
          section: "synopsis" as const,
          before: evidence,
          after,
          reason: "补足动作",
        },
      ],
      pending: [],
    },
  };
  state = await commit(candidateDraft);
  const candidate = state.artifacts.find(
    ({ kind }) => kind === "skeleton"
  )!.candidate!;
  expect(
    state.artifacts.find(({ kind }) => kind === "skeleton")!.revisionId
  ).toBe(original.revisionId);
  expect(candidate.skeletonRevision?.plannedRepair).toBe(true);
  expect(state.activeJob?.reviewCandidateRevisionId).toBe(candidate.revisionId);
  const recheck = (unresolved = false): WritingEngineResult => ({
    ...candidateDraft,
    review: {
      ...pass(
        candidate.contentHash!,
        mode === "复审依赖不符" ? "old" : original.dependenciesHash
      ),
      dimensions: [
        ...dimensions(7, 9).map((dimension) =>
          mode === "补评" && dimension.key === "character"
            ? { ...dimension, score: null }
            : dimension
        ),
        ...(mode === "阶段不适用"
          ? ["rhythm", "continuity"].map((key) => ({
              key,
              label: key,
              status: "NOT_APPLICABLE" as const,
              score: null,
              reason: "本阶段暂无依据",
              evidence: [],
            }))
          : []),
      ],
      issues: unresolved
        ? [
            {
              severity: "critical",
              status: "FIX_REQUIRED",
              message: "拿错了钥匙",
              location: "第1集",
              evidence: after,
              proposedChange: "换回老店钥匙",
            },
          ]
        : [],
    },
  });
  if (!directorContinuation) {
    state = await commit(recheck(true));
    const adopt = () =>
      editWritingArtifact(owner, state.id, {
        artifactId: original.id,
        expectedVersion: state.version,
        applyCandidateRevisionId: candidate.revisionId,
      });
    await expect(adopt()).rejects.toThrow("复审仍有待解决的问题");
    expect(
      (await readWritingWorkspace(owner, state.id)).artifacts.find(
        ({ kind }) => kind === "skeleton"
      )!.text
    ).toBe(draft.text);
    await start("review", { reviewCandidateRevisionId: candidate.revisionId });
    state = await commit(recheck());
    expect(state.activeJob).toBeNull();
    expect(directorSkeletonStep(state)).toMatchObject({
      action: "adopt",
      artifactId: original.id,
      applyCandidateRevisionId: candidate.revisionId,
    });
    state = await adopt();
  } else {
    if (mode === "补评") {
      state = await commit(recheck());
      expect(state.activeJob?.reviewCandidateRevisionId).toBe(
        candidate.revisionId
      );
    }
    const job = (await claimWritingJob(owner))!;
    expect(job.snapshot).toMatchObject({
      directorContinuation: true,
      reviewCandidateRevisionId: candidate.revisionId,
    });
    if (mode === "复审中暂停") await pauseWritingWorkspace(owner, state.id);
    const result = recheck(mode === "复审未解决");
    const submit = () =>
      commitWritingResult(job.id, job.leaseToken!, job.fence, result);
    state = (await submit())!;
    expect(await submit()).toBeNull();
    if (mode === "复审中暂停")
      state = await readWritingWorkspace(owner, job.workspaceId);
    const plans = await prisma.writingJob.count({
      where: { workspaceId: state.id, action: "plan" },
    });
    const saved = state.artifacts.find(({ kind }) => kind === "skeleton")!;
    if (["复审未解决", "复审依赖不符", "复审中暂停"].includes(mode)) {
      expect(plans).toBe(0);
      expect(state.activeJob).toBeNull();
      expect(saved.revisionId).toBe(original.revisionId);
      expect(saved.text).toBe(draft.text);
      expect(saved.candidate?.revisionId).toBe(candidate.revisionId);
      return;
    }
    if (mode === "补评")
      expect(
        saved.review?.dimensions.find((d) => d.key === "character")?.reason
      ).toContain("这次没评");
    expect(state.activeJob).toMatchObject({
      action: "plan",
      artifactKind: "plan",
    });
    expect(plans).toBe(1);
    await pauseWritingWorkspace(owner, state.id);
  }
  expect(
    state.artifacts.find(({ kind }) => kind === "skeleton")!.revisionId
  ).toBe(candidate.revisionId);
  expect(
    (
      await prisma.writingRevision.findUniqueOrThrow({
        where: { id: original.revisionId },
      })
    ).text
  ).toBe(draft.text);
});

it("导入下载的剧本创建独立版本，保留原集数和正文，重复提交复用结果", async () => {
  const script = {
    title: "独立剧本",
    specification: settings().specification,
    units: [{ order: 2, title: "开店", text: "2-1 内 日 老店\n△她把门拉开。" }],
  };
  const requestId = randomUUID();
  const first = await importWritingScript(owner, requestId, script);
  const retry = await importWritingScript(owner, requestId, script);
  expect(retry).toEqual(first);
  await expect(readWritingWorkspace(other, first.id)).rejects.toThrow(
    "找不到剧本工作区"
  );
  const snapshot = await readWritingWorkspace(owner, first.id);
  expect(snapshot.units).toMatchObject([{ order: 2, title: "开店" }]);
  expect(
    snapshot.artifacts.find(({ kind }) => kind === "script")
  ).toMatchObject({
    text: script.units[0].text,
    confirmed: false,
    locked: false,
  });
  const download = await exportWritingDocument(
    owner,
    first.id,
    new URLSearchParams({ format: "json" })
  );
  const raw = await download.text();
  expect(parseWritingScriptDownload(JSON.parse(raw))).toEqual(script);
  expect(readScreenplayStoryboardSource(raw)).toContain(
    "第2集 开店\n2-1 内 日 老店"
  );
});

it("已完成分集按原稿版本只创建一次分镜，拒绝他人及过时原稿", async () => {
  const { prepareScreenplayStoryboard } =
    await import("@/services/screenplay/storyboard");
  const { downloadableTimedDocument } =
    await import("@/lib/timed-storyboard-file");
  const { timedDocumentSchema } = await import("@/lib/timed-storyboard");
  const spec = defaultWritingSettings("short_drama").specification;
  const text =
    "第5集 调解\n5-1 内 日\n场景：社区调解室\n人物：周敏\n△周敏拿起协议。\n周敏：我带来了。";
  const { id } = await importWritingScript(owner, randomUUID(), {
    title: "都市短剧",
    specification: {
      ...spec,
      medium: "short_drama",
      episodeCount: 6,
      targetEpisodeSeconds: 60,
    },
    units: [{ order: 5, title: "调解", text }],
  });
  const artifact = await prisma.writingArtifact.findFirstOrThrow({
    where: { workspaceId: id, kind: "script" },
  });
  const revisionId = artifact.currentRevisionId!;
  // 自己导入的成稿不用先检查就能做分镜，上游改过的仍要先核对正文。
  await prisma.writingArtifact.update({
    where: { id: artifact.id },
    data: { stale: true },
  });
  await expect(
    prepareScreenplayStoryboard(owner, id, "episode-5", revisionId)
  ).rejects.toMatchObject({ status: 409 });
  await prisma.writingArtifact.update({
    where: { id: artifact.id },
    data: { stale: false, projectionStatus: "current", confirmed: true },
  });
  await expect(
    prepareScreenplayStoryboard(other, id, "episode-5", revisionId)
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    prepareScreenplayStoryboard(owner, id, "episode-5", "stale")
  ).rejects.toMatchObject({ status: 409 });
  const [first, second] = await Promise.all([
    prepareScreenplayStoryboard(owner, id, "episode-5", revisionId),
    prepareScreenplayStoryboard(owner, id, "episode-5", revisionId),
  ]);
  expect(first).toEqual(second);
  expect(first.href).toContain("episodeId=5");
  const rows = await prisma.timedStoryboardRevision.findMany({
    where: { userId: owner, scope: `standalone:script-${revisionId}` },
  });
  expect(rows).toHaveLength(1);
  const document = timedDocumentSchema.parse(rows[0].document);
  expect(document.screenplay?.revisionId).toBe(revisionId);
  const { readEpisodeProduction } =
    await import("@/services/screenplay/storyboard");
  const snapshot = await readWritingWorkspace(owner, id);
  const request = {
    unitKey: "episode-5",
    revisionId,
    expectedVersion: snapshot.version,
  };
  const report = await readEpisodeProduction(owner, id, request);
  expect(report.references[0].entries).toContainEqual(
    expect.objectContaining({ name: "周敏", issue: "缺素材" })
  );
  expect(report.manifest.audioPlan[0].text).toBe("我带来了。");
  expect(document.screenplay?.production).toMatchObject({
    contentHash: report.manifest.source.contentHash,
    dependenciesHash: report.manifest.source.dependenciesHash,
    storyboardSourceHash: stableHash(document.source),
  });
  const backup = await (
    await exportWritingDocument(
      owner,
      id,
      new URLSearchParams({ format: "json", unitKey: "episode-5" })
    )
  ).json();
  expect(backup.production[0]).toEqual(report.manifest);
  await expect(readEpisodeProduction(other, id, request)).rejects.toMatchObject(
    { status: 404 }
  );
  await expect(
    readEpisodeProduction(owner, id, {
      ...request,
      expectedVersion: snapshot.version + 1,
    })
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    prepareScreenplayStoryboard(
      owner,
      id,
      "episode-5",
      revisionId,
      snapshot.version + 1
    )
  ).rejects.toMatchObject({ status: 409 });
  expect(document.source).toContain("周敏：我带来了。");
  expect(downloadableTimedDocument(document).screenplay).toBeUndefined();
  const { verifyDirectorSource } =
    await import("@/services/screenplay/storyboard");
  await expect(verifyDirectorSource(owner, document)).resolves.toBeUndefined();
  await expect(verifyDirectorSource(other, document)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    verifyDirectorSource(owner, { ...document, source: "其他剧本" })
  ).rejects.toMatchObject({ status: 409 });
  await prisma.writingArtifact.update({
    where: { id: artifact.id },
    data: { stale: true },
  });
  await expect(verifyDirectorSource(owner, document)).rejects.toMatchObject({
    status: 409,
  });
});

it("手写骨架、规划、大纲和节拍首稿走同一版本库，不启动创作对话和模型", async () => {
  const { saveWritingArtifactDraft } =
    await import("@/services/screenplay/store");
  let state = await workspace();
  await prisma.writingUnit.create({
    data: {
      workspaceId: state.id,
      key: "e1",
      order: 1,
      title: "出门",
      unitType: "episode",
      summary: "女儿出门",
    },
  });
  const text = "  林秀兰拿回店门钥匙。\r\n她推门走进店里。\n";
  for (const kind of ["skeleton", "plan", "outline", "beats"] as const) {
    const global = kind === "skeleton" || kind === "plan";
    const input = {
      kind,
      text,
      expectedVersion: state.version,
      unitKey: global ? "global" : "e1",
    };
    await expect(
      saveWritingArtifactDraft(other, state.id, input)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      saveWritingArtifactDraft(owner, state.id, {
        ...input,
        unitKey: global ? "e1" : "global",
      })
    ).rejects.toThrow();
    const results = await Promise.allSettled([
      saveWritingArtifactDraft(owner, state.id, input),
      saveWritingArtifactDraft(owner, state.id, input),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    state = await readWritingWorkspace(owner, state.id);
    const a = state.artifacts.find((a) => a.kind === kind)!;
    expect(a).toMatchObject({
      text,
      revisionNumber: 1,
      locked: true,
      confirmed: false,
      stale: false,
      projectionStatus: "stale",
      review: null,
      content: { manualFirstDraft: true },
    });
    expect(a.dependenciesHash).toBe(
      computeWritingDependencies(state, kind, input.unitKey)
    );
    await expect(
      saveWritingArtifactDraft(owner, state.id, {
        ...input,
        expectedVersion: state.version,
      })
    ).rejects.toThrow("已有当前");
  }
  expect(state.jobs).toHaveLength(0);
  expect(state.budgetUsed).toBe(0);
});

it("按已确认规格建立空白集，重复操作不会覆盖首稿", async () => {
  const { initializeWritingEpisodes } =
    await import("@/services/screenplay/store");
  const w = await workspace();
  const saved = await initializeWritingEpisodes(owner, w.id, w.version);
  expect(saved.units.map((unit) => unit.key)).toEqual(["e1", "e2"]);
  expect(saved.artifacts.filter((a) => a.kind !== "idea")).toHaveLength(0);
  await expect(
    initializeWritingEpisodes(owner, w.id, saved.version)
  ).rejects.toThrow("已有分集");
});
it.each([1, 2, 3])("A13 回执按实耗保留，额度 %i 不越界", async (limit) => {
  const w = await fullyReviewedUnits(true);
  const submitted = await startWritingJob(owner, w.id, {
    action: "review",
    artifactKind: "script",
    unitKey: "e2",
    expectedVersion: w.version,
    idempotencyKey: randomUUID(),
    directorContinuation: true,
    budgetLimit: limit,
  });
  vi.mocked(generateWritingArtifact).mockImplementationOnce(async (ctx) => ({
    content: ctx.target!.content,
    text: ctx.target!.text,
    review: pass(ctx.target!.contentHash, ctx.target!.dependenciesHash),
  }));
  const chat = vi.mocked(chatCompletion).mockReset();
  chat.mockImplementation(async (messages) => {
    const material = messages[1].content;
    const screen = String(material).includes("推开门");
    return JSON.stringify({
      conflict: "开门营业",
      answer: "她决定开门",
      quote: screen ? "她推开门。" : "开始。",
      fix: "",
    });
  });
  await runOneWritingJob(owner);
  const finished = await readWritingWorkspace(owner, w.id);
  const report = finished.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === "e2"
  )?.review;
  expect(finished.budgetUsed).toBe(limit);
  expect(chat).toHaveBeenCalledTimes(limit - 1);
  const receipts = await prisma.writingAttempt.findMany({
    where: { jobId: submitted.activeJob!.id },
    orderBy: { number: "asc" },
  });
  expect(receipts).toHaveLength(limit);
  expect(receipts.every((r) => r.responseSavedAt)).toBe(true);
  if (limit >= 2) {
    expect(chat.mock.calls[0][0][1].content).not.toContain("开始。");
    expect(report?.summary).toContain("只看画面");
  }
  if (limit === 3) {
    expect(chat.mock.calls[1][0][1].content).not.toContain("推开门");
    expect(report?.summary).toContain("只听声音");
    expect(report?.status).toBe("pass");
  } else {
    expect(report?.status).not.toBe("pass");
    expect(report?.summary).toContain("预算已用完");
  }
});

it.each([
  "首轮通过",
  "画面重试通过",
  "画面引文失配",
  "声音结果未知",
  // A-155、A-157 旧作品已有骨架，规划起合写合审。逐步写好的四份稿也由正文审核同时承担终审。
  "已有骨架",
  "逐步写好",
] as const)(
  "A-69 单集120秒，四份前期稿和本版独立审核只占六次调用 · %s",
  async (mode) => {
    const actual = await vi.importActual<
      typeof import("@/services/screenplay/generation")
    >("@/services/screenplay/generation");
    const { STORY_DOCTOR_DIMENSIONS } =
      await import("@/lib/screenplay/contracts");
    const charge = vi.mocked(chatCompletion).mockReset();
    const actor = {
      id: "c1",
      name: "林秀兰",
      aliases: [],
      description: "餐馆掌勺",
      goal: "守住老店",
      flaw: "退让",
      arc: "决定亲自开店",
    };
    const event = {
      id: "e1.open",
      unitKey: "e1",
      actorId: "c1",
      characterIds: ["c1"],
      action: "推开店门",
      object: "钥匙",
      props: ["钥匙"],
      outcome: "重新开张",
      evidence: "△林秀兰推开店门。",
    };
    const unit = {
      key: "e1",
      order: 1,
      title: "开门",
      unitType: "episode",
      parentKey: "p1",
      summary: "林秀兰推开店门",
      dramaticBeat,
    };
    const opening = {
      skeleton: {
        title: "老号",
        logline: "林秀兰开店",
        synopsis:
          "第1集 林秀兰收到转让书，她取回钥匙，拒绝卖店，最后推开店门重新开张。",
        ending: "林秀兰重新开店",
        characters: [actor],
        facts: [],
        arcs: [
          {
            id: "a",
            characterId: "c1",
            start: "害怕",
            turn: "拿钥匙",
            end: "开店",
          },
        ],
        promise: "重新做主",
      },
      plan: {
        title: "老号",
        parts: [{ id: "p1", title: "开门", start: 1, end: 1, goal: "开店" }],
        units: [unit],
        events: [event],
        relationships: [],
        storylines: [
          {
            id: "l",
            kind: "main",
            title: "开门",
            start: "卖店",
            turns: ["拿钥匙"],
            ending: "开门",
            unitKeys: ["e1"],
            eventIds: [event.id],
          },
        ],
        threads: [],
        continuityRecords: [],
        ending: "开门",
      },
      outline: {
        unitKey: "e1",
        title: "开门",
        cause: "店要转让",
        action: "林秀兰推开店门",
        result: "重新开张",
        opening: "拦下合同",
        hook: "",
        characterIds: ["c1"],
        props: ["钥匙"],
        eventIds: [event.id],
        events: [event],
        facts: [],
      },
      beats: {
        unitKey: "e1",
        title: "开门",
        beats: [
          {
            id: "b1",
            eventIds: [event.id],
            location: "老店",
            action: "林秀兰推开店门",
            characterIds: ["c1"],
            props: ["钥匙"],
            dialogueIntent: "拒绝转让",
            change: "重新开张",
            durationSec: 120,
          },
        ],
        estimatedSeconds: 120,
      },
    };
    const script = {
      unitKey: "e1",
      title: "开门",
      text: "1-1 内 日 老店\n人物：林秀兰\n道具：钥匙\n△林秀兰推开店门。\n林秀兰：这店我来开。",
      characterIds: ["c1"],
      props: ["钥匙"],
      events: [event],
      estimatedSeconds: 120,
    };
    const w = await createApprovedWritingWorkspace(owner, {
      title: "老号",
      settings: {
        ...settings(),
        specification: {
          medium: "short_drama",
          episodeCount: 1,
          targetEpisodeSeconds: 120,
        },
        storyBrief: {
          audience: "家庭观众",
          endingDirection: "重新开张",
          dialogueMode: "normal",
        },
      },
      operationId: randomUUID(),
    });
    await startWritingJob(owner, w.id, {
      action: "skeleton",
      artifactKind: "skeleton",
      unitKey: "global",
      auto: true,
      directorContinuation: true,
      budgetLimit: 20,
      expectedVersion: w.version,
      idempotencyKey: randomUUID(),
    });
    const steps =
      mode === "已有骨架"
        ? ["skeleton", "review", "plan", "review", "script", "review"]
        : mode === "逐步写好"
          ? ["skeleton", "plan", "outline", "beats", "script"].flatMap(
              (kind) => [kind, "review"]
            )
          : ["skeleton", "review", "script", "review"];
    const calls = steps.length + (mode === "画面重试通过" ? 3 : 2);
    const report = (a: WritingArtifactSnapshot) => {
      const quote = a.kind === "skeleton" ? "最后推开店门" : "推开店门";
      return {
        protocol: 2,
        coveredEpisodes: [1],
        summary: "开张的动作已写出",
        chains: [],
        issues: [],
        dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
          key,
          status: "PASS",
          score: 9,
          reason: "已写明",
          evidence: [{ revisionId: a.revisionId, episode: 1, quote }],
        })),
        ...(a.kind === "script"
          ? {
              beatReview: {
                eventId: event.id,
                verdict: "equivalent",
                quote,
                reason: "母亲自己动手开门。",
                repair: "",
              },
            }
          : {}),
      };
    };
    for (const step of steps) {
      const state = await readWritingWorkspace(owner, w.id);
      expect(
        state.activeJob?.action,
        JSON.stringify([state.status, state.error, state.jobs[0]?.error])
      ).toBe(step);
      const body = state.artifacts.find((a) => a.kind === "script");
      if (body) expect(body.text).toEqual(script.text);
      const target = state.artifacts.find(
        (a) => a.kind === state.activeJob!.artifactKind
      );
      // 模型只交回单独一份时按单步保存，不影响后面的合写。
      const single =
        mode === "逐步写好" ||
        (mode === "已有骨架" && state.activeJob!.artifactKind === "skeleton");
      const response =
        single && step in opening
          ? opening[step as keyof typeof opening]
          : single && step === "review" && !body
            ? report(target!)
            : step === "plan"
              ? { ...opening, skeleton: undefined }
              : step === "skeleton"
                ? opening
                : step === "script"
                  ? script
                  : body
                    ? report(body)
                    : Object.fromEntries(
                        state.artifacts
                          .filter((a) => a.kind !== "idea" && !a.review)
                          .map((a) => [a.kind, report(a)])
                      );
      charge.mockResolvedValueOnce(JSON.stringify(response));
      if (body) {
        let audioStarted = false;
        const responseFor = (quote: string) =>
          JSON.stringify({
            conflict: "谁来开店",
            answer: "林秀兰开店",
            quote,
            fix: "",
          });
        charge.mockImplementationOnce(async () => {
          await Promise.resolve();
          if (!audioStarted) throw new Error("两路审读未并行");
          return responseFor(
            mode.startsWith("画面") ? "不存在的画面" : "推开店门"
          );
        });
        charge.mockImplementationOnce(async () => {
          audioStarted = true;
          if (mode === "声音结果未知") throw new Error("上游断开");
          return responseFor("这店我来开");
        });
        // A-199 收到但不能用的检查只再做一次，结果不明的不重发。
        if (mode === "画面引文失配")
          charge.mockResolvedValueOnce(responseFor("还是不存在的画面"));
        if (mode === "画面重试通过")
          charge.mockResolvedValueOnce(responseFor("推开店门"));
      }
      vi.mocked(generateWritingArtifact).mockImplementationOnce(
        actual.generateWritingArtifact
      );
      await runOneWritingJob(owner);
    }
    const done = await readWritingWorkspace(owner, w.id);
    if (mode === "画面引文失配" || mode === "声音结果未知") {
      expect(done.artifacts.find((a) => a.kind === "script")?.text).toBe(
        script.text
      );
      const used = calls + (mode === "画面引文失配" ? 1 : 0);
      expect(done.finalReview?.status).not.toBe("pass");
      expect(done.budgetUsed).toBe(used);
      expect(charge).toHaveBeenCalledTimes(used);
      const attempts = await prisma.writingAttempt.findMany({
        where: { job: { workspaceId: w.id } },
      });
      expect(attempts).toHaveLength(used);
      expect(attempts.some((a) => a.status === "SUBMITTING")).toBe(false);
      expect(attempts.some((a) => a.status === "UNKNOWN")).toBe(
        mode === "声音结果未知"
      );
      // A-200 没做成的检查留作提醒，不停下，接着做终审直到写完。
      const kept = done.artifacts.find((a) => a.kind === "script")!.review!;
      expect(kept.status).toBe("pass");
      expect(kept.issues).toContainEqual(
        expect.objectContaining({
          severity: "suggestion",
          message: expect.stringContaining(
            mode === "声音结果未知" ? "只听台词" : "只看画面"
          ),
        })
      );
      expect(done.activeJob).toMatchObject({ action: "final_review" });
      vi.mocked(generateWritingArtifact).mockImplementationOnce(
        async (ctx) => ({
          content: ctx.target!.content,
          text: ctx.target!.text,
          review: {
            ...pass(ctx.target!.contentHash, ctx.target!.dependenciesHash),
            readManifest: ctx.artifacts
              .filter((a) => a.kind !== "idea")
              .map((a) => ({
                id: a.revisionId,
                hash: a.contentHash,
                scope: "full" as const,
              })),
          },
        })
      );
      await runOneWritingJob(owner);
      const ended = await readWritingWorkspace(owner, w.id);
      expect(ended.status, ended.error ?? "").toBe("completed");
      expect(ended.artifacts.find((a) => a.kind === "script")?.text).toBe(
        script.text
      );
      return;
    }
    expect(
      done.artifacts
        .filter((a) => a.kind !== "idea")
        .map((a) => [a.kind, a.review?.status])
        .sort()
    ).toEqual(
      ["beats", "outline", "plan", "script", "skeleton"].map((k) => [k, "pass"])
    );
    expect(
      done.finalReview?.status,
      JSON.stringify([done.status, done.error, done.jobs[0]?.error])
    ).toBe("pass");
    expect(done.status).toBe("completed");
    expect(done.budgetUsed).toBe(calls);
    expect(charge).toHaveBeenCalledTimes(calls);
    expect(done.jobs.some((j) => j.action === "final_review")).toBe(false);
    expect(done.jobs[0].stop?.code).toBe("completed");
    if (mode === "已有骨架") {
      expect(charge.mock.calls[2][0][0].content).toContain(
        "骨架已通过审核，不得改动"
      );
      expect(
        done.artifacts.find((a) => a.kind === "skeleton")?.revisionNumber
      ).toBe(1);
    }
    expect(charge.mock.calls[steps.length][0][1].content).not.toContain(
      "这店我来开"
    );
    expect(charge.mock.calls[steps.length + 1][0][1].content).not.toContain(
      "推开店门"
    );
  }
);
