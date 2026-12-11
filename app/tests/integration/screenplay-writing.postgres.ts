import { TimeoutAbortError } from "@/services/ai/abort";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import {
  deletePersonalWritingSkill,
  listPersonalWritingSkills,
  savePersonalWritingSkill,
} from "@/services/screenplay/personal-skills";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  listBuiltinWritingSkills,
  mutateBuiltinWritingSkill,
  resolveBuiltinWritingSkills,
} from "@/services/screenplay/builtin-skills";
import {
  createWritingWorkspace,
  readWritingWorkspace,
  startWritingJob,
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
import { stableHash } from "@/lib/short-video/hash";
import {
  generateWritingArtifact,
  preflightWritingGeneration,
} from "@/services/screenplay/generation";
import type {
  WritingArtifactSnapshot,
  WritingEngineResult,
  WritingReview,
} from "@/lib/screenplay/types";
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({
    model: "local-test",
    apiKey: "never-sent",
  })),
}));
vi.mock("@/services/screenplay/generation", () => ({
  generateWritingArtifact: vi.fn(),
  preflightWritingGeneration: vi.fn(),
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
  return createWritingWorkspace(owner, {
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
  const original = state.artifacts[0];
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
    baseReviewId: state.artifacts[0].review!.id,
    revisionIssueNumbers: [1],
  });
  expect(queued.artifacts[0].text).toBe(draft.text);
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
  expect(completed.artifacts[0].text).toContain(issue.comparison.after);
  expect(completed.artifacts[0].review).toBeNull();
  expect(completed.artifacts[0].candidate).toBeUndefined();
  await pauseWritingWorkspace(owner, state.id);
});

it("真实DB：续写预留来源末块，引用可按原文坐标回看", async () => {
  const w = await createWritingWorkspace(owner, {
    title: "继续老店",
    settings: { ...settings(), referenceIntent: "continue" },
    operationId: randomUUID(),
  });
  await expect(queue(w.id, w.version)).rejects.toMatchObject({ status: 400 });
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
  await updateWritingWorkspace(owner, w.id, {
    expectedVersion: current.version,
    settings: { ...current.settings, referencePrimaryId: source.id },
  });
  const context = await buildWritingGenerationContext(
    prisma,
    owner,
    w.id,
    "skeleton",
    "skeleton",
    "global"
  );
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
  expect(now.artifacts[0].text).toBe(draft.text);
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
  expect(result?.artifacts[0].text).toBe("");
  expect(result?.artifacts[0].candidate?.text).toBe(draft.text);
  const row = await prisma.writingRevision.findFirst({
    where: { jobId: job!.id },
  });
  expect(row?.candidate).toBe(true);
  expect(
    (await prisma.writingJob.findUnique({ where: { id: job!.id } }))?.status
  ).toBe("CONFLICT");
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
  expect(current.budgetUsed).toBe(1);
  await expect(
    resumeWritingWorkspace(owner, w.id, { expectedVersion: current.version })
  ).rejects.toThrow("未知");
  expect(await claimWritingJob(owner)).toBeNull();
});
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
  expect((await readWritingWorkspace(owner, w.id)).artifacts[0].text).toBe(
    draft.text
  );
});
it("真实DB：人工原文保存并锁定，旧版本CAS失败不丢正文", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  const job = await claimWritingJob(owner);
  await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, draft);
  const current = await readWritingWorkspace(owner, w.id);
  const edited = await editWritingArtifact(owner, w.id, {
    artifactId: current.artifacts[0].id,
    expectedVersion: current.version,
    text: "我手写的完整原文",
  });
  expect(edited.artifacts[0]).toMatchObject({
    locked: true,
    projectionStatus: "stale",
    text: "我手写的完整原文",
  });
  await expect(
    editWritingArtifact(owner, w.id, {
      artifactId: current.artifacts[0].id,
      expectedVersion: current.version,
      text: "陈旧标签页",
    })
  ).rejects.toThrow("较新版本");
});
it("真实DB：每次调用先持久attempt与预算，响应/正文回执落盘", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  vi.mocked(generateWritingArtifact).mockImplementation(async () => {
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
  expect(current.artifacts[0].text).toBe(draft.text);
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
  expect(current.artifacts).toHaveLength(1);
  expect(current.activeJob).toBeNull();
  expect(current.status).toBe("needs_review");
  expect(current.error).toContain("预算");
});
it("真实DB：修改故事需求保留原稿，重审使用新依赖版本", async () => {
  const w = await workspace();
  await queue(w.id, w.version);
  let job = await claimWritingJob(owner);
  await commitWritingResult(job!.id, job!.leaseToken!, job!.fence, draft);
  let current = await readWritingWorkspace(owner, w.id);
  const a = current.artifacts[0];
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
  const changed = await updateWritingWorkspace(owner, w.id, {
    expectedVersion: current.version,
    settings: {
      ...current.settings,
      requirements:
        current.settings.requirements + "。高潮让主角当面完成交接。",
    },
  });
  expect(changed.artifacts[0].stale).toBe(true);
  expect(changed.artifacts[0].text).toBe(draft.text);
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
  expect(reviewed.artifacts[0].revisionId).not.toBe(a.revisionId);
  expect(reviewed.artifacts[0].stale).toBe(false);
  expect(reviewed.artifacts[0].review?.status).toBe("pass");
  expect(reviewed.artifacts[0].text).toBe(draft.text);
});

it("真实DB：骨架生成、骨架审核修订与全局规划使用各自配置", async () => {
  const w = await createWritingWorkspace(owner, {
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
    expect.objectContaining({ settings: w.settings }),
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
    moduleSkills: { story: { builtinIds: [created.id] } },
  };
  const w = await createWritingWorkspace(owner, {
    title: "经营动作",
    settings: selected,
    operationId: randomUUID(),
  });
  await queue(w.id, w.version);
  const update = {
    action: "update" as const,
    input: {
      ...input,
      id: created.id,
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
  expect(current.artifacts[0].text).toBe("");
  expect(current.artifacts[0].candidate?.text).toContain("候选");
  expect(current.artifacts[0].projectionStatus).toBe("stale");
  await expect(
    editWritingArtifact(owner, w.id, {
      artifactId: current.artifacts[0].id,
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
  expect(current.artifacts[0].text).toBe(draft.text);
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
  const skeleton = current.artifacts[0];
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
    artifactId: now.artifacts[0].id,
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
  expect((await readWritingWorkspace(owner, w.id)).artifacts[0].text).toBe(
    draft.text
  );
  expect(
    (await prisma.writingJob.findUnique({ where: { id: job!.id } }))?.status
  ).toBe("SUCCEEDED");
});

async function fullyReviewedUnits() {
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
    const content = kind === "plan" ? { units } : { title: "开门" };
    const text =
      key === "global"
        ? "全剧开门计划"
        : `${key.slice(1)}-1 内 日 店\n△她推开门。\n林秀兰：开始。`;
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
  const initial = await createWritingWorkspace(owner, {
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
  expect(
    await prisma.writingAttempt.count({ where: { job: { workspaceId: w.id } } })
  ).toBe(0);
  expect(vi.mocked(generateWritingArtifact).mock.calls.length).toBe(
    callsBefore
  );
});

it("真实DB：保存12集后旧模型失效保留旧稿，换模型重试使用新规格", async () => {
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
  const edited = await updateWritingWorkspace(owner, initial.id, {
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
  await queue(initial.id, edited.version);
  vi.mocked(getUserLLMConfig).mockRejectedValueOnce(
    new Error("所选模型不在当前配置的可用模型列表中")
  );
  await runOneWritingJob(owner);
  const failed = await readWritingWorkspace(owner, initial.id);
  expect(failed.error).toContain("重新选择可用模型并保存");
  expect(failed.budgetUsed).toBe(edited.budgetUsed);
  expect(failed.artifacts[0]).toMatchObject({
    revisionId: old.artifacts[0].revisionId,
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
    expect.objectContaining({ settings: reconfigured.settings }),
    expect.anything()
  );
  const updated = await readWritingWorkspace(owner, initial.id);
  expect(updated.artifacts[0]).toMatchObject({
    text: "重新生成的12集骨架",
    stale: false,
  });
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
  const artifact = generated.artifacts[0];
  expect(generated.budgetUsed).toBe(1);
  expect(generated.jobs[0].status).toBe("SUCCEEDED");
  expect(artifact.revisionId).toBe(current.artifacts[0].revisionId);
  expect(artifact.skeletonCandidates?.map((option) => option.text)).toEqual([
    "第一套独立骨架",
    "第二套独立骨架",
  ]);
  const adopted = await editWritingArtifact(owner, workspaceSnapshot.id, {
    artifactId: artifact.id,
    expectedVersion: generated.version,
    applyCandidateRevisionId: artifact.skeletonCandidates![1].revisionId,
  });
  expect(adopted.artifacts[0].content.ending).toBe("结局二");
  expect(adopted.artifacts[0].skeletonCandidates?.[0].content.ending).toBe(
    "结局一"
  );
  expect(adopted.artifacts[0].review).toBeNull();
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
  expect(current.artifacts[0].revisionId).toBe("");
  const revised = await updateWritingWorkspace(owner, initial.id, {
    title: current.title,
    expectedVersion: current.version,
    settings: { ...current.settings, requirements: "调整后的故事需求" },
  });
  expect(
    revised.artifacts[0].skeletonCandidates?.every((option) => option.stale)
  ).toBe(true);
  await expect(
    editWritingArtifact(owner, initial.id, {
      artifactId: revised.artifacts[0].id,
      expectedVersion: revised.version,
      applyCandidateRevisionId:
        current.artifacts[0].skeletonCandidates![0].revisionId,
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
      : await createWritingWorkspace(owner, {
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
    const base = original!.artifacts[0];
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
    const saved = pending!.artifacts[0];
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
    expect(checked!.artifacts[0]).toMatchObject({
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
  const base = origin.artifacts[0];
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
  const repaired = saved.artifacts[0];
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
  expect(failed.artifacts[0]).toMatchObject({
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
  expect(next.artifacts[0].text).toContain(
    "典当首饰重新开门，三个年轻人在店里完成交接"
  );
  expect(next.activeJob).toMatchObject({
    action: "review",
    directRepair: true,
  });
  await pauseWritingWorkspace(owner, ws.id);
});

it("画布仅保存所选事件，新规划自动审核关联且保留相邻集", async () => {
  const w = await workspace();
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
  const base = seeded.artifacts[0];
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
  const units = [1, 2].map((order) => ({
    key: `e${order}`,
    order,
    title: `第${order}集`,
    unitType: "episode" as const,
    parentKey: "part",
    summary: "她开门迎客。",
  }));
  const content = {
    title: "老号",
    ending: "重建家业",
    parts: [{ id: "part", title: "重建", start: 1, end: 2, goal: "开门营业" }],
    units,
    events: units.map(({ key }) => ({
      id: `${key}.event`,
      unitKey: key,
      actorId: "c1",
      action: "开门迎客",
      object: "店铺",
      outcome: "恢复营业",
      characterIds: ["c1"],
      props: [],
      evidence: "",
    })),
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
  const planned = await execute({ content, text: "全剧规划", units });
  const plan = planned.artifacts.find((artifact) => artifact.kind === "plan")!;
  const ready = await execute({
    content,
    text: plan.text,
    review: pass(plan.contentHash, plan.dependenciesHash),
  });
  const nextContent = structuredClone(content);
  nextContent.events[0].actorId = "c2";
  nextContent.events[0].action = "带来收购合同";
  const save = (next: typeof content) =>
    editWritingArtifact(owner, w.id, {
      artifactId: plan.id,
      expectedVersion: ready.version,
      planningEventId: "e1.event",
      content: next,
      text: JSON.stringify(next, null, 2),
    });
  const invalid = structuredClone(nextContent);
  invalid.events[1].action = "夹带改动下一集";
  await expect(save(invalid)).rejects.toThrow("仅允许更新当前集所选事件");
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
  expect(current.content.events).toEqual([
    nextContent.events[0],
    content.events[1],
  ]);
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
});
