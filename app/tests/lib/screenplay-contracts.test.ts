import {
  writingStopCode,
  type WritingStopCode,
} from "@/lib/screenplay/stop-reason";
import { describe, expect, it } from "vitest";
import {
  WritingSettingsZ,
  defaultWritingSettings,
  writingUnitCount,
  nextWritingStep,
  writingProgress,
  scriptStatus,
  validatePlanCoverage,
  validateEpisodeText,
  readWritingReferenceFile,
  splitWritingReference,
  selectWritingReferenceExcerpts,
  formatWritingText,
  reviewScoreSummary,
  skeletonRevisionIssues,
  guidedSkeletonIssues,
  writingRevisionIssues,
  directorDraftIssues,
  directorFinalReviewIssues,
  writingReviewCanContinue,
  writingUpstreamReady,
} from "@/lib/screenplay/contracts";
import type {
  WritingSnapshot,
  WritingArtifactSnapshot,
} from "@/lib/screenplay/types";
import { writingJobContinuationMarkers } from "@/services/screenplay/store";

it("作品 Skill 可保存和取消，只接受短剧支持的内置 ID", () => {
  const settings = { ...defaultWritingSettings(), requirements: "重开老店" };
  const skillIds = ["short-drama-story-architect"];
  expect(WritingSettingsZ.parse({ ...settings, skillIds }).skillIds).toEqual(
    skillIds
  );
  expect(
    WritingSettingsZ.parse({
      ...settings,
      skillIds: [...skillIds, "short-drama-story-craft"],
    }).skillIds
  ).toEqual(["short-drama-story-architect"]);
  expect(
    WritingSettingsZ.parse({ ...settings, skillIds: [] }).skillIds
  ).toBeUndefined();
  expect(
    WritingSettingsZ.safeParse({ ...settings, skillIds: ["../local"] }).success
  ).toBe(false);
  expect(
    WritingSettingsZ.safeParse({
      ...settings,
      specification: defaultWritingSettings("film").specification,
      skillIds,
    }).success
  ).toBe(false);
});
const state = (): WritingSnapshot => ({
  id: "w",
  title: "故事",
  version: 1,
  settings: defaultWritingSettings(),
  status: "idle",
  runMode: "auto",
  budgetLimit: 100,
  budgetUsed: 0,
  activeJob: null,
  error: null,
  units: [],
  artifacts: [],
  references: [],
  jobs: [],
  updatedAt: "2026-12-04",
});
it("旧需求保留原形，新增特别要求和资料用途通过保存契约", () => {
  const settings = {
    ...defaultWritingSettings(),
    requirements: "整理旧店的账",
  };
  expect(WritingSettingsZ.parse(settings)).toEqual(settings);
  const updated = {
    ...settings,
    specialRequirements: ["fictional_places", "industry_knowledge"],
    referenceIntent: "continue",
  };
  expect(WritingSettingsZ.parse(updated)).toEqual(updated);
  for (const options of [
    ["fictional_places", "real_places"],
    ["industry_knowledge", "industry_knowledge"],
    ["unknown_requirement"],
  ]) {
    expect(
      WritingSettingsZ.safeParse({ ...updated, specialRequirements: options })
        .success
    ).toBe(false);
  }
});
it("剧本状态只按已保存正文和当前任务计算", () => {
  const s = state();
  expect(scriptStatus(s)).toMatchObject({ state: "not_started", saved: 0 });
  s.units = [
    {
      id: "u1",
      key: "e1",
      order: 1,
      title: "第一集",
      unitType: "episode",
      parentKey: null,
      summary: "",
    },
  ];
  s.settings = {
    ...s.settings,
    specification: {
      medium: "short_drama",
      episodeCount: 1,
      targetEpisodeSeconds: 120,
    },
  };
  s.activeJob = { id: "job" } as WritingSnapshot["activeJob"];
  expect(scriptStatus(s)).toMatchObject({
    state: "writing",
    saved: 0,
    total: 1,
  });
  s.activeJob = null;
  s.artifacts = [
    {
      ...artifact("script", "e1"),
      text: "第一集\n1-1 内 日 客厅\n△她开门。\n她：进来。",
    },
  ];
  expect(scriptStatus(s)).toMatchObject({ state: "ready", saved: 1, total: 1 });
});
const artifact = (
  kind: WritingArtifactSnapshot["kind"],
  unitKey = "global"
): WritingArtifactSnapshot => ({
  id: kind + unitKey,
  kind,
  unitKey,
  revisionId: kind + unitKey + "r1",
  version: 1,
  content: { text: "稿件" },
  text: "稿件",
  contentHash: "h",
  dependenciesHash: "d",
  locked: false,
  stale: false,
  confirmed: false,
  projectionStatus: "current",
  review: null,
});
it("三形态的单位与规格不同", () => {
  expect(writingUnitCount(defaultWritingSettings())).toBe(40);
  expect(writingUnitCount(defaultWritingSettings("film"))).toBe(30);
  expect(writingUnitCount(defaultWritingSettings("spoken_ad"))).toBe(3);
  expect(
    WritingSettingsZ.safeParse({
      ...defaultWritingSettings(),
      specification: { medium: "film", episodeCount: 40 },
    }).success
  ).toBe(false);
});
it("自动流程从真实产物推进，未知审核/人工锁不会变成完成", () => {
  const s = state();
  expect(nextWritingStep(s)).toEqual({
    action: "skeleton",
    artifactKind: "skeleton",
    unitKey: "global",
  });
  s.artifacts = [artifact("skeleton")];
  expect(nextWritingStep(s)?.action).toBe("review");
  s.artifacts[0].locked = true;
  s.artifacts[0].review = {
    status: "needs_review",
    summary: "待确认",
    dimensions: [],
    issues: [],
    contentHash: "h",
    dependenciesHash: "d",
    readManifest: [],
    model: "m",
    createdAt: "now",
  };
  expect(nextWritingStep(s)).toBeNull();
  expect(writingProgress(s).percent).toBeLessThan(100);
});
it("全剧段落覆盖连续到末尾", () => {
  expect(
    validatePlanCoverage(
      [
        { start: 1, end: 10 },
        { start: 11, end: 40 },
      ],
      40
    )
  ).toEqual([]);
  expect(
    validatePlanCoverage(
      [
        { start: 1, end: 10 },
        { start: 12, end: 39 },
      ],
      40
    ).length
  ).toBeGreaterThan(0);
  expect(
    validatePlanCoverage(
      [
        { start: 1, end: 10 },
        { start: 10, end: 40 },
      ],
      40
    ).length
  ).toBeGreaterThan(0);
});
it("传统脚本需要场次、动作和台词，梗概不能算写完", () => {
  expect(validateEpisodeText("起因：赶出门。结果：继承公司。", 1)).not.toEqual(
    []
  );
  expect(
    validateEpisodeText(
      "第一集\n1-1 内 日 客厅\n人物：林秀兰\n道具：钥匙\n△她把钥匙放下。\n林秀兰：钥匙我拿回来了。",
      1
    )
  ).toEqual([]);
});
it.each([
  "场1-1　日内·客厅",
  "场1-2　次日早晨·卧室",
  "场1-3　次月十五日（还款日）清晨内·厨房",
  "场1-4　下午外·店门口",
])("识别创作 Agent 的传统场号和时间顺序 %s", (heading) => {
  const text = heading + "\n△她拿出钥匙。\n林秀兰：回家了。";
  expect(validateEpisodeText(text, 1)).toEqual([]);
  expect(validateEpisodeText(text, 2)).not.toEqual([]);
  expect(
    validateEpisodeText(text.replace(heading, "场1-1 讨论方案"), 1)
  ).not.toEqual([]);
});
it("参考书严格UTF8解码和控制字符校验", async () => {
  await expect(
    readWritingReferenceFile({
      name: "a.txt",
      size: 4,
      arrayBuffer: async () => new Uint8Array([255, 254, 0, 0]).buffer,
    } as File)
  ).rejects.toThrow("UTF-8");
  await expect(
    readWritingReferenceFile({
      name: "a.pdf",
      size: 2,
      arrayBuffer: async () => new ArrayBuffer(2),
    } as File)
  ).rejects.toThrow("TXT");
});
it("参考分块完整保留原文offset，检索显示实际读取片段", () => {
  const text = "序言\n" + "厨房的钥匙。".repeat(600) + "\n结尾在餐厅。";
  const blocks = splitWritingReference(text);
  expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
  const excerpts = selectWritingReferenceExcerpts(
    { id: "r", hash: "h", text },
    "餐厅",
    80
  );
  expect(excerpts.length).toBeGreaterThan(0);
  for (const b of excerpts) expect(text.slice(b.start, b.end)).toBe(b.text);
  expect(excerpts.reduce((n, b) => n + b.text.length, 0)).toBeLessThanOrEqual(
    80
  );
});
it("已评/未知分开，不把七维分数归一成100", () => {
  const result = reviewScoreSummary([
    {
      key: "a",
      label: "故事",
      status: "assessed",
      score: 8,
      reason: "有依据",
      evidence: ["原句"],
    },
    {
      key: "b",
      label: "对白",
      status: "unknown",
      score: null,
      reason: "无对白",
      evidence: [],
    },
  ]);
  expect(result).toMatchObject({
    score: 8,
    maximum: 10,
    assessed: 1,
    total: 2,
    complete: false,
  });
});
it("导出按已保存稿件统计，不用字数推测集数", () => {
  const s = state();
  s.units = [
    {
      id: "u1",
      key: "e1",
      order: 1,
      title: "开门",
      unitType: "episode",
      parentKey: null,
      summary: "重新开门",
    },
  ];
  s.artifacts = [
    {
      ...artifact("script", "e1"),
      text: "第一集\n1-1 内 日 客厅\n△她开门。\n林秀兰：钥匙拿回来了。",
    },
  ];
  expect(writingProgress(s).scripts).toBe(1);
  expect(writingProgress(s).expected).toBe(40);
  expect(formatWritingText(s)).toContain("△她开门。");
  expect(formatWritingText(s)).not.toContain("第二集");
});
it("读取正常UTF8参考书保留全文，超限拒绝而非截尾", async () => {
  const { validateWritingReferenceText } =
    await import("@/lib/screenplay/contracts");
  const bytes = new TextEncoder().encode("第一章\n钥匙在门边。");
  expect(
    await readWritingReferenceFile({
      name: "书.md",
      size: bytes.length,
      arrayBuffer: async () => bytes.buffer,
    } as File)
  ).toBe("第一章\n钥匙在门边。");
  expect(() => validateWritingReferenceText("x".repeat(200001))).toThrow(
    "200000"
  );
  expect(() => validateWritingReferenceText("正文\0数据")).toThrow("二进制");
  const excerpts = selectWritingReferenceExcerpts(
    {
      id: "r",
      hash: "h",
      text: "x".repeat(1600) + "餐厅钥匙" + "x".repeat(500),
    },
    "餐厅",
    40
  );
  expect(excerpts[0].text).toContain("餐厅");
});
it("完整当前审稿链推进到逐集写作和全剧核验，空标题不算正文", () => {
  const s = state();
  s.settings.specification = {
    medium: "short_drama",
    episodeCount: 1,
    targetEpisodeSeconds: 15,
  };
  const pass = (kind: WritingArtifactSnapshot["kind"], key = "global") => {
    const a = artifact(kind, key);
    a.review = {
      status: "pass",
      summary: "当前版通过",
      dimensions: [],
      issues: [],
      contentHash: a.contentHash,
      dependenciesHash: a.dependenciesHash,
      readManifest: [],
      model: "m",
      createdAt: "now",
    };
    return a;
  };
  s.artifacts = [pass("skeleton"), pass("plan")];
  s.units = [
    {
      id: "u",
      key: "e1",
      order: 1,
      title: "开门",
      unitType: "episode",
      parentKey: null,
      summary: "开门",
    },
  ];
  expect(nextWritingStep(s)).toEqual({
    action: "outline",
    artifactKind: "outline",
    unitKey: "e1",
  });
  s.artifacts.push(pass("outline", "e1"), pass("beats", "e1"), {
    ...pass("script", "e1"),
    text: "第一集\n1-1 内 日 客厅\n△她开门。\n林秀兰：请进。",
  });
  expect(nextWritingStep(s)?.action).toBe("final_review");
  const script = s.artifacts.at(-1)!;
  s.finalReview = {
    ...s.artifacts[1].review!,
    status: "needs_review",
    readManifest: [
      { id: script.revisionId, hash: script.contentHash, scope: "summary" },
    ],
  };
  expect(nextWritingStep(s)).toBeNull();
  s.finalReview.status = "pass";
  expect(nextWritingStep(s)).toBeNull();
  expect(writingProgress(s)).toMatchObject({
    scripts: 1,
    reviewed: 1,
    complete: true,
  });
  script.stale = true;
  expect(nextWritingStep(s)?.action).toBe("review");
  script.stale = false;
  script.projectionStatus = "stale";
  expect(nextWritingStep(s)?.action).toBe("parse");
});

it("A-140 正文写成后大纲和节拍过时或仍有意见，直接复审正文，不再重写节拍", () => {
  const s = state();
  s.settings.specification = {
    medium: "short_drama",
    episodeCount: 1,
    targetEpisodeSeconds: 120,
  };
  s.origin = "creation_agent";
  s.runMode = "auto";
  const add = (kind: WritingArtifactSnapshot["kind"], key: string) => {
    const a = artifact(kind, key);
    a.review = {
      status: "pass",
      summary: "通过",
      dimensions: [],
      issues: [],
      contentHash: a.contentHash,
      dependenciesHash: a.dependenciesHash,
      readManifest: [],
      model: "m",
      createdAt: "now",
    };
    return a;
  };
  const outline = add("outline", "e1");
  const beats = add("beats", "e1");
  const script = add("script", "e1");
  s.artifacts = [
    add("skeleton", "global"),
    add("plan", "global"),
    outline,
    beats,
    script,
  ];
  s.units = [
    {
      id: "u",
      key: "e1",
      order: 1,
      title: "红袋",
      unitType: "episode",
      parentKey: null,
      summary: "红袋",
    },
  ];
  outline.stale = script.stale = true;
  beats.review!.status = "needs_review";
  beats.review!.issues = [
    {
      severity: "warning",
      location: "第2节",
      message: "省去了数钱动作",
      evidence: beats.text,
      proposedChange: "补回数钱动作",
    },
  ];
  const review = { action: "review", artifactKind: "script", unitKey: "e1" };
  expect(nextWritingStep(s)).toEqual(review);
  script.stale = false;
  expect(nextWritingStep(s)?.action).toBe("final_review");

  // 手动作品、锁定稿和还没写出正文时，仍按原顺序核对上游。
  for (const change of [
    () => (s.origin = "writing_workspace"),
    () => (s.runMode = "step"),
    () => (beats.locked = true),
    () => (script.text = " "),
  ]) {
    s.origin = "creation_agent";
    s.runMode = "auto";
    beats.locked = false;
    change();
    expect(nextWritingStep(s)).toEqual({
      ...review,
      artifactKind: "outline",
    });
  }
});

it("全剧终审定位到规划自动问题时进入修正规划并复审，而不是停在终审待核", () => {
  const s = currentOneUnit();
  const plan = s.artifacts.find((a) => a.kind === "plan")!;
  const script = s.artifacts.find((a) => a.kind === "script")!;
  const quote = plan.text;
  s.finalReview = {
    ...plan.review!,
    id: "final-repair",
    action: "final_review",
    status: "needs_review",
    quality: {
      protocol: 2,
      version: 1,
      revisionId: plan.revisionId,
      nextStage: "repair_required",
      chains: [],
      coveredEpisodes: [1],
      repairOrder: [],
      counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
      keyIssueIds: [],
    },
    readManifest: [
      { id: plan.revisionId, hash: plan.contentHash, scope: "summary" },
      { id: script.revisionId, hash: script.contentHash, scope: "summary" },
    ],
    issues: [
      {
        id: "final-plan-issue",
        status: "FIX_REQUIRED",
        severity: "warning",
        repair: "automatic",
        dimensionKey: "continuity",
        message: "规划动作顺序与正文不一致",
        location: "e1，高潮段",
        evidence: quote,
        proposedChange: "同步规划动作并保留后续停顿",
        citations: [{ revisionId: plan.revisionId, quote }],
      },
      {
        id: "final-production-follow-up",
        status: "VERIFY_REQUIRED",
        severity: "suggestion",
        followUp: "production",
        dimensionKey: "production",
        message: "试拍待核",
        location: "e1，全剧",
        evidence: script.text,
        proposedChange: "保留到制作阶段核对",
        citations: [{ revisionId: script.revisionId, quote: script.text }],
      },
    ],
  };
  s.directorFinalRepair = {
    jobId: "final-review-job",
    finalReviewId: "final-repair",
    revisionId: plan.revisionId,
    issueId: "final-plan-issue",
    mode: "revise",
  };
  expect(directorFinalReviewIssues(plan, s.finalReview)).toMatchObject([
    { id: "final-plan-issue", matched: [quote], actionable: true },
  ]);
  expect(nextWritingStep(s)).toEqual({
    action: "revise",
    artifactKind: "plan",
    unitKey: "global",
  });
  s.finalReview!.issues[0].citations = [{ revisionId: "other-plan", quote }];
  expect(directorFinalReviewIssues(plan, s.finalReview)).toEqual([]);
});
it("任务投影只保留终审续写所需标记，不丢失自动续写凭证", () => {
  expect(
    writingJobContinuationMarkers({
      auto: true,
      directorContinuation: true,
      settings: { modelId: "private" },
    })
  ).toEqual({ auto: true, directorContinuation: true });
  expect(
    writingJobContinuationMarkers({ auto: false, directorContinuation: false })
  ).toEqual({});
});
it("导出选定范围和正文保留，不混入另一单元", () => {
  const s = state();
  s.artifacts = [
    { ...artifact("script", "e1"), text: "甲的正文" },
    { ...artifact("script", "e2"), text: "乙的正文" },
  ];
  expect(
    formatWritingText(s, { unitKeys: ["e2"], includeMetadata: false })
  ).toBe("乙的正文");
});

function currentOneUnit(): WritingSnapshot {
  const s = state();
  s.settings.specification = {
    medium: "short_drama",
    episodeCount: 1,
    targetEpisodeSeconds: 15,
  };
  s.units = [
    {
      id: "u1",
      key: "e1",
      order: 1,
      title: "开门",
      unitType: "episode",
      parentKey: null,
      summary: "开门",
    },
  ];
  s.artifacts = [
    artifact("skeleton"),
    artifact("plan"),
    ...(["outline", "beats", "script"] as const).map((kind) =>
      artifact(kind, "e1")
    ),
  ];
  for (const a of s.artifacts) {
    a.review = {
      status: "pass",
      summary: "当前稿已审",
      dimensions: [],
      issues: [],
      contentHash: a.contentHash,
      dependenciesHash: a.dependenciesHash,
      readManifest: [],
      model: "test",
      createdAt: "now",
    };
  }
  s.artifacts.at(-1)!.text =
    "第一集\n1-1 内 日 客厅\n△她开门。\n林秀兰：请进。";
  return s;
}

it("复审标记旧问题但正文没有对应改稿项时重新审核当前正文", () => {
  const s = currentOneUnit();
  const script = s.artifacts.at(-1)!;
  script.review = {
    ...script.review!,
    id: "script-review",
    status: "needs_review",
    quality: {
      protocol: 2,
      revisionId: script.revisionId,
      version: script.version,
      coveredEpisodes: [1],
      chains: [],
      counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
      keyIssueIds: [],
      repairOrder: [],
      nextStage: "repair_required",
      recheck: {
        timeline: "clear",
        relationships: "clear",
        finance: "clear",
        causality: "clear",
        previousIssues: "issues",
        protectedSettings: "clear",
      },
    },
    issues: [
      {
        status: "VERIFY_REQUIRED",
        severity: "suggestion",
        followUp: "production",
        location: "门口",
        message: "试拍待核",
        evidence: script.text,
        proposedChange: "现场核对",
      },
    ],
  };
  expect(nextWritingStep(s)).toEqual({
    action: "review",
    artifactKind: "script",
    unitKey: "e1",
  });
});

it("正文补评只续接本次导演任务的同一稿和同一审核，等待时保留已保存集数", () => {
  const s = currentOneUnit();
  const script = s.artifacts.at(-1)!;
  script.review!.status = "unknown";
  script.review!.id = "review";
  s.origin = "creation_agent";
  s.status = "needs_review";
  const job = {
    id: "review-job",
    action: "review" as const,
    artifactKind: "script" as const,
    unitKey: script.unitKey,
    status: "SUCCEEDED",
    error: null,
    createdAt: "now",
    updatedAt: "now",
    targetRevisionId: script.revisionId,
  };
  s.jobs = [job];
  expect(nextWritingStep(s)).toBeNull();
  s.directorScriptSupplement = {
    jobId: job.id,
    revisionId: script.revisionId,
    reviewId: "review",
    dimensions: ["故事完整性", "剧情因果"],
    requiredBudget: 3,
  };
  expect(nextWritingStep(s)).toEqual({
    action: "review",
    artifactKind: "script",
    unitKey: "e1",
  });
  script.review!.status = "needs_review";
  expect(nextWritingStep(s)).toBeNull();
  s.directorScriptSupplement.dimensions = ["前次修订与必保设定", "情绪与爽点"];
  expect(nextWritingStep(s)).toEqual({
    action: "review",
    artifactKind: "script",
    unitKey: "e1",
  });
  expect(nextWritingStep({ ...s, status: "paused" })).toBeNull();
  expect(
    nextWritingStep({ ...s, jobs: [{ ...job, status: "UNKNOWN" }] })
  ).toBeNull();
  expect(nextWritingStep({ ...s, jobs: [{ ...job, id: "later" }] })).toBeNull();
  script.locked = true;
  expect(nextWritingStep(s)).toBeNull();
  script.locked = false;
  script.review!.id = "newer";
  expect(nextWritingStep(s)).toBeNull();
  s.activeJob = { ...job, status: "QUEUED", scriptSupplement: true };
  expect(scriptStatus(s)).toMatchObject({
    state: "reviewing",
    saved: 1,
    total: 1,
    label: "正在补评正文",
  });
});

it("终审调度只按当前单元覆盖，历史正文不会触发无尽全剧审核", () => {
  const s = currentOneUnit();
  const active = s.artifacts.at(-1)!;
  s.finalReview = {
    ...s.artifacts.find((a) => a.kind === "plan")!.review!,
    readManifest: [
      { id: active.revisionId, hash: active.contentHash, scope: "summary" },
    ],
  };
  s.artifacts.push({ ...artifact("script", "e99"), text: "历史规划原稿" });
  expect(nextWritingStep(s)).toBeNull();
  expect(writingProgress(s)).toMatchObject({
    expected: 1,
    scripts: 1,
    reviewed: 1,
    complete: true,
  });
});

it("失败初稿仅有候选时保持正文0/1，摘要标题不能伪装完稿", () => {
  const s = currentOneUnit();
  const a = s.artifacts.at(-1)!;
  a.revisionId = "";
  a.text = "";
  a.review = null;
  a.candidate = {
    revisionId: "rejected-candidate",
    text: "未通过结构校验的原始回答",
    content: {},
  };
  expect(writingProgress(s)).toMatchObject({
    scripts: 0,
    reviewed: 0,
    confirmed: 0,
    percent: 0,
    complete: false,
    reviewComplete: false,
  });
  expect(nextWritingStep(s)).toBeNull();
});

it("自动修订只计算现稿自己的两轮，人工更换稿件后可重新修订", () => {
  const s = currentOneUnit();
  const outline = s.artifacts.find((a) => a.kind === "outline")!;
  outline.review!.status = "needs_review";
  outline.review!.issues = [
    {
      severity: "warning",
      location: "第1集开场",
      message: "交接时间不明确",
      evidence: outline.text,
      proposedChange: "补上交接时间",
    },
  ];
  s.jobs = [
    {
      action: "revise",
      artifactKind: "outline",
      unitKey: "e1",
      status: "SUCCEEDED",
    } as WritingSnapshot["jobs"][number],
  ];
  expect(nextWritingStep(s)?.action).toBe("revise");
  outline.automaticRevisionDepth = 1;
  expect(nextWritingStep(s)?.action).toBe("revise");
  outline.automaticRevisionDepth = 2;
  expect(nextWritingStep(s)).toBeNull();
  outline.revisionId = "new-manual-outline";
  outline.automaticRevisionDepth = 0;
  expect(nextWritingStep(s)?.action).toBe("revise");
  outline.automaticRevisionFailed = true;
  expect(nextWritingStep(s)).toBeNull();
  outline.automaticRevisionFailed = false;
  outline.review!.issues[0].followUp = "production";
  expect(nextWritingStep(s)).toBeNull();
});

it.each(["unknown", "needs_review"] as const)(
  "全局%s时停止自动推进，不能从分集通过推导全剧已审",
  (status) => {
    const s = currentOneUnit();
    const plan = s.artifacts.find((a) => a.kind === "plan")!;
    plan.review!.status = status;
    plan.locked = true;
    expect(writingProgress(s).reviewComplete).toBe(true);
    expect(nextWritingStep(s)).toBeNull();
  }
);

it.each(["plan", "outline", "beats", "script"] as const)(
  "%s 的多处引文含中文对白时只按本版逐条定位",
  (kind) => {
    const target = currentOneUnit().artifacts.find((a) => a.kind === kind)!;
    const quotes = ["她说“把表给我”。", "她说“我不走”。"];
    target.text = quotes.join("\n");
    const review = target.review!;
    review.status = "needs_review";
    const citations = quotes.map((quote) => ({
      revisionId: target.revisionId,
      quote,
    }));
    review.issues = [
      {
        status: "FIX_REQUIRED",
        repair: "automatic",
        severity: "warning",
        location: "结尾",
        message: "缺少交接",
        proposedChange: "补交接",
        evidence: quotes.map((q) => "“" + q + "”").join("\n"),
        citations,
      },
    ];
    expect(writingRevisionIssues(target)[0]).toMatchObject({
      matched: quotes,
      actionable: true,
    });
    for (const item of citations) item.revisionId = "old";
    expect(writingRevisionIssues(target)[0].actionable).toBe(false);
  }
);

it("导演补写仅限本版、完整审读、有可定位原句的虚构情节，不扩展到外部事实和人工稿", () => {
  const target = currentOneUnit().artifacts.find((a) => a.kind === "plan")!;
  const quote = "妹妹把表交还给姐姐。";
  target.text = quote;
  const revisionId = target.revisionId;
  const review = target.review!;
  review.status = "needs_review";
  review.readManifest = [
    { id: revisionId, hash: target.contentHash, scope: "full" },
  ];
  review.quality = {
    protocol: 2,
    version: 1,
    revisionId,
    nextStage: "repair_required",
    chains: [],
    coveredEpisodes: [1],
    repairOrder: [],
    counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
    keyIssueIds: [],
  };
  review.issues = [
    {
      status: "INSUFFICIENT_EVIDENCE",
      priority: "P1",
      dimensionKey: "causality",
      location: "交接",
      severity: "suggestion",
      message: "缺少动机",
      proposedChange: "补前置动作",
      acceptance: "能看出原因",
      citations: [{ revisionId, quote }],
      evidence: quote,
    },
  ];
  expect(writingRevisionIssues(target)[0].actionable).toBe(false);
  expect(directorDraftIssues(target)[0]).toMatchObject({
    matched: [quote],
    actionable: true,
  });
  const beats = currentOneUnit().artifacts.find((a) => a.kind === "beats")!;
  const crossQuote = "妹妹把表交还给姐姐。";
  beats.text = crossQuote;
  beats.revisionNumber = 1;
  beats.review = {
    ...beats.review!,
    id: "review-1",
    action: "review",
    status: "needs_review",
    quality: {
      protocol: 2,
      version: 1,
      revisionId: beats.revisionId,
      nextStage: "repair_required",
      chains: [],
      coveredEpisodes: [1, 2],
      repairOrder: [],
      counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
      keyIssueIds: [],
    },
    readManifest: [
      { id: beats.revisionId, hash: beats.contentHash, scope: "full" },
    ],
    issues: [
      {
        status: "INSUFFICIENT_EVIDENCE",
        priority: "P1",
        dimensionKey: "continuity",
        crossEpisode: true,
        episodes: [1, 2],
        repairEpisodes: [1],
        location: "第 1 集交接",
        severity: "suggestion",
        message: "下一集直接使用这件道具",
        proposedChange: "补上当前集交接动作",
        acceptance: "下一集能看出道具来源",
        evidence: crossQuote,
        citations: [
          { revisionId: beats.revisionId, episode: 1, quote: crossQuote },
          { revisionId: "beats-e2", episode: 2, quote: "姐姐拿起旧表。" },
        ],
      },
    ],
  };
  const { units } = currentOneUnit();
  units.push({ ...units[0], key: "e2", order: 2 });
  expect(directorDraftIssues(beats, beats.review, units)[0]).toMatchObject({
    dimensionKey: "continuity",
    actionable: true,
  });
  for (const props of [
    { locked: true },
    { confirmed: true },
    { authorProtected: true },
    { stale: true },
    { protectedScenes: [1] },
    { automaticRevisionDepth: 3 },
    { automaticRevisionFailed: true },
  ]) {
    expect(directorDraftIssues({ ...target, ...props })).toEqual([]);
  }
  for (const props of [
    { repair: "author" as const },
    { crossEpisode: true },
    { citations: [{ revisionId: "other", quote }] },
    { dimensionKey: "finance" },
    { dimensionKey: "facts" },
    { priority: "P3" as const },
    { followUp: "readthrough" as const },
  ]) {
    expect(
      directorDraftIssues(target, {
        ...review,
        issues: [{ ...review.issues[0], ...props }],
      })
    ).toEqual([]);
  }
  expect(directorDraftIssues(target, { ...review, readManifest: [] })).toEqual(
    []
  );
  expect(
    directorDraftIssues(target, { ...review, action: "final_review" })
  ).toEqual([]);
});

it("总体unknown时保留完整性待核，但不丢掉有依据的节奏与人物修订", () => {
  const target = currentOneUnit().artifacts.find((a) => a.kind === "plan")!;
  const revisionId = target.revisionId;
  const quote = "儿子：我先拿着。";
  target.text =
    "【28—92秒】儿子夺袋、索要戒指。\n" +
    "【92—120秒】婆婆道歉并托付。\n" +
    quote;
  const review = target.review!;
  review.status = "unknown";
  review.readManifest = [
    { id: revisionId, hash: target.contentHash, scope: "full" },
  ];
  review.quality = {
    protocol: 2,
    version: 1,
    revisionId,
    nextStage: "evidence_required",
    chains: [],
    coveredEpisodes: [1],
    repairOrder: [],
    counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
    keyIssueIds: [],
  };
  review.dimensions = [
    {
      key: "completeness",
      label: "故事完整性",
      status: "INSUFFICIENT_EVIDENCE",
      score: null,
      reason: "缺少完整性引文",
      evidence: [],
      unlocatedPass: true,
    },
  ];
  review.issues = [
    {
      status: "INSUFFICIENT_EVIDENCE",
      priority: "P0",
      dimensionKey: "rhythm",
      location: "28—120秒",
      severity: "suggestion",
      message: "当前大纲在120秒内安排过多连续表演节点。",
      proposedChange:
        "合并一次重复抢袋，压缩空药瓶动作和部分解释，保留婚戒交接、道歉和托付，删去重复抓袋。",
      acceptance: "关键选择和结尾仍清晰",
      evidence: "",
      citations: [],
      episodes: [1],
    },
    {
      status: "INSUFFICIENT_EVIDENCE",
      priority: "P1",
      dimensionKey: "antagonist",
      location: "儿子夺袋",
      severity: "suggestion",
      message: "儿子的当场目标需要一句可演对白固定。",
      proposedChange: "让他说明这钱先归自己，再推动索要戒指。",
      acceptance: "前后动机一致",
      evidence: quote,
      citations: [{ revisionId, quote }],
      episodes: [1],
    },
    {
      status: "VERIFY_REQUIRED",
      priority: "P2",
      dimensionKey: "finance",
      location: "现金",
      severity: "suggestion",
      message: "金额和来源留待核对。",
      proposedChange: "保留整沓现金的虚构设定，不补现实金额。",
      acceptance: "不编造现实资料",
      evidence: "现金",
      citations: [{ revisionId, quote: "现金" }],
      episodes: [1],
    },
  ];
  const issues = directorDraftIssues(target, review);
  expect(issues).toHaveLength(2);
  expect(issues.every((issue) => issue.actionable)).toBe(true);
  expect(issues.map((issue) => issue.dimensionKey)).toEqual([
    "rhythm",
    "antagonist",
  ]);
  expect(writingRevisionIssues(target, review)[0].actionable).toBe(false);
});

it("节拍的制作证据不足不阻塞已有的节奏压缩方案", () => {
  const target = currentOneUnit().artifacts.find((a) => a.kind === "beats")!;
  const revisionId = target.revisionId;
  target.text = "第五节：治疗费、还袋、抓袋角、摘戒、让路。";
  const review = target.review!;
  review.status = "unknown";
  review.readManifest = [
    { id: revisionId, hash: target.contentHash, scope: "full" },
  ];
  review.quality = {
    protocol: 2,
    version: 1,
    revisionId,
    nextStage: "evidence_required",
    chains: [],
    coveredEpisodes: [1],
    repairOrder: [],
    counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
    keyIssueIds: [],
  };
  // 真实报告会把没有对应问题的维度也补成 INSUFFICIENT_EVIDENCE。
  // 这些空维度必须继续显示待核，不能吞掉节奏改稿入口。
  review.dimensions = [
    "completeness",
    "character",
    "antagonist",
    "causality",
    "emotion",
    "continuity",
    "facts",
    "rhythm",
    "production",
  ].map((key) => ({
    key,
    label: key,
    status: "INSUFFICIENT_EVIDENCE" as const,
    score: null,
    reason: "缺少本维度依据",
    evidence: [],
  }));
  review.issues = [
    {
      status: "INSUFFICIENT_EVIDENCE",
      priority: "P1",
      dimensionKey: "rhythm",
      location: "第五节",
      severity: "suggestion",
      message: "两节内连续动作可能超过标注时长。",
      proposedChange:
        "合并或压缩第五节的重复抓袋动作，保留还袋、摘戒和让路，删除一次拉扯反复。",
      acceptance: "唯一高潮和关键交接仍清楚",
      evidence: "",
      citations: [],
      episodes: [1],
    },
    {
      status: "INSUFFICIENT_EVIDENCE",
      priority: "P1",
      dimensionKey: "production",
      location: "第五节",
      severity: "suggestion",
      message: "拉扯安全和手位需要现场排练。",
      proposedChange: "改为手部近景并由制作核验安全支点。",
      acceptance: "现场动作安全",
      evidence: "",
      citations: [],
      episodes: [1],
    },
  ];
  expect(directorDraftIssues(target, review)).toMatchObject([
    {
      dimensionKey: "rhythm",
      actionable: true,
      status: "INSUFFICIENT_EVIDENCE",
    },
  ]);
});

it("节拍只剩待核事项时创作 Agent 继续写正文，但正文未知审核仍阻塞", () => {
  const s = currentOneUnit();
  const beats = s.artifacts.find((a) => a.kind === "beats")!;
  const script = s.artifacts.find((a) => a.kind === "script")!;
  s.artifacts = s.artifacts.filter((a) => a !== script);
  const review = beats.review!;
  review.id = "review-beats";
  beats.directorCarryReviewId = review.id;
  review.status = "unknown";
  review.readManifest = [
    { id: beats.revisionId, hash: beats.contentHash, scope: "full" },
  ];
  review.quality = {
    protocol: 2,
    version: 1,
    revisionId: beats.revisionId,
    nextStage: "evidence_required",
    chains: [],
    coveredEpisodes: [1],
    repairOrder: [],
    counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
    keyIssueIds: [],
  };
  review.dimensions = ["completeness", "continuity", "facts"].map((key) => ({
    key,
    label: key,
    status: "INSUFFICIENT_EVIDENCE" as const,
    score: null,
    reason: "缺少本维度依据",
    evidence: [],
  }));
  review.issues = [
    {
      status: "VERIFY_REQUIRED",
      priority: "P2",
      dimensionKey: "finance",
      location: "现金",
      severity: "suggestion",
      message: "金额和来源留待核对。",
      proposedChange: "保留虚构设定，不补现实金额。",
      evidence: "现金",
      citations: [],
      episodes: [1],
    },
    {
      status: "VERIFY_REQUIRED",
      priority: "P2",
      dimensionKey: "production",
      location: "门口",
      severity: "suggestion",
      message: "拉扯安全留待现场核验。",
      proposedChange: "由制作核验安全支点。",
      evidence: "门口",
      citations: [],
      followUp: "production",
      episodes: [1],
    },
    {
      status: "VERIFY_REQUIRED",
      priority: "P2",
      dimensionKey: "rhythm",
      location: "第五节",
      severity: "suggestion",
      message: "读演时核对动作与对白时长。",
      proposedChange: "按实测口播复核。",
      evidence: "第五节",
      citations: [],
      followUp: "readthrough",
      episodes: [1],
    },
  ];
  expect(writingReviewCanContinue(beats)).toBe(true);
  expect(writingUpstreamReady(beats)).toBe(true);
  expect(nextWritingStep(s)).toEqual({
    action: "script",
    artifactKind: "script",
    unitKey: "e1",
  });

  for (const props of [
    { locked: true },
    { confirmed: true },
    { stale: true },
    { authorProtected: true },
    { directorCarryReviewId: "old" },
    { automaticRevisionFailed: true },
  ]) {
    expect(writingUpstreamReady({ ...beats, ...props })).toBe(false);
  }
  for (const props of [
    { repair: "author" as const },
    { crossEpisode: true },
    { status: "FIX_REQUIRED" as const, severity: "warning" as const },
    { status: "FIX_REQUIRED" as const, priority: "P1" as const },
  ]) {
    expect(
      writingReviewCanContinue(beats, {
        ...review,
        issues: [{ ...review.issues[1], ...props }],
      })
    ).toBe(false);
  }
  // 已降为建议的 P2 小意见不拦路（A-152）。
  expect(
    writingReviewCanContinue(beats, {
      ...review,
      issues: [{ ...review.issues[1], status: "FIX_REQUIRED" }],
    })
  ).toBe(true);
  expect(nextWritingStep({ ...s, status: "unknown" })).toBeNull();
  const creativeGap = {
    status: "INSUFFICIENT_EVIDENCE" as const,
    priority: "P1" as const,
    dimensionKey: "causality",
    location: "现金",
    severity: "suggestion" as const,
    message: "儿子当场动机缺少前置依据。",
    proposedChange: "补出他收到催收消息后才伸手的动作。",
    acceptance: "观众能看出当场选择的原因。",
    evidence: "稿件",
    citations: [{ revisionId: beats.revisionId, quote: "稿件" }],
    episodes: [1],
  };
  expect(
    writingReviewCanContinue(beats, { ...review, issues: [creativeGap] })
  ).toBe(false);

  const fixRequired = {
    ...creativeGap,
    status: "FIX_REQUIRED" as const,
    repair: "automatic" as const,
  };
  expect(
    writingReviewCanContinue(beats, { ...review, issues: [fixRequired] })
  ).toBe(false);

  const scriptReview = script.review!;
  scriptReview.status = "unknown";
  scriptReview.quality = { ...review.quality, revisionId: script.revisionId };
  scriptReview.readManifest = [
    { id: script.revisionId, hash: script.contentHash, scope: "full" },
  ];
  const withScript = { ...s, artifacts: [...s.artifacts, script] };
  expect(writingReviewCanContinue(script)).toBe(false);
  expect(nextWritingStep(withScript)).toBeNull();
});

it("骨架续修同样忽略没有对应问题的空维度", () => {
  const target = currentOneUnit().artifacts.find((a) => a.kind === "skeleton")!;
  const revisionId = target.revisionId;
  const quote = "她把钥匙交给女儿。";
  target.text = quote;
  target.content = { ...target.content, synopsis: quote };
  const review = target.review!;
  review.status = "unknown";
  review.readManifest = [
    { id: revisionId, hash: target.contentHash, scope: "full" },
  ];
  review.quality = {
    protocol: 2,
    version: 1,
    revisionId,
    nextStage: "evidence_required",
    chains: [],
    coveredEpisodes: [1],
    repairOrder: [],
    counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
    keyIssueIds: [],
  };
  review.dimensions = [
    "completeness",
    "character",
    "antagonist",
    "causality",
    "emotion",
    "continuity",
    "facts",
  ].map((key) => ({
    key,
    label: key,
    status: "INSUFFICIENT_EVIDENCE" as const,
    score: null,
    reason: "缺少本维度依据",
    evidence: [],
  }));
  review.issues = [
    {
      status: "INSUFFICIENT_EVIDENCE",
      priority: "P1",
      dimensionKey: "causality",
      location: "交接",
      severity: "warning",
      message: "交接前缺少动机",
      proposedChange: "补上她先取出钥匙并说明原因的动作",
      evidence: quote,
      citations: [{ revisionId, quote }],
      episodes: [1],
    },
  ];
  expect(guidedSkeletonIssues(target, review)).toMatchObject([
    { dimensionKey: "causality", actionable: true, matched: [quote] },
  ]);
});

it("以能唯一定位的原句恢复部分引号不匹配的审核意见", () => {
  const target = {
    text: "②字幕“第六日晚，启动前交接”。\n返回第七日。建军手机响。",
    content: {},
    contentHash: "body",
    dependenciesHash: "deps",
    projectionStatus: "current",
  } as WritingArtifactSnapshot;
  const issue = {
    severity: "warning" as const,
    location: "E10",
    message: "缺少地点",
    proposedChange: "标注过渡房",
    evidence: "“②字幕‘第六日晚，启动前交接’”；“返回第七日。”",
  };
  const review = {
    status: "needs_review",
    contentHash: "body",
    dependenciesHash: "deps",
    issues: [issue, { ...issue, evidence: "“错误引文”；“。”" }],
  } as NonNullable<WritingArtifactSnapshot["review"]>;
  const [located, ambiguous] = skeletonRevisionIssues(target, review);
  expect(located).toMatchObject({
    actionable: true,
    matched: ["返回第七日。"],
  });
  expect(ambiguous.actionable).toBe(false);
});

it("已通过的骨架审核只修订作者明确选中的可定位建议", () => {
  const target = currentOneUnit().artifacts.find((a) => a.kind === "skeleton")!;
  const before = "当面拿回收据";
  target.text = `林秀兰${before}，回到老店重新开门。`;
  const suggestion = {
    severity: "suggestion" as const,
    repair: "author" as const,
    location: "开场",
    message: "补足交接动作",
    evidence: `“${before}”`,
    proposedChange: "补写签收",
    comparison: { before, after: "签字后拿回收据" },
  };
  const review = {
    ...target.review!,
    status: "pass" as const,
    issues: [
      suggestion,
      { ...suggestion, followUp: "production" as const },
      { ...suggestion, evidence: "另一稿原句" },
      suggestion,
    ],
  };
  expect(skeletonRevisionIssues(target, review).some((i) => i.actionable)).toBe(
    false
  );
  expect(
    skeletonRevisionIssues(target, review, [1, 2, 3])
      .filter((i) => i.actionable)
      .map((i) => i.number)
  ).toEqual([1]);
  expect(
    skeletonRevisionIssues({ ...target, stale: true }, review, [1])
  ).toEqual([]);
});

it("动作和元数据不算台词，明确要求默剧时允许无对白", () => {
  const scene = "1-1 内 日 客厅\n人物：小林\n道具：表\n△她打开盒子：表不见了。";
  expect(validateEpisodeText(scene, 1)).toContain("缺少角色台词");
  expect(validateEpisodeText(scene, 1, "silent")).toEqual([]);
  expect(validateEpisodeText(scene + "\n小林：表呢？", 1, "silent")).toContain(
    "默剧中出现了角色台词"
  );
});
it("没有错误详情的未知任务也不能显示未开始", () => {
  const s = state();
  s.status = "unknown";
  s.error = null;
  expect(scriptStatus(s).state).toBe("blocked");
});

describe("停下原因（A-160）", () => {
  const job = { artifactKind: "beats", unitKey: "e1", action: "review" };
  const stopped = (change?: (s: WritingSnapshot) => void) => {
    const s = currentOneUnit();
    s.status = "needs_review";
    s.budgetLimit = 20;
    change?.(s);
    return writingStopCode(s, job);
  };
  const beats = (s: WritingSnapshot) =>
    s.artifacts.find((a) => a.kind === "beats")!;
  const cases: [
    WritingStopCode | undefined,
    ((s: WritingSnapshot) => unknown)?,
  ][] = [
    ["completed", (s) => (s.status = "completed")],
    ["scope_completed", (s) => (s.status = "scope_completed")],
    ["outcome_unknown", (s) => (s.status = "unknown")],
    [undefined, (s) => (s.status = "idle")],
    ["locked", (s) => (beats(s).locked = true)],
    ["issues_left", (s) => (beats(s).review!.status = "needs_review")],
    ["evidence_missing", (s) => (beats(s).review!.status = "unknown")],
    [
      "readthrough",
      (s) => {
        beats(s).review!.status = "unknown";
        beats(s).review!.readthroughPending = ["sound"];
      },
    ],
    [
      "budget_exhausted",
      (s) => {
        beats(s).review!.status = "needs_review";
        s.budgetUsed = s.budgetLimit;
      },
    ],
    [
      "author_decision",
      (s) => {
        beats(s).review!.status = "needs_review";
        beats(s).review!.issues = [
          {
            severity: "warning",
            repair: "author",
            location: "结尾",
            message: "结局要你来定",
            evidence: "",
            proposedChange: "选择去留",
          },
        ];
      },
    ],
    ["changed"],
  ];
  it.each(cases)("%s", (code, change) => {
    expect(stopped(change)).toBe(code);
  });
});
