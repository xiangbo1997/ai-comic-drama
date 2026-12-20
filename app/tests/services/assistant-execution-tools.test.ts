import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  project: vi.fn(),
  scene: vi.fn(),
  room: vi.fn(),
  configRow: vi.fn(),
  find: vi.fn(),
  task: vi.fn(),
  image: vi.fn(),
  video: vi.fn(),
  llm: vi.fn(),
  submitImage: vi.fn(),
  submitVideo: vi.fn(),
  location: vi.fn(),
  review: vi.fn(),
  videoPrompt: vi.fn(() => "video-prompt"),
  props: vi.fn(),
  assetMedia: vi.fn(),
  readBytes: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: mocks.project },
    scene: { findFirst: mocks.scene },
    projectLocation: { findFirst: mocks.room },
    userAIConfig: { findFirst: mocks.configRow },
    generationTask: { findFirst: mocks.find, findUnique: mocks.task },
  },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserImageConfig: mocks.image,
  getUserVideoConfig: mocks.video,
  getUserLLMConfig: mocks.llm,
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: async () => ({
    COST_IMAGE_NORMAL: 1,
    COST_IMAGE_WITH_REF: 3,
    COST_LOCATION_PLATE: 1,
  }),
  getVideoTierCosts: async () => ({ 5: 10, 10: 20, 15: 30 }),
}));
vi.mock("@/services/generation/jobs/image", () => ({
  submitImageJob: mocks.submitImage,
}));
vi.mock("@/services/generation/jobs/video", () => ({
  submitVideoJob: mocks.submitVideo,
}));
vi.mock("@/services/generation/jobs/operation", () => ({
  createGenerationJob: vi.fn(),
  claimGenerationJob: vi.fn(),
}));
vi.mock("@/services/assistant-execution/tool-locations", () => ({
  executeLocationTool: mocks.location,
}));
vi.mock("@/services/assistant-execution/tool-review", () => ({
  executeReviewTool: mocks.review,
}));
vi.mock("@/services/assistant-execution/series-props", () => ({
  seriesPropReferences: mocks.props,
}));
vi.mock("@/services/assets/store", () => ({
  requireAssetMedia: mocks.assetMedia,
}));
vi.mock("@/services/assets/private-media", () => ({
  readPrivateAssetImage: mocks.readBytes,
}));
vi.mock(
  "@/services/generation",
  () => import("@/services/generation/video-segmenter")
);
vi.mock("@/services/agents/vision-reviewer", () => ({
  supportsVisionReview: () => true,
}));
vi.mock("@/lib/prompts", () => ({
  buildVideoScenePrompt: mocks.videoPrompt,
}));
import {
  describeAssistantCapabilities,
  executeAssistantAction,
  reconcileAssistantAction,
} from "@/services/assistant-execution/tools";
import type { AssistantActionInput } from "@/services/assistant-execution/tool-types";
const input: AssistantActionInput = {
  userId: "u1",
  projectId: "p1",
  runId: "run1",
  operationKey: "op1",
  kind: "image",
  targetId: "s1",
  maxCost: 3,
  options: {},
};
const task = (output: Record<string, unknown>, status = "COMPLETED") => ({
  id: "t1",
  status,
  cost: 3,
  projectId: "p1",
  input: { userId: "u1", executionRunId: "run1", operationKey: "op1" },
  output,
});
const scene = () => ({
  project: { generationParams: null },
  id: "s1",
  description: "两人交谈",
  duration: 3,
  imageUrl: null,
  videoUrl: null,
  videoLinkNext: false,
  sceneCharacters: [
    { character: { canonicalImageUrl: "character-ref", referenceImages: [] } },
  ],
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.project.mockResolvedValue({
    id: "p1",
    style: "anime",
    aspectRatio: "9:16",
    scenes: [{ id: "s1", duration: 3 }],
  });
  mocks.scene.mockResolvedValue(scene());
  mocks.configRow.mockResolvedValue({ id: "c1" });
  mocks.find.mockResolvedValue(null);
  mocks.task.mockResolvedValue(task({ imageUrl: "generated", cost: 3 }));
  mocks.image.mockResolvedValue({
    apiKey: "private-image-key",
    model: "image-model",
    protocol: "openai",
  });
  mocks.video.mockResolvedValue({
    apiKey: "private-video-key",
    model: "video-model",
    protocol: "openai",
  });
  mocks.llm.mockResolvedValue({
    apiKey: "private-llm-key",
    model: "gpt-vision",
    protocol: "openai",
  });
  mocks.submitImage.mockResolvedValue({ taskId: "t1", cost: 3 });
  mocks.submitVideo.mockResolvedValue({ taskId: "t1", cost: 10 });
  mocks.props.mockResolvedValue([]);
  mocks.assetMedia.mockResolvedValue(null);
  mocks.readBytes.mockResolvedValue(Buffer.from(""));
});
describe("server assistant generation adapters", () => {
  it("自动视频入口传递真实声源和景别，不再漏掉口型控制", async () => {
    mocks.scene.mockResolvedValue({
      ...scene(),
      imageUrl: "first",
      dialogue: "OS: 别开门",
      shotType: "近景",
    });
    mocks.task.mockResolvedValue(task({ videoUrl: "video", cost: 10 }));
    await executeAssistantAction({ ...input, kind: "video", maxCost: 10 });
    expect(mocks.videoPrompt).toHaveBeenCalledWith(
      expect.objectContaining({ dialogue: "OS: 别开门", shotType: "近景" })
    );
  });
  it("submits exactly one image through the shared job with server budget and CAS", async () => {
    const result = await executeAssistantAction(input);
    expect(mocks.submitImage).toHaveBeenCalledOnce();
    expect(mocks.submitImage.mock.calls[0]).toMatchObject([
      "u1",
      {
        sceneId: "s1",
        count: 1,
        referenceImages: ["character-ref"],
        iterate: false,
      },
      {
        operationKey: "op1",
        executionRunId: "run1",
        maxCost: 3,
        disableRetries: true,
        expectedSceneImageUrl: null,
      },
    ]);
    expect(result.actualCost).toBe(3);
  });
  it("skips existing assets without starting another paid job", async () => {
    mocks.scene.mockResolvedValue({
      ...scene(),
      imageUrl: "existing",
      videoUrl: "existing-video",
    });
    expect((await executeAssistantAction(input)).actualCost).toBe(0);
    expect(
      (await executeAssistantAction({ ...input, kind: "video" })).actualCost
    ).toBe(0);
    expect(mocks.submitImage).not.toHaveBeenCalled();
    expect(mocks.submitVideo).not.toHaveBeenCalled();
  });
  it("repair uses the current image as base and only an owned-project anchor", async () => {
    mocks.scene
      .mockResolvedValueOnce({ ...scene(), imageUrl: "old-image" })
      .mockResolvedValueOnce({ imageUrl: "anchor-image" });
    await executeAssistantAction({
      ...input,
      kind: "repair",
      note: "服装保持一致",
      anchorSceneId: "prev",
    });
    expect(mocks.scene.mock.calls[1][0].where).toEqual({
      id: "prev",
      projectId: "p1",
    });
    expect(mocks.submitImage.mock.calls[0]).toMatchObject([
      "u1",
      {
        iterate: true,
        referenceImages: ["old-image"],
        iterationAnchorUrl: "anchor-image",
      },
      { expectedSceneImageUrl: "old-image" },
    ]);
  });
  it("series repair preserves the approved scene and named prop references within model capacity", async () => {
    const seriesScene = {
      ...scene(),
      imageUrl: "original",
      description: "镜头里手持回单核对金额",
      locationKey: "客厅",
      sceneCharacters: [],
      project: {
        generationParams: { creationRunId: "cid", assetIds: ["prop"] },
        inputText: "",
      },
    };
    mocks.scene.mockImplementation(async ({ where }) =>
      where.id === "prev" ? { imageUrl: "anchor" } : seriesScene
    );
    mocks.room.mockResolvedValue({ id: "room", imageUrl: "plate" });
    mocks.find.mockImplementation(async ({ where }) => {
      if (where.id === "run1") return { input: { requestId: "series:p:1" } };
      if (where.id === "p")
        return {
          output: {
            episodes: [{ projectId: "p1", executionId: "run1" }],
            cast: [],
            propIds: ["prop"],
          },
        };
      return null;
    });
    mocks.props.mockResolvedValue([
      {
        assetId: "prop",
        name: "回单",
        revisionId: "rev",
        variantId: "variant",
        mediaId: "media",
        contentHash: "hash",
      },
    ]);
    mocks.assetMedia.mockResolvedValue({
      mimeType: "image/png",
      objectKey: "key",
      contentHash: "hash",
      variantId: "variant",
      variant: {
        assetId: "prop",
        revisionId: "rev",
        selectedMediaId: "media",
        revision: { asset: { currentRevisionId: "rev" } },
      },
    });
    mocks.readBytes.mockResolvedValue(Buffer.from("prop"));

    await executeAssistantAction({
      ...input,
      kind: "repair",
      note: "修复回单金额",
      anchorSceneId: "prev",
    });

    const [, body, internal] = mocks.submitImage.mock.calls[0];
    const propUrl =
      "data:image/png;base64," + Buffer.from("prop").toString("base64");
    expect(body.referenceImages).toEqual(["original", "plate", propUrl]);
    expect(body.iterationAnchorUrl).toBe("anchor");
    expect(body.prompt).toContain("[图2] 场景「客厅」");
    expect(body.prompt).toContain("[图3] 道具「回单」");
    expect(internal.expectedSceneImageUrl).toBe("original");

    await internal.beforeUpstream();
    mocks.props.mockResolvedValue([]);
    await expect(internal.beforeUpstream()).rejects.toThrow("变化");
    expect(mocks.submitImage).toHaveBeenCalledOnce();
  });
  it("single-reference providers keep the original repair frame and pass the anchor separately", async () => {
    mocks.image.mockResolvedValue({
      apiKey: "private-image-key",
      model: "flux-image",
      protocol: "replicate",
    });
    mocks.scene.mockImplementation(async ({ where }) =>
      where.id === "prev"
        ? { imageUrl: "anchor" }
        : { ...scene(), imageUrl: "original", sceneCharacters: [] }
    );
    await executeAssistantAction({
      ...input,
      kind: "repair",
      anchorSceneId: "prev",
      note: "只修正构图",
    });
    expect(mocks.submitImage.mock.calls[0][1]).toMatchObject({
      referenceImages: ["original"],
      iterationAnchorUrl: "anchor",
    });
  });
  it("video generation receives cross-shot tail frame and null CAS", async () => {
    mocks.scene
      .mockResolvedValueOnce({
        ...scene(),
        imageUrl: "first",
        videoLinkNext: true,
      })
      .mockResolvedValueOnce({ imageUrl: "last" });
    mocks.task.mockResolvedValue(task({ videoUrl: "video", cost: 10 }));
    await executeAssistantAction({ ...input, kind: "video", maxCost: 10 });
    expect(mocks.submitVideo.mock.calls[0]).toMatchObject([
      "u1",
      { imageUrl: "first", lastFrameImage: "last", sceneId: "s1" },
      { expectedVideoUrl: null },
    ]);
  });
  it("completed receipts replay without submission and conflicts request review", async () => {
    mocks.find.mockResolvedValue(
      task({ imageUrl: "noncurrent", cost: 3, conflict: true })
    );
    const result = await executeAssistantAction(input);
    expect(result.requiresReview).toBe(true);
    expect(result.actualCost).toBe(3);
    expect(mocks.submitImage).not.toHaveBeenCalled();
  });
  it("unknown upstream outcomes cannot be submitted again", async () => {
    mocks.find.mockResolvedValue(task({ unknown: true }, "FAILED"));
    expect((await reconcileAssistantAction(input)).status).toBe("unknown");
    await expect(executeAssistantAction(input)).rejects.toThrow(
      "上游执行结果尚未确认"
    );
    expect(mocks.submitImage).not.toHaveBeenCalled();
  });
  it("rejects foreign configuration before starting any job", async () => {
    mocks.configRow.mockResolvedValue(null);
    await expect(
      executeAssistantAction({
        ...input,
        options: { imageConfigId: "foreign" },
      })
    ).rejects.toThrow("模型配置不可用");
    expect(mocks.submitImage).not.toHaveBeenCalled();
  });
  it("fingerprints credentials without exposing them and changes when credentials change", async () => {
    const first = await describeAssistantCapabilities({
      userId: "u1",
      projectId: "p1",
      options: {},
    });
    expect(first.imageMaxCost).toBe(3);
    expect(first.canRepair).toBe(true);
    expect(JSON.stringify(first)).not.toContain("private-image-key");
    mocks.image.mockResolvedValue({
      apiKey: "changed-key",
      model: "image-model",
      protocol: "openai",
    });
    const changed = await describeAssistantCapabilities({
      userId: "u1",
      projectId: "p1",
      options: {},
    });
    expect(changed.configFingerprint).not.toBe(first.configFingerprint);
  });
  it("does not accept a receipt from another user's run", async () => {
    mocks.task.mockResolvedValue({
      ...task({}),
      input: { userId: "u2", executionRunId: "run1", operationKey: "op1" },
    });
    expect((await reconcileAssistantAction(input, "foreign-task")).status).toBe(
      "unknown"
    );
  });
});

describe("motion助手能力隔离", () => {
  it("不读取或校验无关视频配置，不报价、警告或生成视频衔接", async () => {
    mocks.video.mockRejectedValue(new Error("无关视频配置不可用"));
    const options = {
      renderMode: "motion" as const,
      videoConfigId: "stale-video",
    };
    const caps = await describeAssistantCapabilities({
      userId: "u1",
      projectId: "p1",
      options,
    });
    expect(mocks.video).not.toHaveBeenCalled();
    expect(
      mocks.configRow.mock.calls.some(
        ([arg]) => arg.where.provider.category === "VIDEO"
      )
    ).toBe(false);
    expect(caps.models.video).toBe("");
    expect(caps.videoCosts).toEqual({});
    expect(caps.canLink).toBe(false);
    expect(caps.warnings.join(" ")).not.toContain("视频");
  });
  it("视频配置变化不影响motion指纹，旧无marker计划仍按原配置生成指纹", async () => {
    const motion = {
      userId: "u1",
      projectId: "p1",
      options: { renderMode: "motion" as const },
    };
    const before = await describeAssistantCapabilities(motion);
    mocks.video.mockResolvedValue({ apiKey: "changed", model: "changed" });
    expect(
      (await describeAssistantCapabilities(motion)).configFingerprint
    ).toBe(before.configFingerprint);
    const legacy = await describeAssistantCapabilities({
      ...motion,
      options: {},
    });
    expect(legacy.models.video).toBe("changed");
    expect(legacy.configFingerprint).not.toBe(before.configFingerprint);
  });
});

describe("Muse 整剧助手", () => {
  it("预检按实际档位限制拦截超时镜，保留正常视频报价与用户模型", async () => {
    mocks.image.mockResolvedValue({
      model: "gpt-image-2.6",
      protocol: "openai",
    });
    mocks.video.mockResolvedValue({
      model: "muse-video",
      protocol: "muse2api",
    });
    mocks.llm.mockResolvedValue({ model: "gpt-6.2-sol", protocol: "openai" });
    mocks.project.mockResolvedValue({
      scenes: [
        { id: "one", duration: 7 },
        { id: "tooLong", duration: 31 },
      ],
    });
    const caps = await describeAssistantCapabilities({
      userId: "u1",
      projectId: "p1",
      options: {},
    });
    expect(caps.models).toEqual({
      image: "gpt-image-2.6",
      llm: "gpt-6.2-sol",
      video: "muse-video",
    });
    expect(caps.videoCosts.one).toBe(20);
    expect(caps.videoInputIssues.one).toBeNull();
    expect(caps.videoInputIssues.tooLong).toContain("4–30 秒");
    expect(caps.canLink).toBe(false);
  });
  it.each([true, false])(
    "从角色绑定读取说话人，不把旧衔接误当 Muse 尾帧，独立配音=%s",
    async (dubbed) => {
      const dialogue = "等一下。";
      mocks.video.mockResolvedValue({
        model: "muse-video",
        protocol: "muse2api",
      });
      mocks.scene.mockResolvedValue({
        ...scene(),
        duration: 7,
        imageUrl: "first",
        dialogue,
        audioUrl: dubbed ? "voice.mp3" : null,
        videoLinkNext: true,
        sceneCharacters: [{ dialogue, character: { name: "林遥" } }],
      });
      mocks.task.mockResolvedValue(task({ videoUrl: "video", cost: 20 }));
      await executeAssistantAction({ ...input, kind: "video", maxCost: 20 });
      expect(mocks.submitVideo).toHaveBeenCalledOnce();
      expect(mocks.submitVideo.mock.calls[0][1]).toMatchObject({
        imageUrl: "first",
        duration: 7,
        lastFrameImage: undefined,
      });
      const settings = mocks.videoPrompt.mock.calls.at(-1) as unknown as [
        { nativeVoice?: { speaker?: string } },
      ];
      expect(settings[0].nativeVoice?.speaker).toBe(
        dubbed ? undefined : "林遥"
      );
      expect(mocks.submitVideo.mock.calls[0][2].nativeVoiceLines).toEqual(
        dubbed ? undefined : [dialogue]
      );
    }
  );
});

it("整剧补充的单人镜头参考排在已选角色定妆之后，且不改写用户描述", async () => {
  const sceneWithRoles = {
    ...scene(),
    project: { generationParams: { creationRunId: "creation" } },
    sceneCharacters: [
      {
        dialogue: "来啦",
        character: {
          name: "林遥",
          id: "role",
          description: "灰色风衣",
          canonicalImageUrl: "character-ref",
          referenceImages: [],
        },
      },
      {
        dialogue: null,
        character: {
          name: "阿宁",
          id: "secondary",
          description: "蓝衬衫",
          canonicalImageUrl: null,
          referenceImages: [],
        },
      },
    ],
  };
  mocks.scene
    .mockResolvedValueOnce(sceneWithRoles)
    .mockResolvedValueOnce(sceneWithRoles)
    .mockResolvedValueOnce({ imageUrl: "prior" });
  mocks.find
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ input: { requestId: "series:parent:episode" } })
    .mockResolvedValueOnce({
      output: { episodes: [{ projectId: "p1", executionId: "run1" }] },
    });
  await executeAssistantAction(input);
  expect(mocks.submitImage).toHaveBeenCalledOnce();
  expect(mocks.submitImage.mock.calls[0][1]).toMatchObject({
    referenceImages: ["character-ref", "prior"],
    prompt: expect.stringContaining(sceneWithRoles.description),
  });
  expect(mocks.submitImage.mock.calls[0][1].prompt).toContain("灰色风衣");
});

it.each(["still", "references"] as const)(
  "全剧 Muse %s 路径传入实际角色卡和本集场景，并在换图时拦截",
  async (videoSource) => {
    const { seriesVideoInputs } =
      await import("@/services/assistant-execution/series-continuity");
    const details = { ...input, kind: "video" as const, videoSource };
    mocks.video.mockResolvedValue({
      protocol: "muse2api",
      model: "muse-video",
    });
    mocks.scene.mockResolvedValue({
      ...scene(),
      project: { generationParams: { creationRunId: "cid" } },
      imageUrl: videoSource === "still" ? "initial" : null,
      locationKey: "客厅",
      sceneCharacters: [
        { character: { id: "actor", name: "桂芳", referenceImages: [] } },
      ],
    });
    mocks.room.mockResolvedValue({ id: "room", imageUrl: "plate" });
    mocks.find.mockImplementation(async ({ where }) => {
      if (where.id === "run1") return { input: { requestId: "series:p:1" } };
      if (where.id === "p")
        return {
          output: {
            episodes: [{ projectId: "p1", executionId: "run1" }],
            cast: [{ id: "actor", taskId: "card", ready: true }],
          },
        };
      if (where.id === "card") return { output: { imageUrl: "four-view" } };
      return null;
    });
    const { key } = await seriesVideoInputs(details, "s1", videoSource);
    await executeAssistantAction({ ...details, referenceKey: key });
    const [, body, internal] = mocks.submitVideo.mock.calls[0];
    expect(body.imageUrl).toBe(videoSource === "still" ? "initial" : undefined);
    expect(body.referenceImages).toEqual(["four-view", "plate"]);
    expect(body.identityPrompt).toContain(
      videoSource === "still" ? "[图3] 场景" : "[图2] 场景"
    );
    expect(internal.seriesVideo.source).toBe(videoSource);
    await internal.beforeUpstream();
    mocks.room.mockResolvedValue({ id: "room", imageUrl: "replacement" });
    await expect(internal.beforeUpstream()).rejects.toThrow("变化");
    await expect(
      executeAssistantAction({ ...details, referenceKey: key })
    ).rejects.toThrow("更新");
    expect(mocks.submitVideo).toHaveBeenCalledOnce();
  }
);
