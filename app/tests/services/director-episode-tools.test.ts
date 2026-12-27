import { it, vi, expect, beforeEach } from "vitest";
import { prepareEpisode } from "@/services/director-episode-tools";
import {
  parseDirectorDecision,
  productionIntent,
} from "@/services/creation-director-decision";
const services = vi.hoisted(() => ({
  find: vi.fn(),
  write: vi.fn(),
  quote: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    writingArtifact: {
      findFirst: async () => ({ currentRevisionId: "script" }),
    },
    timedStoryboardRevision: { findFirst: services.find },
  },
}));
vi.mock("@/services/creation-conversation-production", () => ({
  performCreationCommand: services.write,
}));
vi.mock("@/services/creation-episode-video", () => ({
  directEpisodeVideo: services.quote,
}));
vi.mock("@/lib/timed-storyboard", () => ({
  timedDocumentSchema: { parse: (doc: unknown) => doc },
}));
const input = {
  userId: "owner",
  run: {
    workflow: "screenplay",
    writingVersion: 4,
    writingWorkspaceId: "work",
    brief: { episodeCount: 1 },
  },
  requestId: "req",
  intent: {
    command: "video",
    episode: 1,
    wholeEpisode: true,
    prepareStoryboard: true,
  },
  progress: vi.fn(),
  request: { message: "按终审稿直接做成第一集，缺的镜头你安排" },
} as unknown as Parameters<typeof prepareEpisode>[0];
beforeEach(() => {
  vi.resetAllMocks();
  services.quote.mockResolvedValue({ text: "待确认上限" });
});
it("先读正文、补分镜，查到正确版本才继续到核价", async () => {
  services.write.mockResolvedValue({
    text: "已保存分镜",
    href: "/storyboards",
  });
  services.find.mockResolvedValueOnce(null).mockResolvedValueOnce({
    document: {
      screenplay: { revisionId: "script" },
      boards: [{ episodeId: "1", scenes: [{ segments: [{}] }] }],
    },
  });
  expect((await prepareEpisode(input)).text).toBe("已保存分镜\n待确认上限");
  expect(services.write).toHaveBeenCalledWith(
    "owner",
    input.run,
    { command: "storyboard", episode: 1 },
    "req",
    expect.objectContaining({ clipSec: 10, sourceId: "script" })
  );
  expect(services.quote).toHaveBeenCalledTimes(1);
});
it("未取得保存证据不能推进，作者只要求核价或已有报价不能新建分镜", async () => {
  services.find.mockResolvedValue(null);
  services.write.mockResolvedValue({ text: "请先审核" });
  expect((await prepareEpisode(input)).text).toBe("请先审核");
  expect(services.quote).not.toHaveBeenCalled();
  for (const update of [
    { prepareStoryboard: undefined },
    { episodeVideoHash: "hash" },
    { budget: 0 },
    { previewOnly: true as const },
    { wholeEpisode: undefined },
  ])
    await prepareEpisode({ ...input, intent: { ...input.intent, ...update } });
  expect(services.write).toHaveBeenCalledTimes(1);
});
it("低置信度不能扩大成自动设计分镜", () => {
  for (const confidence of [0.8, 0.99]) {
    const decision = parseDirectorDecision(
      JSON.stringify({
        intent: "video",
        episode: 1,
        confidence,
        wholeEpisode: true,
        prepareStoryboard: true,
      }),
      input.request.message
    );
    expect(
      "confidence" in decision && productionIntent(decision)?.prepareStoryboard
    ).toBe(confidence > 0.9 ? true : undefined);
  }
});
