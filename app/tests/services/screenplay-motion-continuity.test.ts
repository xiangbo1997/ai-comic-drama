import { expect, it, vi } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import type { WritingGenerationContext } from "@/lib/screenplay/types";
import { preflightWritingGeneration } from "@/services/screenplay/generation";

vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

function context(
  action: WritingGenerationContext["action"] = "script"
): WritingGenerationContext {
  const settings = defaultWritingSettings();
  settings.requirements = "她摔碎杯子后退到门口，下一场仍保留碎片。";
  settings.technique = "motion_comic";
  return {
    settings,
    action,
    artifactKind: "script",
    unitKey: "e1",
    unit: null,
    artifacts: [],
    units: [],
    author: null,
    referenceExcerpts: [],
    builtinSkills: [],
    target: {
      id: "script-e1",
      kind: "script",
      unitKey: "e1",
      revisionId: "script-e1-v1",
      version: 1,
      content: { text: "△杯子摔碎。她退到门口。" },
      text: "△杯子摔碎。她退到门口。",
      contentHash: "content-v1",
      dependenciesHash: "dependencies-v1",
      locked: false,
      stale: false,
      confirmed: false,
      projectionStatus: "current",
      review: null,
    },
    review: null,
  };
}

it.each(["script", "revise", "polish"] as const)(
  "漫剧 %s 的实际请求包含空间、出入场和不可无故恢复的约束",
  (action) => {
    const { system } = preflightWritingGeneration(context(action));
    expect(system).toContain("同场先交代入口、相对位置与视线");
    expect(system).toContain("不因切镜默认离场");
    expect(system).toContain("破损和环境变化在后续镜头累积");
    expect(system).toContain("恢复须有修复动作或明确时间依据");
    expect(system).toContain("不逐镜机械重复进出");
    expect(system).not.toContain("每个15秒分镜台词6—10句");
  }
);

it("漫剧审核要求引用当前前后段证据检查状态倒退", () => {
  const { system } = preflightWritingGeneration(context("review"));
  expect(system).toContain("引用具体前后段");
  expect(system).toContain("无故消失、相对位置或破损状态倒退");
  expect(system).toContain("无依据恢复属于当前稿的问题");
});

it.each(["parse", "live_drama", "film", "spoken_ad"] as const)(
  "%s 不注入漫剧新增连戏策略",
  (mode) => {
    const ctx = context(mode === "parse" ? "parse" : "script");
    if (mode === "live_drama") ctx.settings.technique = mode;
    if (mode === "film" || mode === "spoken_ad") {
      ctx.settings = defaultWritingSettings(mode);
      ctx.settings.requirements = "沿用已确认的场景事实。";
      ctx.settings.technique = "motion_comic";
    }
    const { system } = preflightWritingGeneration(ctx);
    expect(system).not.toContain("同场先交代入口、相对位置与视线");
    expect(system).not.toContain("破损和环境变化在后续镜头累积");
    expect(system).not.toContain("无故消失、相对位置或破损状态倒退");
  }
);
