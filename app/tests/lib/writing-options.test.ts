import { episodeScriptReview } from "@/lib/screenplay/desk";
import { canRepairReadthrough } from "@/lib/screenplay/contracts";
import { describe, expect, it } from "vitest";
import type { AgentWritingNotice } from "@/lib/creation-conversation";
import type {
  WritingArtifactSnapshot,
  WritingIssue,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import {
  acceptableScript,
  withWritingOptions,
  writingFix,
} from "@/lib/screenplay/writing-options";

const text = "1-1 内 夜 堂屋\n△老太太把红袋塞进米缸。\n儿子：钱呢？";
function artifact(
  kind: WritingArtifactSnapshot["kind"],
  unitKey: string,
  status: "pass" | "needs_review" | "unknown" = "pass",
  issues: Partial<WritingIssue>[] = []
): WritingArtifactSnapshot {
  const revisionId = `${kind}-${unitKey}`;
  return {
    id: revisionId,
    kind,
    unitKey,
    revisionId,
    revisionNumber: 4,
    version: 1,
    content: {},
    text,
    contentHash: "c",
    dependenciesHash: "d",
    locked: false,
    stale: false,
    confirmed: false,
    projectionStatus: "current",
    review: {
      id: "review-" + revisionId,
      action: "review",
      status,
      summary: "正文因果与道具交接完整。",
      dimensions: [],
      issues: issues.map((issue) => ({
        severity: "warning",
        location: "1-1 堂屋",
        message: "红袋在谁手里没交代",
        evidence: "△老太太把红袋塞进米缸。",
        proposedChange: "补一句老太太松手",
        ...issue,
      })),
      contentHash: "c",
      dependenciesHash: "d",
      readManifest: [],
      model: "mock",
      createdAt: "2026-12-31T00:00:00.000Z",
    },
  };
}

function draft(
  script: WritingArtifactSnapshot,
  extra: Partial<WritingSnapshot> = {}
) {
  return {
    id: "w1",
    version: 9,
    origin: "creation_agent",
    runMode: "auto",
    status: "needs_review",
    settings: {
      specification: { medium: "short_drama", episodeCount: 1 },
    },
    units: [{ key: "e1", order: 1, title: "", unitType: "episode" }],
    artifacts: [
      artifact("skeleton", "global"),
      artifact("plan", "global"),
      artifact("outline", "e1"),
      artifact("beats", "e1"),
      script,
    ],
    jobs: [],
    activeJob: null,
    finalReview: null,
    requirementsBaseline: { revisionId: "idea" },
    budgetUsed: 10,
    budgetLimit: 300,
    ...extra,
  } as unknown as WritingSnapshot;
}

const notice: AgentWritingNotice = {
  title: "正文待核对",
  text: "正文已保存。",
};
const options = (d: WritingSnapshot, n = notice, enabled = true) =>
  withWritingOptions(n, d, "run1", enabled);
const vague = () => artifact("script", "e1", "needs_review");
const fixIssue = { status: "FIX_REQUIRED", repair: "automatic" } as const;

describe("停下时总有下一步", () => {
  it("说不清哪一处时重新审核，正文可用时可以直接采用", () => {
    const result = options(draft(vague()));
    expect(result.options).toMatchObject([
      {
        label: "重新审核并继续",
        request: { action: "review_again", revisionId: "script-e1" },
      },
      {
        label: "就用这一版，去拆分镜",
        request: { action: "use_script", episode: 1, version: 9 },
      },
    ]);
    expect(result.text).toContain("没有指出具体哪一处");
  });

  it("有具体问题时写清哪一场、为什么、怎么改", () => {
    const script = artifact("script", "e1", "needs_review", [fixIssue]);
    script.automaticRevisionDepth = 3;
    const result = options(draft(script));
    expect(result.text).toBe(
      "停在第 1 集 1-1 堂屋：红袋在谁手里没交代\n怎么改：补一句老太太松手"
    );
    expect(result.options?.[0]).toMatchObject({
      label: "自动修好并继续",
      request: { action: "fix" },
    });
    expect(writingFix(draft(script))?.instruction).toBeUndefined();
  });

  it("大纲、节拍、规划和骨架停下时也有主按钮，不提供拆分镜", () => {
    for (const kind of ["outline", "beats", "plan", "skeleton"] as const) {
      const unit = kind === "outline" || kind === "beats" ? "e1" : "global";
      const d = draft(vague());
      d.artifacts = d.artifacts
        .filter(
          (a) =>
            !["script", kind].includes(a.kind) &&
            // 骨架没过时还没有后面的稿件。
            kind !== "skeleton"
        )
        .concat(artifact(kind, unit, "unknown"));
      expect(options(d).options?.map((o) => o.label)).toEqual([
        "重新审核并继续",
      ]);
    }
  });

  it.each([
    ["额度不够", {}, { budgetUsed: 299 }, "去调整文字额度"],
    ["稿件锁定", { locked: true }, {}, "打开剧本核对"],
    ["局部写作", {}, { runScope: { unitKeys: ["e1"] } }, "打开剧本核对"],
    [
      "有待选候选",
      { candidate: { revisionId: "x", text, content: {} } },
      {},
      "去挑选修改稿",
    ],
    ["作者改过的原文", { authorProtected: true }, {}, "打开剧本核对"],
    ["稿件过期", { stale: true }, {}, "打开剧本查看"],
  ] as const)("%s时有明确入口", (_name, change, extra, label) => {
    const d = draft(
      { ...vague(), ...(change as Partial<WritingArtifactSnapshot>) },
      extra as unknown as Partial<WritingSnapshot>
    );
    const [primary] = options(d).options!;
    expect(primary.label).toBe(label);
    expect(primary.href).toContain("/screenplays/w1?stage=");
  });

  it("写作功能关闭时仍能查看稿件", () => {
    expect(
      options(draft(vague()), notice, false).options?.[0].href
    ).toBeTruthy();
  });

  it("已有主操作时只补采用本版，运行中不加按钮", () => {
    const request = {
      action: "resume" as const,
      runId: "run1",
      workspaceId: "w1",
      version: 9,
    };
    const kept = options(draft(vague()), { ...notice, request });
    expect(kept.request).toBe(request);
    expect(kept.options?.map((o) => o.request?.action)).toEqual(["use_script"]);
    expect(
      options(draft(vague()), { ...notice, running: true }).options
    ).toBeUndefined();
  });

  it("终审没通过时，能在正文找到的问题直接改正文，否则重新终审", () => {
    const script = artifact("script", "e1");
    const plan = artifact("plan", "global");
    const final = (issues: Partial<WritingIssue>[]) =>
      draft(script, {
        finalReview: {
          ...artifact("plan", "global", "needs_review", issues).review!,
          id: "final",
          action: "final_review",
          contentHash: plan.contentHash,
          dependenciesHash: plan.dependenciesHash,
          readManifest: [
            { id: script.revisionId, hash: "c", scope: "full" as const },
          ],
        },
      });
    expect(writingFix(final([fixIssue]))).toMatchObject({
      finalReviewId: "final",
      instruction: expect.stringContaining("补一句老太太松手"),
    });
    expect(
      options(final([{ ...fixIssue, evidence: "别处的句子" }])).options?.[0]
    ).toMatchObject({
      label: "重新终审",
      request: { action: "final_review" },
    });
  });

  it("有运行中或结果未知的任务、待选候选或已锁定时不能采用", () => {
    expect(acceptableScript(draft(vague()))).toBeTruthy();
    for (const d of [
      draft(vague(), { status: "unknown" }),
      draft(vague(), {
        jobs: [{ status: "UNKNOWN" }],
      } as unknown as Partial<WritingSnapshot>),
      draft(vague(), {
        activeJob: { id: "j" },
      } as unknown as Partial<WritingSnapshot>),
      draft({ ...vague(), locked: true }),
      draft(artifact("script", "e1")),
    ])
      expect(acceptableScript(d)).toBeUndefined();
  });
});

describe("跨集衔接缺证时只补本集", () => {
  function stopped() {
    const beats = artifact("beats", "e1", "needs_review", [
      {
        id: "continuity-1",
        status: "INSUFFICIENT_EVIDENCE",
        severity: "suggestion",
        priority: "P1",
        dimensionKey: "continuity",
        crossEpisode: true,
        episodes: [1, 2],
        repairEpisodes: [1],
        citations: [
          { revisionId: "beats-e1", episode: 1, quote: "老太太把红袋塞进米缸" },
        ],
        acceptance: "下一集能交代红袋的来源",
      },
    ]);
    beats.review!.quality = {
      protocol: 2,
      revisionId: beats.revisionId,
      version: 4,
      nextStage: "repair_required",
      coveredEpisodes: [1],
      chains: [],
      counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
      repairOrder: [],
      keyIssueIds: [],
    };
    beats.review!.readManifest = [
      { id: beats.revisionId, hash: "c", scope: "full" },
    ];
    const d = draft(beats, { artifacts: [beats] });
    d.units.push({ ...d.units[0], key: "finale", order: 2 });
    d.jobs = Array.from({ length: 9 }, () => ({
      artifactKind: "beats",
      unitKey: "e1",
      action: "review",
      stop: { code: "issues_left", stage: "beats", at: "2027-01-01T00:00:00Z" },
    })) as WritingSnapshot["jobs"];
    return { d, beats };
  }

  it("同一稿连续九次审核后，给出本集改稿入口并绑定原稿和报告", () => {
    const { d } = stopped();
    const result = options(d);
    expect(result.options?.[0]).toMatchObject({
      label: "按建议改第 1 集节拍并继续",
      request: {
        action: "fix",
        revisionId: "beats-e1",
        reviewId: "review-beats-e1",
        version: 9,
      },
    });
    expect(
      result.options?.some((o) => o.request?.action === "review_again")
    ).toBe(false);
    expect(result.text).toContain("补一句老太太松手");
  });

  it.each(["causality", "character", "emotion", "completeness"] as const)(
    "不依赖具体题材，按 %s 维度定位本集跨集缺口",
    (dimensionKey) => {
      const { d, beats } = stopped();
      Object.assign(beats.review!.issues[0], {
        dimensionKey,
        proposedChange: "补上当前集的承接动作",
      });
      const fix = writingFix(d);
      expect(fix).toMatchObject({
        localEpisode: 1,
        target: { revisionId: "beats-e1" },
        issue: { dimensionKey },
      });
      expect(options(d).options?.[0]?.request).toMatchObject({
        action: "fix",
        revisionId: "beats-e1",
        reviewId: "review-beats-e1",
      });
    }
  );

  it.each(["outline", "beats", "script"] as const)(
    "用实际分集顺序绑定第2集 %s，拒绝回落到普通改稿",
    (kind) => {
      const { d, beats } = stopped();
      beats.kind = kind;
      beats.unitKey = "finale";
      const review = beats.review!;
      const issue = review.issues[0];
      Object.assign(issue, {
        crossEpisode: false,
        status: "FIX_REQUIRED",
        severity: "warning",
        repairEpisodes: [2],
      });
      issue.citations![0].episode = 2;
      review.quality!.coveredEpisodes = [2];
      expect(writingFix(d)?.localEpisode).toBe(2);
      expect(options(d).options?.[0]?.label).toContain(
        kind === "script" ? "正文" : kind === "beats" ? "节拍" : "大纲"
      );
      review.issues.push({ ...issue, repair: "author" });
      expect(writingFix(d)).toBeUndefined();
      review.issues.pop();
      issue.repairEpisodes = [1, 2];
      expect(writingFix(d)).toBeUndefined();
      expect(options(d).options?.[0]?.href).toContain(
        kind === "script" ? "stage=script" : "stage=plan"
      );
    }
  );

  it("额度不足时给出调整入口，不发起单次改稿", () => {
    const { d } = stopped();
    d.budgetLimit = d.budgetUsed + 1;
    expect(options(d).options?.[0]?.label).toBe("去调整文字额度");
  });

  it("只消费旧报告中唯一匹配的本集替换，拒绝旧版本、非全文及未知回执", () => {
    const { d, beats } = stopped();
    const review = beats.review!;
    const issue = review.issues[0];
    delete issue.repairEpisodes;
    issue.comparison = {
      before: issue.citations![0].quote,
      after: "老太太打开米缸，把红袋交给儿子。",
    };
    expect(writingFix(d)?.localEpisode).toBe(1);
    expect(writingFix({ ...d, status: "unknown" })).toBeUndefined();
    expect(writingFix({ ...d, runMode: "step" })).toBeUndefined();
    review.readManifest[0].scope = "excerpt";
    expect(writingFix(d)).toBeUndefined();
    review.readManifest[0].scope = "full";
    review.quality!.version = 3;
    expect(writingFix(d)).toBeUndefined();
    review.quality!.version = 4;
    issue.comparison.before = "不存在的原文";
    expect(writingFix(d)).toBeUndefined();
  });

  it("不能定位本集、需要作者决定或稿件受保护时，不能改稿或循环重审", () => {
    for (const change of [
      { repairEpisodes: [] },
      { repairEpisodes: [1, 2] },
      { repairEpisodes: [2] },
      { repairEpisodes: undefined },
      { episodes: [1, 3] },
      { acceptance: "" },
      { repair: "follow_up" },
      { dimensionKey: "finance" },
      {
        citations: [
          { revisionId: "old", episode: 1, quote: "老太太把红袋塞进米缸" },
        ],
      },
      {
        citations: [
          { revisionId: "beats-e1", episode: 2, quote: "老太太把红袋塞进米缸" },
        ],
      },
      {
        citations: [
          { revisionId: "beats-e1", episode: 1, quote: "原文中找不到" },
        ],
      },
      { repair: "author" },
      { proposedChange: "" },
      { followUp: "production" },
      { dimensionKey: "facts" },
    ] as Partial<WritingIssue>[]) {
      const { d, beats } = stopped();
      Object.assign(beats.review!.issues[0], change);
      expect(writingFix(d)).toBeUndefined();
      expect(options(d).options?.some((o) => o.request)).toBe(false);
    }
    for (const change of [
      { locked: true },
      { automaticRevisionDepth: 3 },
      { automaticRevisionFailed: true },
      { text: text + text },
      { authorProtected: true },
      { stale: true },
      { confirmed: true },
    ]) {
      const { d, beats } = stopped();
      Object.assign(beats, change);
      expect(writingFix(d)).toBeUndefined();
    }
  });
});

describe("分集锁与续写范围", () => {
  function series() {
    const d = draft(artifact("script", "e1", "needs_review", [fixIssue]));
    d.settings.specification = {
      ...d.settings.specification,
      medium: "short_drama",
      episodeCount: 2,
    } as typeof d.settings.specification;
    d.settings.configId = "mock";
    d.settings.modelId = "model";
    d.units.push({ ...d.units[0], key: "last", order: 2 });
    const idea = artifact("idea", "global");
    idea.revisionId = "idea";
    d.artifacts.push(idea);
    const beat = d.artifacts.find((a) => a.kind === "beats")!;
    beat.locked = true;
    return { d, beat };
  }
  it("锁定且已审的节拍只读，正文仍可修复，也可明确只写下一集", () => {
    const { d } = series();
    const result = options(d);
    expect(result.options?.[0]?.request?.action).toBe("fix");
    expect(
      result.options?.find((o) => o.request?.episode === 2)?.request
    ).toMatchObject({
      action: "write_episode",
      episode: 2,
      revisionId: "plan-global",
      version: 9,
    });
    expect(result.text).not.toContain("解锁");
  });
  it("过时、缺少证据、待审的锁定依赖不会被错当作已完成", () => {
    for (const patch of [
      { stale: true },
      { review: undefined },
      { projectionStatus: "stale" },
      { evidencePending: true },
    ]) {
      const { d, beat } = series();
      Object.assign(beat, patch);
      expect(options(d).options?.[0]?.label).toBe("打开剧本核对");
      expect(options(d).options?.some((o) => o.request?.episode === 2)).toBe(
        false
      );
    }
  });
  it("重放、局部委托、待决回执和受保护的下一集不能发起单集续写", () => {
    for (const patch of [
      { activeJob: {} },
      { runScope: {} },
      { budgetUsed: 300 },
      { jobs: [{ status: "UNKNOWN" }] },
      { status: "unknown" },
    ]) {
      const { d } = series();
      Object.assign(d, patch);
      expect(
        options(d).options?.some((o) => o.request?.episode === 2)
      ).not.toBe(true);
    }
    const { d } = series();
    d.artifacts.push({
      ...artifact("outline", "last"),
      locked: true,
      stale: true,
    });
    expect(options(d).options?.some((o) => o.request?.episode === 2)).not.toBe(
      true
    );
  });
  it("已解决两轮问题后仅给新出现的独立审读问题一次修订机会", () => {
    const { d } = series();
    const script = d.artifacts.find((a) => a.kind === "script")!;
    script.automaticRevisionDepth = 2;
    const report = script.review!;
    Object.assign(report.issues[0], {
      id: "readthrough-sound",
      dimensionKey: "character",
      priority: "P1",
      citations: [{ revisionId: script.revisionId, quote: "儿子：钱呢？" }],
    });
    Object.assign(report, {
      quality: {
        revisionId: script.revisionId,
        version: 4,
        coveredEpisodes: [1],
        nextStage: "repair_required",
        recheck: { previousIssues: "clear", protectedSettings: "clear" },
      },
      readManifest: [
        { id: script.revisionId, hash: script.contentHash, scope: "full" },
      ],
    });
    const prior = {
      ...report,
      id: "prior",
      issues: [{ ...report.issues[0], id: "old" }],
    };
    expect(canRepairReadthrough(script, report, prior)).toBe(true);
    expect(canRepairReadthrough(script, report, report)).toBe(false);
    expect(canRepairReadthrough(script, report, undefined)).toBe(false);
    expect(
      canRepairReadthrough(
        { ...script, automaticRevisionDepth: 3 },
        report,
        prior
      )
    ).toBe(false);
    expect(
      canRepairReadthrough(
        script,
        { ...report, readthroughPending: ["pictures"] },
        prior
      )
    ).toBe(false);
    expect(writingFix(d)).toBeUndefined();
  });
});

it("局部委托只允许采用范围内的当前正文，范围变化后不退回第一集", () => {
  const d = draft(vague());
  d.settings.specification = {
    ...d.settings.specification,
    medium: "short_drama",
    episodeCount: 2,
  } as typeof d.settings.specification;
  d.units.push({ ...d.units[0], key: "ending", order: 2 });
  d.artifacts.push(
    artifact("outline", "ending"),
    artifact("beats", "ending"),
    artifact("script", "ending", "needs_review", [fixIssue])
  );
  d.runScope = { planRevisionId: "plan-global", unitKeys: ["ending"] };
  expect(acceptableScript(d)?.unitKey).toBe("ending");
  expect(
    options(d).options?.find((o) => o.request?.action === "use_script")?.request
  ).toMatchObject({ episode: 2, revisionId: "script-ending" });
  d.runScope.planRevisionId = "old";
  expect(acceptableScript(d)).toBeUndefined();
  expect(options(d).options?.some((o) => !!o.request)).toBe(false);
});

it("各集进度核对本集正文版本，区分未审、审核意见、画面复核和后台任务", () => {
  const script = vague(),
    d = draft(script);
  const read = () => episodeScriptReview(d, script.unitKey, script.revisionId);
  expect(read()).toBe("issues");
  d.pictureRecheck = {
    jobId: "j",
    revisionId: script.revisionId,
    unitKey: script.unitKey,
    episode: 1,
    reviewId: script.review!.id!,
  };
  expect(read()).toBe("pictures");
  d.activeJob = {
    action: "review",
    unitKey: script.unitKey,
    artifactKind: "script",
    targetRevisionId: script.revisionId,
    pictureRecheck: true,
  } as NonNullable<WritingSnapshot["activeJob"]>;
  expect(read()).toBe("checking_pictures");
  d.activeJob = null;
  script.review!.dependenciesHash = "old";
  expect(read()).toBe("stale");
  script.review = null;
  expect(read()).toBe("unchecked");
  expect(episodeScriptReview(d, "another", "other")).toBeUndefined();
});
