import { expect, it, vi } from "vitest";
import {
  contextTrimEnabled,
  measureWritingPayload,
  trimWritingPayload,
} from "@/services/screenplay/prompt-context";
import {
  formatWritingArtifact,
  preflightWritingGeneration,
} from "@/services/screenplay/generation";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingGenerationContext,
  WritingIssue,
} from "@/lib/screenplay/types";
import { writingStoryRequirements } from "@/lib/screenplay/story-requirements";

vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const outline = {
  title: "拿回钥匙",
  unitKey: "e1",
  cause: "钥匙被拿走",
  action: "她当面要回",
  result: "钥匙回到手里",
  opening: "门锁着",
  hook: "门开了",
  characterIds: ["c1"],
  props: ["钥匙"],
  eventIds: ["ev1"],
  events: [
    {
      id: "ev1",
      actorId: "c1",
      action: "伸手要钥匙",
      object: "钥匙",
      outcome: "拿回钥匙",
      unitKey: "e1",
      characterIds: ["c1"],
      props: ["钥匙"],
      evidence: "",
    },
  ],
  facts: [],
};
const line = "钥匙，我拿回来了。";
const beats = {
  title: "拿回钥匙",
  unitKey: "e1",
  estimatedSeconds: 60,
  beats: [
    {
      id: "b1",
      eventIds: ["ev1"],
      characterIds: ["c1"],
      location: "门口",
      durationSec: 60,
      action: "她把钥匙攥在手里",
      change: "从忍让到开口",
      dialogueIntent: "说明钥匙是她的",
      props: ["钥匙"],
    },
  ],
};
const artifact = (
  kind: WritingArtifactSnapshot["kind"],
  content: Record<string, unknown>,
  text: string
): WritingArtifactSnapshot => ({
  id: kind,
  kind,
  unitKey: "e1",
  revisionId: kind + "-r1",
  version: 1,
  content,
  text,
  contentHash: kind + "-hash",
  dependenciesHash: "d",
  locked: false,
  stale: false,
  confirmed: false,
  projectionStatus: "current",
  review: null,
});
const issue = (n: number): WritingIssue => ({
  id: "QC-" + n,
  status: "FIX_REQUIRED",
  repair: "automatic",
  dimensionKey: "causality",
  priority: "P1",
  severity: "warning",
  location: "第1集",
  message: "问题" + n,
  evidence: "她把钥匙攥在手里",
  citations: [{ revisionId: "beats-r1", quote: "她把钥匙攥在手里" }],
  proposedChange: "改法" + n,
  acceptance: "验收" + n,
});

function revising(): WritingGenerationContext {
  const target = artifact(
    "beats",
    beats,
    formatWritingArtifact("beats", beats)
  );
  const settings = {
    ...defaultWritingSettings(),
    requirements: "母亲要回钥匙",
    requirementsFormat: 2 as const,
    mustKeep: "钥匙由她亲手拿回",
    avoid: "不要出现打人",
    minimize: "少用旁白",
    expression: "生活化对白",
    configId: "config-secret",
    modelId: "model-x",
    storyBrief: { coreConflict: "钥匙归谁", endingDirection: "母女和解" },
    specification: {
      medium: "short_drama" as const,
      episodeCount: 1,
      targetEpisodeSeconds: 60,
    },
  };
  const review = {
    id: "review-1",
    status: "needs_review" as const,
    contentHash: target.contentHash,
    dependenciesHash: "d",
    createdAt: "2026-12-31",
    model: "review-model",
    readManifest: [
      { id: "beats-r1", hash: "beats-hash", scope: "full" as const },
    ],
    summary: "动机需要补足",
    dimensions: [
      {
        key: "dialogue",
        label: "对白",
        status: "PASS" as const,
        score: 90,
        reason: "生活化",
        evidence: [line],
      },
    ],
    issues: [issue(1), issue(2), issue(3)],
  };
  return {
    settings,
    storyRequirements: writingStoryRequirements("钥匙", settings),
    directorGuidance: { instruction: "儿子是被外债逼的", advice: "" },
    action: "revise",
    artifactKind: "beats",
    unitKey: "e1",
    unit: {
      id: "e1",
      key: "e1",
      order: 1,
      title: "拿回钥匙",
      unitType: "episode",
      parentKey: null,
      summary: "",
    },
    units: [],
    artifacts: [
      artifact("outline", outline, formatWritingArtifact("outline", outline)),
      target,
    ],
    author: null,
    referenceExcerpts: [],
    target,
    review,
  };
}
const read = (ctx: WritingGenerationContext) =>
  JSON.parse(preflightWritingGeneration(ctx).built.serialized);
const occurrences = (value: unknown, text: string) =>
  JSON.stringify(value).split(text).length - 1;

it("A-161 默认关闭，关闭时发送内容不变", () => {
  vi.stubEnv("SCREENPLAY_CONTEXT_TRIM", "");
  expect(contextTrimEnabled()).toBe(false);
  const built = preflightWritingGeneration(revising()).built;
  expect(built.serialized).toBe(JSON.stringify(built.payload));
  vi.stubEnv("SCREENPLAY_CONTEXT_TRIM", "1");
  expect(contextTrimEnabled()).toBe(true);
  expect(
    preflightWritingGeneration(revising()).built.serialized.length
  ).toBeLessThan(built.serialized.length);
  vi.unstubAllEnvs();
});

it("A-146 上游能还原时只发结构版，还原不出时两份都发，当前稿保留两份", () => {
  const ctx = { ...revising(), trimContext: true };
  const [upstream, target] = read(ctx).artifacts;
  const by = (kind: string) =>
    [upstream, target].find((a: { kind: string }) => a.kind === kind);
  expect(by("outline").text).toBeUndefined();
  expect(by("outline").content).toEqual(outline);
  expect(by("beats").text).toBe(ctx.target!.text);
  expect(by("beats").content).toEqual(beats);

  const legacy = { ...ctx, artifacts: [...ctx.artifacts] };
  legacy.artifacts[0] = artifact("outline", outline, "作者手写的大纲说明");
  expect(
    read(legacy).artifacts.find((a: { kind: string }) => a.kind === "outline")
  ).toMatchObject({ text: "作者手写的大纲说明", content: outline });
});

it("A-147 每条意见只发一次，问题、原句、改法、验收和已通过的台词都在", () => {
  const payload = read({ ...revising(), trimContext: true });
  expect(payload.previousReview.issues).toEqual([]);
  expect(payload.previousReview.dimensions[0].evidence).toEqual([line]);
  expect(payload.revisionIssues).toHaveLength(3);
  for (const n of [1, 2, 3]) {
    expect(payload.revisionIssues[n - 1]).toMatchObject({
      number: n,
      message: "问题" + n,
      matched: ["她把钥匙攥在手里"],
      proposedChange: "改法" + n,
      acceptance: "验收" + n,
    });
    expect(occurrences(payload, "问题" + n)).toBe(1);
  }
  expect(occurrences(payload.revisionIssues, "她把钥匙攥在手里")).toBe(3);
});

it("A-148 作者的硬性要求、结局方向和选择原样保留，记录信息不发", () => {
  const ctx = { ...revising(), trimContext: true };
  const payload = read(ctx);
  expect(payload.storyRequirements).toEqual(
    JSON.parse(JSON.stringify(ctx.storyRequirements))
  );
  expect(payload.directorGuidance).toEqual(ctx.directorGuidance);
  expect(payload.settings.requirements).toBe("母亲要回钥匙");
  for (const key of ["mustKeep", "avoid", "configId", "modelId"])
    expect(payload.settings).not.toHaveProperty(key);
  expect(payload.previousReview).not.toHaveProperty("readManifest");
  expect(payload.previousReview).not.toHaveProperty("model");
  // 版本编号仍在，引文靠它定位。
  expect(payload.targetRevisionId).toBe("beats-r1");
  expect(payload.artifacts.map((a: { id: string }) => a.id).sort()).toEqual([
    "beats-r1",
    "outline-r1",
  ]);
  expect(JSON.stringify(payload)).not.toContain("beats-hash");
});

it("设置和需求不一致时两份都发，其他稿件的引文保留出处", () => {
  const trimmed = trimWritingPayload(
    {
      targetRevisionId: "beats-r1",
      settings: { mustKeep: "新要求" },
      storyRequirements: { mustKeep: "旧要求" },
      revisionIssues: [
        {
          ...issue(1),
          matched: ["她把钥匙攥在手里"],
          citations: [
            ...issue(1).citations!,
            { revisionId: "outline-r1", quote: "当面要回" },
          ],
        },
      ],
    },
    formatWritingArtifact
  );
  expect(trimmed.settings).toEqual({ mustKeep: "新要求" });
  expect(trimmed.revisionIssues[0].citations).toEqual([
    { revisionId: "outline-r1", quote: "当面要回" },
  ]);
});

it("A-150 精简不影响引文来源和阅读清单，也不改动原资料", () => {
  const ctx = revising();
  const before = JSON.stringify(ctx);
  const full = preflightWritingGeneration({ ...ctx, trimContext: false }).built;
  const short = preflightWritingGeneration({ ...ctx, trimContext: true }).built;
  expect(short.evidenceSources).toEqual(full.evidenceSources);
  expect(short.readManifest).toEqual(full.readManifest);
  expect(JSON.stringify(ctx)).toBe(before);
});

it("长度统计只有数字，不含作品内容", () => {
  const sizes = measureWritingPayload(
    preflightWritingGeneration(revising()).built.payload
  );
  expect(sizes["artifacts.beats"]).toBeGreaterThan(0);
  expect(JSON.stringify(sizes)).not.toContain("钥匙");
  expect(Object.values(sizes).every(Number.isFinite)).toBe(true);
});
