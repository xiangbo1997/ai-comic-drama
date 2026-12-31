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
