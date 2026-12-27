import { vi, it, expect, afterEach } from "vitest";
import { auditConfig, reviewCandidate } from "@/services/director-audit";
import { visionChat } from "@/services/ai/vision-chat";
import { machineAction } from "@/lib/director-automation";
import { newVideoAudit } from "@/services/creation-video-findings";
import { pilot } from "../fixtures/muse-performance";
import type { QualityReview } from "@/lib/video-quality";
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({
    model: "vision",
    protocol: "openai",
    baseUrl: "https://unused.example",
  }),
}));
vi.mock("@/services/ai/vision-chat", () => ({
  supportsVisionChat: () => true,
  visionChat: vi.fn(),
}));
vi.mock("@/services/assets/private-media", () => ({
  readPrivateAssetImage: async () => Buffer.from("reference"),
}));
vi.mock("@/services/video-board-generation", () => ({
  readVideoBoardResult: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
it("核对定妆图、起始画面与采样时刻，未授权的历史任务不能调用模型", async () => {
  vi.stubEnv("DIRECTOR_AUDIT", "1");
  const verdict = {
    identity: true,
    people: true,
    room: true,
    costume: true,
    props: true,
    action: true,
    continuity: true,
    lipSync: true,
    atMs: 0,
    note: "起始状态一致",
  };
  vi.mocked(visionChat).mockResolvedValue(JSON.stringify(verdict));
  const ref = { outputKey: "test", outputHash: "hash", mimeType: "image/jpeg" };
  const result = {
    userId: "owner",
    projectId: "project",
    snapshot: {
      card: pilot().cards[1],
      resolved: [ref],
      attachments: [{ name: "人物" }],
      startFrame: ref,
    },
  } as unknown as Parameters<typeof reviewCandidate>[0];
  const check = () =>
    reviewCandidate(
      result,
      "unused",
      new Map([
        [0, Buffer.from("frame")],
        [4800, Buffer.from("end")],
      ]),
      vi.fn(),
      false,
      false
    );
  expect((await check()).status).toBe("not_run");
  expect(visionChat).not.toHaveBeenCalled();
  result.snapshot.directorAudit = (await auditConfig("owner"))!.hash;
  const review = await check();
  expect(vi.mocked(visionChat).mock.calls[0][0].images).toHaveLength(4);
  expect(review.status).toBe("passed");
  const report = newVideoAudit({ aspectRatio: "9:16", dialogue: false });
  report.duration = 5;
  report.metrics.visualCheck = "sampled";
  report.metrics.decodeStatus = "passed";
  const q = {
    status: "completed",
    decision: null,
    report: {
      ...report,
      directorReview: review,
      sampledAtMs: [0],
      plan: { shots: [{}] },
    },
  } as unknown as QualityReview;
  expect(machineAction(q)?.kind).toBe("approve");
  const previous = review.checks!;
  review.checks = {
    ...previous,
    action: undefined,
  } as unknown as typeof previous;
  expect(machineAction(q)).toBeUndefined();
  review.checks = previous;
  const audio = await reviewCandidate(
    result,
    "unused",
    new Map([
      [0, Buffer.from("frame")],
      [400, Buffer.from("end")],
    ]),
    vi.fn(),
    false,
    true
  );
  expect(audio.status).toBe("uncertain");
  review.speech = "different";
  expect(machineAction(q)).toBeUndefined();
  review.checks!.identity = false;
  review.status = "failed";
  expect(machineAction(q)?.kind).toBe("repair");
  q.decision = { approved: false } as QualityReview["decision"];
  expect(machineAction(q)).toBeUndefined();
});
