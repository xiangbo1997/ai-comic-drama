import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MUSE_ASSISTANT_VIDEO_TIMEOUT_MS,
  MuseTerminalFailure,
} from "@/lib/muse2api-settings";

const mocks = vi.hoisted(() => ({
  background: [] as Promise<unknown>[],
  create: vi.fn(async (_job: unknown) => ({ id: "t1" })),
  image: vi.fn(),
  video: vi.fn(),
  task: vi.fn(),
  scene: vi.fn(),
  persist: vi.fn(),
  charge: vi.fn(),
  claim: vi.fn(),
  sceneRead: vi.fn(),
  director: vi.fn(),
  tail: vi.fn(),
  videoConfig: vi.fn(),
}));
vi.mock("@/lib/prisma", () => {
  const tx = {
    scene: { updateMany: mocks.scene },
    generationTask: { update: mocks.task },
  };
  return {
    prisma: {
      ...tx,
      user: { findUnique: async () => ({ credits: 100 }) },
      scene: {
        ...tx.scene,
        findFirst: async () => ({ id: "s1" }),
        findUnique: mocks.sceneRead,
      },
      project: { findUnique: async () => ({ style: "anime", seriesId: null }) },
      $transaction: (fn: (tx: unknown) => unknown) => fn(tx),
    },
  };
});
vi.mock("@/lib/series-memory", () => ({
  loadSeriesMemoryDigest: async () => null,
}));
vi.mock("@/lib/content-safety", () => ({
  contentSafetyMiddleware: async () => ({ safe: true }),
}));
vi.mock("@/lib/ai-config", () => ({
  getUserImageConfig: async () => ({
    protocol: "openai",
    model: "test",
    apiKey: "test",
  }),
  getUserVideoConfig: mocks.videoConfig,
  getUserLLMConfig: async () => null,
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: async () => ({
    COST_IMAGE_NORMAL: 1,
    COST_IMAGE_WITH_REF: 3,
  }),
  getVideoTierCosts: async () => ({}),
}));
vi.mock("@/services/storage", () => ({ isStorageConfigured: () => false }));
vi.mock("@/lib/credits", () => ({ chargeCredits: mocks.charge }));
vi.mock("@/services/generation", () => ({
  orchestrateImageGeneration: mocks.image,
  directVideoScene: mocks.director,
  shouldGenerateTailFrame: () => true,
  generateIntraShotTailFrame: mocks.tail,
  generateSceneVideoSegmented: mocks.video,
  normalizeCandidateCount: () => 1,
  pickRecommendedIndex: () => 0,
  scoreCandidate: async () => ({ vlmScore: null, vlmReason: null }),
  estimateVideoCost: () => 10,
  resolveFinalVideoCost: (estimated: number) => estimated,
  planVideoSegments: () => ({ segments: [{}] }),
  clampSceneDuration: () => 5,
}));
vi.mock("@/services/generation/image-request/persist", () => ({
  persistImageResult: mocks.persist,
}));
vi.mock("@/services/generation/jobs/operation", () => ({
  assertGenerationOwnership: vi.fn(),
  createGenerationJob: mocks.create,
  claimGenerationJob: mocks.claim,
}));
vi.mock("@/lib/generation-concurrency", () => ({
  runWithGenerationSlot: (_key: string, run: () => Promise<unknown>) => {
    const pending = run();
    mocks.background.push(pending);
    return pending;
  },
}));
vi.mock("@/services/video-synthesis", () => ({
  probeMediaDurationFromUrl: async () => 5,
}));
vi.mock("@/services/ai/video-capabilities", () => ({
  getVideoModelCapability: () => ({ supportsFirstLastFrame: true }),
}));

import { submitImageJob } from "@/services/generation/jobs/image";
import { submitVideoJob } from "@/services/generation/jobs/video";

const internal = {
  operationKey: "op1",
  executionRunId: "run1",
  maxCost: 10,
  disableRetries: true,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.videoConfig.mockResolvedValue({
    protocol: "runway",
    model: "test",
    apiKey: "test",
  });
  mocks.background.length = 0;
  mocks.claim.mockResolvedValue(true);
  mocks.sceneRead.mockResolvedValue(null);
  mocks.director.mockResolvedValue(null);
  mocks.scene.mockResolvedValue({ count: 1 });
  mocks.persist.mockResolvedValue([]);
  mocks.image.mockResolvedValue({
    imageUrl: "generated-image",
    strategy: "prompt_only",
    attemptCount: 1,
  });
  mocks.video.mockResolvedValue({
    videoUrl: "generated-video",
    isSelfHosted: true,
    segments: [],
  });
});

describe("confirmed generation job safety", () => {
  it.each([true, false])(
    "Muse 单镜明确终态与本地超时分别保存，均不自动重发或扣费，明确终态 %s",
    async (terminal) => {
      mocks.videoConfig.mockResolvedValueOnce({
        protocol: "muse2api",
        model: "muse-video",
        apiKey: "test",
      });
      mocks.video.mockRejectedValueOnce(
        terminal
          ? new MuseTerminalFailure("Muse 视频任务已结束（failed）。")
          : new Error("等待原任务生成超时。")
      );
      await submitVideoJob(
        "u1",
        { prompt: "转身", imageUrl: "image", projectId: "p1", sceneId: "s1" },
        { ...internal, expectedVideoUrl: null, awaitCompletion: true }
      );
      expect(mocks.video).toHaveBeenCalledOnce();
      expect(mocks.video.mock.calls[0][0].timeoutMs).toBe(
        MUSE_ASSISTANT_VIDEO_TIMEOUT_MS
      );
      const saved = mocks.task.mock.calls[0][0].data;
      expect(saved.status).toBe("FAILED");
      expect(Boolean(saved.output?.unknown)).toBe(!terminal);
      expect(mocks.charge).not.toHaveBeenCalled();
    }
  );

  it("blocks Jimeng on the legacy endpoint before creating or charging a task", async () => {
    mocks.videoConfig.mockResolvedValueOnce({
      protocol: "jimeng-cli",
      model: "seedance2.0_fast_vision",
      apiKey: "",
    });
    await expect(
      submitVideoJob("u1", { imageUrl: "image", prompt: "move" })
    ).rejects.toMatchObject({ status: 409 });
    expect(mocks.background).toHaveLength(0);
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(mocks.video).not.toHaveBeenCalled();
  });
  it("reserves the scene before returning an exclusive editor video task", async () => {
    await submitVideoJob("u1", {
      imageUrl: "image",
      projectId: "p1",
      sceneId: "s1",
      singleScene: true,
    });
    expect(mocks.scene).toHaveBeenCalledWith({
      where: { id: "s1", projectId: "p1", videoStatus: { not: "PROCESSING" } },
      data: { videoStatus: "PROCESSING" },
    });
    await Promise.all(mocks.background);
  });

  it("rejects a duplicate exclusive editor video request before spending provider credits", async () => {
    mocks.scene.mockResolvedValueOnce({ count: 0 });
    await expect(
      submitVideoJob("u1", {
        imageUrl: "image",
        projectId: "p1",
        sceneId: "s1",
        singleScene: true,
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(mocks.video).not.toHaveBeenCalled();
    expect(mocks.charge).not.toHaveBeenCalled();
  });

  it("preserves an authored video prompt after director success and supplies the authored camera", async () => {
    const authored =
      "固定机位；阿宁右手握门把，向内拉门直到全开，末段停住，左手始终持杯";
    mocks.sceneRead.mockResolvedValue({
      order: 0,
      description: "阿宁侧身站在半掩门旁",
      actionBeat: "右手拉门",
      cameraMovement: "static",
      duration: 5,
      selectedCharacterIds: [],
    });
    mocks.director.mockResolvedValue({
      actionBeat: "微微抬眼",
      cameraMovement: "orbit",
    });
    await submitVideoJob(
      "u1",
      {
        prompt: authored,
        imageUrl: "image",
        projectId: "p1",
        sceneId: "s1",
      },
      internal
    );
    await Promise.all(mocks.background);
    expect(mocks.director).toHaveBeenCalledWith(
      expect.objectContaining({
        authoredPrompt: authored,
        scene: expect.objectContaining({ cameraMovement: "static" }),
      }),
      null
    );
    expect(mocks.video).toHaveBeenCalledOnce();
    expect(mocks.video.mock.calls[0][0].prompts).toEqual([authored]);
  });

  it("does not generate an unverified director tail even when the action text matches", async () => {
    const action = "右手放下杯子";
    mocks.sceneRead.mockResolvedValue({
      order: 0,
      description: "阿宁站在桌边",
      actionBeat: action,
      cameraMovement: "static",
      duration: 5,
      selectedCharacterIds: [],
    });
    mocks.director.mockResolvedValue({
      actionBeat: action,
      cameraMovement: "static",
      variationType: "large",
      endFrameDesc: "杯子仍举在头顶，手指握着杯柄",
    });
    await submitVideoJob("u1", {
      prompt: "固定机位，" + action,
      imageUrl: "image",
      projectId: "p1",
      sceneId: "s1",
    });
    await Promise.all(mocks.background);
    expect(mocks.tail).not.toHaveBeenCalled();
    expect(mocks.video).toHaveBeenCalledOnce();
    expect(mocks.video.mock.calls[0][0].prompts[0]).toContain(action);
    expect(mocks.video.mock.calls[0][0].lastFrameImage).toBeUndefined();
  });

  it("preserves an explicitly supplied final frame", async () => {
    await submitVideoJob(
      "u1",
      {
        prompt: "放下杯子",
        imageUrl: "image",
        lastFrameImage: "approved-tail",
      },
      internal
    );
    await Promise.all(mocks.background);
    expect(mocks.tail).not.toHaveBeenCalled();
    expect(mocks.video.mock.calls[0][0].lastFrameImage).toBe("approved-tail");
  });

  it("uses persisted action and camera before director replacements when no prompt was supplied", async () => {
    mocks.sceneRead.mockResolvedValue({
      order: 0,
      description: "阿宁站在门旁",
      actionBeat: "右手拉门直到全开",
      cameraMovement: "static",
      duration: 5,
      selectedCharacterIds: [],
    });
    mocks.director.mockResolvedValue({
      actionBeat: "微微抬眼",
      cameraMovement: "orbit",
    });
    await submitVideoJob(
      "u1",
      {
        imageUrl: "image",
        projectId: "p1",
        sceneId: "s1",
      },
      internal
    );
    await Promise.all(mocks.background);
    const prompt = mocks.video.mock.calls[0][0].prompts[0];
    expect(prompt).toContain("右手拉门直到全开");
    expect(prompt).toContain("locked-off");
    expect(prompt).not.toContain("微微抬眼");
    expect(prompt).not.toContain("orbiting");
  });

  it("image transport failures leave unknown receipts without charging or retrying", async () => {
    mocks.image.mockRejectedValue(new Error("network timeout"));
    await submitImageJob("u1", { prompt: "draw" }, internal);
    await Promise.all(mocks.background);
    expect(mocks.image).toHaveBeenCalledOnce();
    expect(mocks.image.mock.calls[0][0]).toMatchObject({
      maxRetries: 1,
      disableRetries: true,
      disableAuxiliaryGeneration: true,
    });
    expect(mocks.task.mock.calls[0][0].data).toMatchObject({
      status: "FAILED",
      output: { unknown: true },
    });
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.charge).not.toHaveBeenCalled();
  });

  it("video transport failures leave unknown receipts and preserve changed user status", async () => {
    mocks.video.mockRejectedValue(new Error("upstream timeout"));
    await submitVideoJob(
      "u1",
      { prompt: "move", imageUrl: "image", projectId: "p1", sceneId: "s1" },
      { ...internal, expectedVideoUrl: null }
    );
    await Promise.all(mocks.background);
    expect(mocks.video).toHaveBeenCalledOnce();
    expect(mocks.task.mock.calls[0][0].data.output).toEqual({ unknown: true });
    expect(mocks.scene.mock.calls[1][0].where).toEqual({
      id: "s1",
      projectId: "p1",
      videoUrl: null,
    });
    expect(mocks.charge).not.toHaveBeenCalled();
  });

  it("retains a successful video in its receipt when user selection conflicts and charges once", async () => {
    mocks.scene
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await submitVideoJob(
      "u1",
      { prompt: "move", imageUrl: "image", projectId: "p1", sceneId: "s1" },
      { ...internal, expectedVideoUrl: null }
    );
    await Promise.all(mocks.background);
    expect(mocks.task.mock.calls[0][0].data).toMatchObject({
      status: "COMPLETED",
      cost: 10,
      output: {
        videoUrl: "generated-video",
        cost: 10,
        conflict: true,
        applied: false,
      },
    });
    expect(mocks.charge).toHaveBeenCalledOnce();
  });

  it("does not call a paid provider when its receipt cannot be claimed", async () => {
    mocks.claim.mockResolvedValue(false);
    await submitImageJob("u1", { prompt: "draw" }, internal);
    await submitVideoJob("u1", { prompt: "move", imageUrl: "image" }, internal);
    await Promise.all(mocks.background);
    expect(mocks.image).not.toHaveBeenCalled();
    expect(mocks.video).not.toHaveBeenCalled();
    expect(mocks.task).not.toHaveBeenCalled();
    expect(mocks.charge).not.toHaveBeenCalled();
  });
});

describe("助手 Muse 原声视频", () => {
  const config = { protocol: "muse2api", model: "muse-video", apiKey: "test" };
  const line = "快点，船要开了！";
  it("给模型的原文完整，保留整档尾音并沿用任务计费", async () => {
    mocks.videoConfig.mockResolvedValue(config);
    const prompt = "她回过头。剧本对白\n" + line;
    await submitVideoJob(
      "u1",
      {
        prompt,
        imageUrl: "image",
        projectId: "p1",
        sceneId: "s1",
        duration: 7,
      },
      { ...internal, nativeVoiceLines: [line] }
    );
    await Promise.all(mocks.background);
    expect(mocks.video).toHaveBeenCalledOnce();
    expect(mocks.video.mock.calls[0][0]).toMatchObject({
      prompts: [prompt],
      exemptFromTrim: true,
      config,
    });
    expect(mocks.charge).toHaveBeenCalledOnce();
  });
  it("净化后原句缺失则不发单，不扣费", async () => {
    mocks.videoConfig.mockResolvedValue(config);
    await expect(
      submitVideoJob(
        "u1",
        {
          prompt: "她回过头。",
          imageUrl: "image",
          projectId: "p1",
          sceneId: "s1",
          duration: 7,
        },
        { ...internal, nativeVoiceLines: [line] }
      )
    ).rejects.toThrow("原声台词");
    expect(mocks.video).not.toHaveBeenCalled();
    expect(mocks.charge).not.toHaveBeenCalled();
  });
});
it("无首帧路径只接收内部已审清单，私有道具只传给模型，不写进任务", async () => {
  mocks.videoConfig.mockResolvedValue({
    protocol: "muse2api",
    model: "muse-video",
    apiKey: "test",
  });
  const body = {
    projectId: "p1",
    sceneId: "s1",
    referenceImages: ["actor", "room", "data:image/png;base64,PRIVATE"],
    identityPrompt: "[图1] 角色 [图2] 场景 [图3] 道具",
    prompt: "转身",
  };
  const settings = {
    ...internal,
    beforeUpstream: vi.fn(),
    awaitCompletion: true,
    seriesVideo: {
      source: "references" as const,
      referenceKey: "key",
      manifest: (["character", "location", "prop"] as const).map((kind, i) => ({
        slot: i + 1,
        kind,
        id: kind,
        name: kind,
        sourceHash: kind,
      })),
    },
  };
  await expect(submitVideoJob("u1", body)).rejects.toMatchObject({
    status: 400,
  });
  await expect(
    submitVideoJob("u1", { ...body, identityPrompt: "[图1] 角色" }, settings)
  ).rejects.toMatchObject({ status: 409 });
  await submitVideoJob("u1", body, settings);
  expect(mocks.video.mock.calls[0][0]).toMatchObject({
    imageUrl: "",
    referenceImages: body.referenceImages,
    identityPrompt: body.identityPrompt,
  });
  expect(JSON.stringify(mocks.create.mock.calls[0][0])).not.toContain(
    "PRIVATE"
  );
  expect(mocks.create.mock.calls[0][0]).toMatchObject({
    data: { input: { seriesVideo: settings.seriesVideo } },
  });
  expect(settings.beforeUpstream).toHaveBeenCalled();
});
