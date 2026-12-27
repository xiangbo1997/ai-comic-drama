import { describe, expect, it } from "vitest";
import {
  qualityGuidance,
  reviewBlocked,
  reviewFields,
  type QualityReview,
} from "@/lib/video-quality";
import {
  qualityPlan,
  shotChecks,
  shotEvidenceError,
  routeQuality,
  repairShotIds,
  type ObservedShot,
} from "@/lib/video-quality-shots";
import { newVideoAudit } from "@/services/creation-video-findings";

const plan = qualityPlan({
  id: "c",
  duration: 5,
  version: 2,
  direction: { shots: [{ seconds: 2 }, { seconds: 3 }] },
  shotSources: ["s1", "s2"].map((shotId, i) => ({
    shotId,
    sceneId: "bed",
    episodeId: "e",
    segmentId: "seg",
    startMs: i ? 12000 : 10000,
    endMs: i ? 15000 : 12000,
  })),
})!;
function shots(fault?: string): ObservedShot[] {
  return ["s1", "s2"].map((shotId, i) => ({
    shotId,
    startMs: i ? 2100 : 0,
    endMs: i ? 5100 : 2100,
    stateBefore: "王秀兰站在病床右边",
    stateAfter: "单据已交到右手",
    checks: shotChecks.map(({ key }) => ({
      key,
      pass: i === 0 || fault !== key,
    })),
  }));
}
const report = {
  ...newVideoAudit({ dialogue: true, aspectRatio: "9:16" }),
  duration: 5.1,
  plan,
};
const sampled = {
  ...report,
  metrics: {
    ...report.metrics,
    decodeStatus: "passed" as const,
    visualCheck: "sampled" as const,
  },
};
const whole = reviewFields.map(({ key }) => ({ key, pass: true }));
describe("逐镜实测与返工", () => {
  it("来源时码与片内计划、实测时码互相独立，禁止缺项、重复、越界和镜号挪用", () => {
    expect(plan.shots.map((s) => s.startMs)).toEqual([0, 2000]);
    expect(shotEvidenceError(plan, shots(), 5100)).toBeNull();
    expect(shotEvidenceError(plan, undefined, 5100)).toBeTruthy();
    for (const patch of [
      { shotId: "s1" },
      { endMs: 5101 },
      { startMs: 0 },
      { stateAfter: " " },
      { checks: shots()[0].checks.slice(1) },
    ]) {
      const rows = shots();
      Object.assign(rows[1], patch);
      expect(shotEvidenceError(plan, rows, 5100)).toBeTruthy();
    }
  });
  it("未解码或帧分析未完成均不能通过", () => {
    expect(reviewBlocked(report)).toBe(true);
    expect(
      reviewBlocked({
        ...report,
        metrics: { ...report.metrics, decodeStatus: "passed" },
      })
    ).toBe(true);
  });
  it("人工未核时不重拍，声音独错保留画面，局部画面错误只定位该镜", () => {
    const review = {
      report: sampled,
      status: "completed",
      kind: "candidate",
    } as unknown as QualityReview;
    expect(routeQuality(review)).toBe("pending");
    for (const key of ["dialogue", "speaker", "sound", "lipSync"]) {
      review.decision = {
        shots: shots(key),
        checks: whole,
        note: "串角",
        atMs: 3000,
        score: 90,
        approved: false,
        decidedAt: "now",
      };
      expect(routeQuality(review)).toBe("dub");
      expect(qualityGuidance(review)).toBe("");
    }
    review.decision!.shots = shots("hands");
    expect(routeQuality(review)).toBe("split");
    expect(qualityGuidance(review)).toBe("");
  });
  it("单镜手部错误复用原卡修复，未检测到的级别不作通过判断", () => {
    const review = {
      report: { ...sampled, plan: { ...plan, shots: plan.shots.slice(1) } },
      status: "completed",
      kind: "candidate",
      decision: {
        shots: [{ ...shots("hands")[1], startMs: 0 }],
        checks: whole,
        note: "手指错位",
        atMs: 3000,
        score: 85,
        approved: false,
        decidedAt: "now",
      },
    } as unknown as QualityReview;
    expect(routeQuality(review)).toBe("repair");
    expect(qualityGuidance(review)).toContain("手部");
    expect(qualityGuidance(review)).toContain("0.00");
  });
});

it("人工逐镜通过仍须解码和采样，缺少判断及镜头时码缺口须补证", () => {
  const review = {
    status: "completed",
    report: sampled,
    decision: { shots: shots(), checks: whole, atMs: 2300, approved: true },
  } as unknown as QualityReview;
  expect(routeQuality(review)).toBe("pass");
  expect(qualityGuidance(review)).toBe("");
  expect(routeQuality({ ...review, report })).toBe("pending");
  const rows = shots();
  rows[1].startMs++;
  expect(shotEvidenceError(plan, rows, 5100)).toBeTruthy();
  rows[1].startMs--;
  rows[1].checks[0].pass = undefined as unknown as boolean;
  expect(shotEvidenceError(plan, rows, 5100)).toBeTruthy();
  expect(
    routeQuality({ ...review, decision: { ...review.decision!, shots: rows } })
  ).toBe("pending");
});
it("多镜只回传有视觉问题的镜号，七项、逐镜与技术检测合并判定", () => {
  const review = {
    status: "completed",
    report: sampled,
    decision: {
      shots: shots("hands"),
      checks: whole.map((c) => ({ ...c, pass: c.key !== "sound" })),
      atMs: 3000,
      approved: false,
    },
  } as unknown as QualityReview;
  expect(routeQuality(review)).toBe("split");
  expect(repairShotIds(review)).toEqual(["s2"]);
  expect(qualityGuidance(review)).toBe("");
  // 整体否决与第二镜同一手部问题，证据播放头仍在第一镜，不能连带重拍。
  review.decision!.atMs = 500;
  review.decision!.checks = whole.map((c) => ({
    ...c,
    pass: c.key !== "action",
  }));
  expect(repairShotIds(review)).toEqual(["s2"]);
  review.decision!.checks = whole;
  review.decision!.shots = shots("speaker");
  expect(routeQuality(review)).toBe("dub");
  expect(repairShotIds(review)).toEqual([]);
  review.report = {
    ...sampled,
    findings: [
      {
        code: "BLACK",
        severity: "P1",
        startMs: 20,
        endMs: 1700,
        description: "黑屏",
        suggestion: "重拍",
        needsRegeneration: true,
      },
    ],
  };
  expect(routeQuality(review)).toBe("split");
  expect(repairShotIds(review)).toEqual(["s1"]);
  expect(qualityGuidance(review)).toBe("");
  expect(qualityGuidance({ ...review, decision: null })).toBe("");
});
it("缺音技术阻断保留画面，非声音技术警告不触发重拍", () => {
  const review = {
    status: "completed",
    report: {
      ...sampled,
      issues: ["缺音"],
      findings: [
        {
          code: "MISSING_AUDIO",
          severity: "P1",
          startMs: 0,
          endMs: 5100,
          description: "缺音",
          suggestion: "后配",
          needsRegeneration: false,
        },
      ],
    },
    decision: { shots: shots(), checks: whole, atMs: 3000, approved: false },
  } as unknown as QualityReview;
  expect(routeQuality(review)).toBe("dub");
  expect(qualityGuidance(review)).toBe("");
});
