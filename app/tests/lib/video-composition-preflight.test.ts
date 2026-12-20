import { describe, expect, it } from "vitest";
import {
  buildVideoCompositionPreflight,
  type VideoCompositionPreflightInput,
} from "@/lib/video-composition-preflight";

const base = (): VideoCompositionPreflightInput => ({
  manifestRevision: 4,
  manifestHash: "a".repeat(64),
  boardVersion: 3,
  storyboardVersion: 2,
  timelineVersion: 4,
  cards: [
    {
      id: "shot-1",
      title: "开场",
      version: 1,
      prompt: "@奶奶走进客厅",
      references: 1,
      hasPredecessor: false,
      inputIssues: [],
      modelIssue: null,
      capabilityIssue: null,
      estimatedCredits: 15,
      generation: null,
    },
  ],
});

describe("buildVideoCompositionPreflight", () => {
  it("returns a stable manifest hash and ready summary for a valid card", () => {
    const first = buildVideoCompositionPreflight(base());
    const second = buildVideoCompositionPreflight(base());

    expect(first.status).toBe("ready");
    expect(first.blockers).toEqual([]);
    expect(first.summary).toEqual({
      shots: 1,
      ready: 1,
      completed: 0,
      unknown: 0,
      stale: 0,
      estimatedCredits: 15,
    });
    expect(first.manifestRevision).toBe(4);
    expect(first.manifestHash).toBe("a".repeat(64));
    expect(first.estimatedCreditsByShot).toEqual({ "shot-1": 15 });
    expect(first.manifestHash).toBe(second.manifestHash);
  });

  it("keeps blockers attached to the affected shot", () => {
    const input = base();
    input.cards[0] = {
      ...input.cards[0],
      prompt: "",
      references: 0,
      modelIssue: "请先配置视频模型",
      estimatedCredits: null,
      inputIssues: ["参考素材尚未通过用途审核"],
    };

    const result = buildVideoCompositionPreflight(input);

    expect(result.status).toBe("blocked");
    expect(result.summary.ready).toBe(0);
    expect(result.summary.estimatedCredits).toBeNull();
    expect(result.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "PROMPT_MISSING", shotId: "shot-1" }),
        expect.objectContaining({
          code: "REFERENCES_MISSING",
          shotId: "shot-1",
        }),
        expect.objectContaining({
          code: "MODEL_MISSING",
          shotId: "shot-1",
        }),
        expect.objectContaining({
          code: "REFERENCE_INVALID",
          shotId: "shot-1",
        }),
      ])
    );
  });

  it("marks unknown, stale and processing generations without hiding blockers", () => {
    const input = base();
    input.cards = [
      {
        ...input.cards[0],
        id: "unknown",
        generation: { status: "UNKNOWN", cardVersion: 1 },
      },
      {
        ...input.cards[0],
        id: "stale",
        generation: { status: "COMPLETED", cardVersion: 0 },
      },
      {
        ...input.cards[0],
        id: "processing",
        generation: { status: "PROCESSING", cardVersion: 1 },
      },
    ];

    const result = buildVideoCompositionPreflight(input);

    expect(result.status).toBe("unknown");
    expect(result.summary).toMatchObject({
      shots: 3,
      ready: 0,
      completed: 0,
      unknown: 1,
      stale: 1,
    });
    expect(result.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "UNKNOWN_TASK", shotId: "unknown" }),
        expect.objectContaining({ code: "STALE_RESULT", shotId: "stale" }),
        expect.objectContaining({
          code: "GENERATION_IN_PROGRESS",
          shotId: "processing",
        }),
      ])
    );
  });
});
