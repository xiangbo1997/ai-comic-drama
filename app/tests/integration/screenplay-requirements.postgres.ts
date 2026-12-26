import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { upgradeWritingRequirements } from "@/lib/screenplay/story-requirements";
import {
  claimWritingJob,
  commitWritingResult,
} from "@/services/screenplay/worker";
import { restoreWritingRevision } from "@/services/screenplay/history";
import {
  addWritingReference,
  buildWritingGenerationContext,
  computeWritingDependencies,
  confirmWritingRequirements,
  createWritingWorkspace,
  readWritingWorkspace,
  startWritingJob,
  updateWritingWorkspace,
} from "@/services/screenplay/store";
import { approveWritingDraft } from "../fixtures/screenplay-requirements";

afterAll(() => prisma.$disconnect());

it("需求草稿、确认基准、恢复及骨架输入各自绑定版本", async () => {
  const userId = "requirements-" + randomUUID();
  await prisma.user.create({
    data: { id: userId, email: userId + "@example.test" },
  });
  const created = await createWritingWorkspace(userId, {
    operationId: randomUUID(),
    title: "旧店重开",
    settings: {
      ...defaultWritingSettings(),
      requirements: "母亲付了租金，决定重开祖传餐馆。",
      storyBrief: { audience: "家庭剧观众" },
      configId: "local-test",
      modelId: "fixture",
    },
  });
  const original = created.artifacts.find(
    (artifact) => artifact.kind === "idea"
  );
  expect(original).toBeTruthy();
  const request = {
    action: "skeleton" as const,
    artifactKind: "skeleton" as const,
    unitKey: "global",
  };
  await expect(
    startWritingJob(userId, created.id, {
      ...request,
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
    })
  ).rejects.toThrow("请先确认故事需求基准");
  await expect(
    confirmWritingRequirements(userId, created.id, {
      expectedVersion: created.version,
      revisionId: original!.revisionId,
    })
  ).rejects.toThrow("请先完成当前故事需求的审核");
  const confirmed = await approveWritingDraft(userId, created);
  const baseline = confirmed.requirementsBaseline!;
  expect(baseline.revisionId).toBe(original!.revisionId);
  expect(baseline.storyRequirements.ending.status).toBe("undecided");
  const drafted = await updateWritingWorkspace(userId, created.id, {
    expectedVersion: confirmed.version,
    title: "新草稿",
    settings: {
      ...confirmed.settings,
      requirements: "改写成姐妹共同经营。",
      storyBrief: { endingDirection: "姐妹关店另谋生路" },
    },
  });
  expect(drafted.requirementsBaseline?.revisionId).toBe(original!.revisionId);
  expect(
    drafted.artifacts.find(({ kind }) => kind === "idea")?.revisionId
  ).not.toBe(original!.revisionId);
  expect(computeWritingDependencies(drafted, "skeleton", "global")).toBe(
    computeWritingDependencies(confirmed, "skeleton", "global")
  );
  const ctx = await buildWritingGenerationContext(
    prisma,
    userId,
    created.id,
    "skeleton",
    "skeleton",
    "global"
  );
  expect(ctx.settings.requirements).toBe(created.settings.requirements);
  expect(ctx.settings.storyBrief).toEqual(created.settings.storyBrief);
  expect(ctx.workspaceTitle).toBe(created.title);
  expect(ctx.requirementsBaseline).toEqual({
    revisionId: original!.revisionId,
    contentHash: original!.contentHash,
  });
  const restored = await restoreWritingRevision(userId, created.id, {
    expectedVersion: drafted.version,
    artifactId: original!.id,
    revisionId: original!.revisionId,
  });
  const restoredDraft = restored.artifacts.find(({ kind }) => kind === "idea");
  expect(restored.settings.requirements).toBe(created.settings.requirements);
  expect(restoredDraft?.revisionId).not.toBe(original!.revisionId);
  expect(restored.requirementsBaseline?.revisionId).toBe(original!.revisionId);
  const queued = await startWritingJob(userId, created.id, {
    ...request,
    expectedVersion: restored.version,
    idempotencyKey: randomUUID(),
  });
  const job = await prisma.writingJob.findUniqueOrThrow({
    where: { id: queued.activeJob!.id },
  });
  expect(job.snapshot).toHaveProperty(
    "requirementsBaseline",
    ctx.requirementsBaseline
  );
});

it("20 集家庭伦理项目固定参考资料版本，发布新基准后才标记骨架待复核", async () => {
  const userId = "requirements-reference-" + randomUUID();
  await prisma.user.create({
    data: { id: userId, email: userId + "@example.test" },
  });
  const initial = await createWritingWorkspace(userId, {
    operationId: randomUUID(),
    title: "老店的新账本",
    settings: {
      ...defaultWritingSettings(),
      requirements:
        "被儿子赶出家门的母亲带着一本老账本，回到祖传餐馆重新开门。",
      specification: {
        medium: "short_drama",
        episodeCount: 20,
        targetEpisodeSeconds: 90,
      },
      configId: "local-test",
      modelId: "fixture",
    },
  });
  const source = await addWritingReference(userId, initial.id, {
    title: "参考剧本",
    text: "灯火透过老街的木窗。",
    purpose: "style",
    notes: "只参考语言节奏",
    expectedVersion: initial.version,
  });
  const draft = await readWritingWorkspace(userId, initial.id);
  const confirmed = await approveWritingDraft(userId, draft);
  expect(confirmed.requirementsBaseline?.references).toMatchObject([
    { id: source.id, purpose: "style", notes: "只参考语言节奏" },
  ]);
  const skeleton = await prisma.writingArtifact.create({
    data: { workspaceId: initial.id, kind: "skeleton", unitKey: "global" },
  });
  const skeletonRevision = await prisma.writingRevision.create({
    data: {
      artifactId: skeleton.id,
      number: 1,
      content: {},
      text: "母亲把旧账本交回柜台。",
      contentHash: "fixture",
      dependenciesHash: computeWritingDependencies(
        confirmed,
        "skeleton",
        "global"
      ),
      inputManifest: {},
      source: "human",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: skeleton.id },
    data: { currentRevisionId: skeletonRevision.id, confirmed: true },
  });
  const replacement = await addWritingReference(userId, initial.id, {
    title: "餐馆账簿",
    text: "账簿逐日记录供货与收款。",
    purpose: "background",
    replaceId: source.id,
    expectedVersion: confirmed.version,
  });
  const edited = await readWritingWorkspace(userId, initial.id);
  expect(edited.references.map(({ id }) => id)).toEqual([replacement.id]);
  expect(edited.artifacts.find(({ kind }) => kind === "skeleton")?.stale).toBe(
    false
  );
  const context = await buildWritingGenerationContext(
    prisma,
    userId,
    initial.id,
    "skeleton",
    "skeleton",
    "global"
  );
  expect(context.settings.specification).toMatchObject({ episodeCount: 20 });
  expect(context.referenceExcerpts).toMatchObject([
    { id: source.id, purpose: "style" },
  ]);
  const updated = await approveWritingDraft(userId, edited);
  expect(updated.requirementsBaseline?.references.map(({ id }) => id)).toEqual([
    replacement.id,
  ]);
  expect(
    updated.artifacts.find(({ kind }) => kind === "skeleton")
  ).toMatchObject({
    revisionId: skeletonRevision.id,
    stale: true,
  });
});

it("旧限制迁移、生产配置、创意分析和确认后的角色材料各自持久化", async () => {
  const userId = "requirements-r2-" + randomUUID();
  const previousFlag = process.env.SCREENPLAY_WRITING_ENABLED;
  process.env.SCREENPLAY_WRITING_ENABLED = "true";
  try {
    await prisma.user.create({
      data: { id: userId, email: userId + "@example.test" },
    });
    const legacy = await createWritingWorkspace(userId, {
      operationId: randomUUID(),
      title: "餐馆",
      settings: {
        ...defaultWritingSettings(),
        requirements: "母亲和儿子争夺餐馆的经营权。",
        storyBrief: {
          creativeConstraints: "使用日常对白。",
          mainCharacters: "母亲曾在镇上独自经营早餐店十年。",
        },
        avoid: "禁止安排赌博情节。",
        expression: "用动作表现争执。",
        configId: "local-test",
        modelId: "fixture",
      },
    });
    const original = legacy.artifacts.find(({ kind }) => kind === "idea")!;
    const edited = await updateWritingWorkspace(userId, legacy.id, {
      expectedVersion: legacy.version,
      settings: {
        ...upgradeWritingRequirements(legacy.settings),
        minimize: "尽量少用旁白。",
        tags: ["story-tag:genre:家庭伦理"],
      },
    });
    const idea = edited.artifacts.find(({ kind }) => kind === "idea")!;
    const analysis = await startWritingJob(userId, legacy.id, {
      expectedVersion: edited.version,
      idempotencyKey: randomUUID(),
      action: "inspect_requirements",
      artifactKind: "idea",
      unitKey: "global",
    });
    expect(analysis.activeJob?.skills?.map(({ id }) => id)).toEqual([
      "story-causality",
      "skeleton-evidence-review",
    ]);
    const job = (await claimWritingJob(userId))!;
    await commitWritingResult(job.id, job.leaseToken!, job.fence, {
      content: {
        requirementsAnalysis: {
          analysis: "需要明确母亲想争取的经营权。",
          tags: [{ category: "style", label: "现实主义" }],
        },
      },
      text: idea.text,
      projectionStatus: "current",
    });
    const analyzed = await readWritingWorkspace(userId, legacy.id);
    expect(analyzed.requirementsAnalysis?.tags).toEqual([
      { category: "style", label: "现实主义" },
    ]);
    expect(
      analyzed.artifacts.find(({ kind }) => kind === "idea")
    ).toMatchObject({
      revisionId: idea.revisionId,
      text: original.text,
    });
    expect(
      await prisma.writingRevision.count({ where: { artifactId: idea.id } })
    ).toBe(2);
    const production = await updateWritingWorkspace(userId, legacy.id, {
      expectedVersion: analyzed.version,
      settings: {
        ...analyzed.settings,
        creationMode: "faithful_adaptation",
        aspectRatio: "1:1",
      },
    });
    expect(
      production.artifacts.find(({ kind }) => kind === "idea")?.revisionId
    ).toBe(idea.revisionId);
    const confirmed = await approveWritingDraft(userId, production);
    const baseline = confirmed.requirementsBaseline!;
    expect(baseline.storyRequirements).toMatchObject({
      avoid: "禁止安排赌博情节。",
      minimize: "尽量少用旁白。",
      expression: "用动作表现争执。\n\n使用日常对白。",
    });
    expect(baseline.creativeSettings).not.toHaveProperty("creationMode");
    expect(baseline.storyRequirements.brief).not.toHaveProperty(
      "mainCharacters"
    );
    expect(
      (
        await prisma.writingRevision.findUniqueOrThrow({
          where: { id: original.revisionId },
        })
      ).content
    ).toEqual(original.content);
    const context = await buildWritingGenerationContext(
      prisma,
      userId,
      legacy.id,
      "skeleton",
      "skeleton",
      "global"
    );
    expect(context.legacyCharacterNotes).toBe(
      "母亲曾在镇上独自经营早餐店十年。"
    );
    expect(context.settings.creationMode).toBe("faithful_adaptation");
  } finally {
    if (previousFlag === undefined)
      delete process.env.SCREENPLAY_WRITING_ENABLED;
    else process.env.SCREENPLAY_WRITING_ENABLED = previousFlag;
  }
});

it.each([
  ["needs_review", true, false],
  ["unknown", true, false],
  ["pass", false, false],
  ["pass", true, true],
] as const)(
  "需求审核 %s，授权 %s，换稿 %s 时不应确认基准",
  async (status, authorized, edit) => {
    const userId = randomUUID();
    const previousFlag = process.env.SCREENPLAY_WRITING_ENABLED;
    process.env.SCREENPLAY_WRITING_ENABLED = "true";
    try {
      await prisma.user.create({
        data: { id: userId, email: userId + "@example.test" },
      });
      const created = await createWritingWorkspace(userId, {
        operationId: randomUUID(),
        title: "钥匙",
        settings: {
          ...defaultWritingSettings(),
          requirements: "母亲取回自家钥匙。",
          configId: "local-test",
          modelId: "fixture",
        },
      });
      const idea = created.artifacts.find((a) => a.kind === "idea")!;
      const queued = await startWritingJob(userId, created.id, {
        expectedVersion: created.version,
        idempotencyKey: randomUUID(),
        action: "review",
        artifactKind: "idea",
        unitKey: "global",
        confirmRequirements: authorized,
      });
      const job = (await claimWritingJob(userId))!;
      if (edit)
        await updateWritingWorkspace(userId, created.id, {
          expectedVersion: queued.version,
          settings: {
            ...queued.settings,
            requirements: "女儿把钥匙还给母亲。",
          },
        });
      const after = await commitWritingResult(
        job.id,
        job.leaseToken!,
        job.fence,
        {
          text: idea.text,
          content: idea.content,
          review: {
            status,
            createdAt: new Date().toISOString(),
            summary: "核对归属",
            dimensions: [],
            issues: [],
            model: "fixture",
            contentHash: idea.contentHash,
            dependenciesHash: idea.dependenciesHash,
            readManifest: [
              { id: idea.revisionId, hash: idea.contentHash, scope: "full" },
            ],
          },
        }
      );
      expect(after?.requirementsBaseline).toBeNull();
      expect(after?.artifacts.find((a) => a.kind === "idea")?.confirmed).toBe(
        false
      );
      expect(after?.activeJob).toBeNull();
      if (edit) {
        expect(after?.jobs[0].status).toBe("CONFLICT");
        expect(
          after?.artifacts.find((a) => a.kind === "idea")?.revisionId
        ).not.toBe(idea.revisionId);
      } else {
        expect(
          after?.artifacts.find((a) => a.kind === "idea")?.review?.status
        ).toBe(status);
        if (authorized) expect(after?.status).toBe("needs_review");
      }
    } finally {
      if (previousFlag === undefined)
        delete process.env.SCREENPLAY_WRITING_ENABLED;
      else process.env.SCREENPLAY_WRITING_ENABLED = previousFlag;
    }
  }
);
