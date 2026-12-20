import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SceneArtifact, WorkflowConfig } from "@/services/agents/types";

const mocks = vi.hoisted(() => ({
  createRun: vi.fn(),
  findRun: vi.fn(),
  updateRun: vi.fn(),
  findScenes: vi.fn(),
  updateScene: vi.fn(),
  findProject: vi.fn(),
  script: vi.fn(),
  bible: vi.fn(),
  storyboard: vi.fn(),
  images: vi.fn(),
  review: vi.fn(),
  tiers: vi.fn(),
  ttsConfig: vi.fn(),
  characters: vi.fn(),
  audio: vi.fn(),
  upload: vi.fn(),
  director: vi.fn(),
  video: vi.fn(),
  tail: vi.fn(),
  shouldTail: vi.fn(),
  estimate: vi.fn(),
  capability: vi.fn(),
  charge: vi.fn(),
  emit: vi.fn(),
  prompt: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workflowRun: {
      create: mocks.createRun,
      findUnique: mocks.findRun,
      update: mocks.updateRun,
      updateMany: mocks.updateRun,
    },
    scene: { findMany: mocks.findScenes, update: mocks.updateScene },
    project: { findUnique: mocks.findProject },
  },
}));
vi.mock("@/services/agents/workflow/steps/script", () => ({
  runScriptStep: mocks.script,
}));
vi.mock("@/services/agents/workflow/steps/characters", () => ({
  runCharacterBibleStep: mocks.bible,
}));
vi.mock("@/services/agents/workflow/steps/storyboard", () => ({
  runStoryboardStep: mocks.storyboard,
}));
vi.mock("@/services/agents/workflow/steps/images", () => ({
  executeImageGeneration: mocks.images,
}));
vi.mock("@/services/agents/workflow/steps/review", () => ({
  reviewVideoCoherence: mocks.review,
}));
vi.mock("@/services/agents/workflow/context", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/services/agents/event-bus", () => ({
  emitEvent: mocks.emit,
  subscribeWorkflowEvents: vi.fn(),
}));
vi.mock("@/lib/system-config", () => ({ getVideoTierCosts: mocks.tiers }));
vi.mock("@/lib/ai-config", () => ({ getUserTTSConfig: mocks.ttsConfig }));
vi.mock("@/services/agents/workflow/project-characters", () => ({
  loadProjectCharacters: mocks.characters,
}));
vi.mock("@/services/agents/workflow/steps/audio", () => ({
  synthesizeSceneAudio: mocks.audio,
}));
vi.mock("@/services/agents/workflow/credits", () => ({
  chargeWorkflowItem: mocks.charge,
}));
vi.mock("@/services/agents/scene-character-context", () => ({
  buildSceneCharacterContext: () => ({
    referenceImages: [],
    identityPrompt: "",
    seed: 1,
  }),
}));
vi.mock("@/lib/prompts", () => ({ buildVideoScenePrompt: mocks.prompt }));
vi.mock("@/services/generation", () => ({
  directVideoScene: mocks.director,
  generateSceneVideoSegmented: mocks.video,
  generateIntraShotTailFrame: mocks.tail,
  shouldGenerateTailFrame: mocks.shouldTail,
  estimateVideoCost: mocks.estimate,
}));
vi.mock("@/services/ai/video-capabilities", () => ({
  getVideoModelCapability: mocks.capability,
}));
vi.mock("@/services/storage", () => ({
  uploadFile: mocks.upload,
  uploadFileFromUrl: vi.fn(),
  isStorageConfigured: () => false,
}));
vi.mock("@/services/video-synthesis", () => ({
  probeMediaDurationFromUrl: vi.fn(),
}));
import {
  cancelWorkflow,
  startWorkflow,
} from "@/services/agents/workflow-engine";

const scenes: SceneArtifact[] = [0, 1].map((order) => ({
  id: order,
  order,
  description: `scene ${order}`,
  imagePrompt: "comic",
  shotType: "close_up",
  characters: [],
  dialogue: "对白",
  narration: null,
  emotion: "calm",
  duration: 5,
}));
const service = {
  protocol: "openai" as const,
  model: "mock",
  apiKey: "test",
  baseUrl: "http://mock.invalid",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prompt.mockImplementation((input) => JSON.stringify(input));
  mocks.createRun.mockResolvedValue({ id: "run" });
  mocks.findRun.mockResolvedValue({
    id: "run",
    projectId: "project",
    userId: "user",
    status: "RUNNING",
  });
  mocks.updateRun.mockResolvedValue({ count: 1 });
  mocks.script.mockResolvedValue({});
  mocks.bible.mockResolvedValue({ characters: [] });
  mocks.storyboard.mockResolvedValue({ scenes });
  mocks.images.mockResolvedValue(undefined);
  mocks.findScenes.mockResolvedValue(
    scenes.map((scene) => ({
      id: `s${scene.order}`,
      order: scene.order,
      imageUrl: `/image-${scene.order}.png`,
      beatType: scene.order === 1 ? "impact" : "calm",
      cameraMovement: "zoom_in",
      isClimax: false,
      ttsSpeed: 1.1,
    }))
  );
  mocks.findProject.mockResolvedValue({ aspectRatio: "9:16" });
  mocks.characters.mockResolvedValue([]);
  mocks.ttsConfig.mockResolvedValue(service);
  mocks.tiers.mockResolvedValue({ 5: 10 });
  mocks.audio.mockResolvedValue({
    audioBuffer: Buffer.from("audio"),
    charCount: 2,
  });
  mocks.upload.mockResolvedValue("/audio.mp3");
  mocks.director.mockResolvedValue(null);
  mocks.video.mockResolvedValue({
    videoUrl: "/video.mp4",
    isSelfHosted: true,
    measuredDurationSeconds: 5,
  });
  mocks.estimate.mockReturnValue(10);
  mocks.capability.mockReturnValue({ supportsFirstLastFrame: false });
  mocks.updateScene.mockResolvedValue({});
  mocks.charge.mockResolvedValue(undefined);
});

async function run(
  renderStrategy?: "full" | "hybrid" | "motion",
  withTts = true
) {
  const config: WorkflowConfig = {
    llm: service,
    image: service,
    // 故意保留已配置的视频服务，验证内部入口不能绕过纯图约束。
    video: service,
    ...(withTts ? { tts: service } : {}),
    mode: "auto",
    maxImageReflectionRounds: 0,
    style: "anime",
    ...(renderStrategy ? { generationParams: { renderStrategy } } : {}),
  };
  await startWorkflow("project", "user", "a complete comic story", config);
  await vi.waitFor(() =>
    expect(mocks.updateRun).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "COMPLETED" }),
      })
    )
  );
}

describe("workflow motion generation boundaries", () => {
  it("stops dispatching after cancellation during a stage and never completes the cancelled run", async () => {
    let releaseScript!: (output: object) => void;
    mocks.script.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseScript = resolve;
      })
    );
    await startWorkflow("project", "user", "a complete comic story", {
      llm: service,
      image: service,
      mode: "auto",
      style: "anime",
      maxImageReflectionRounds: 0,
    });
    await vi.waitFor(() => expect(mocks.script).toHaveBeenCalledOnce());
    await cancelWorkflow("run");
    mocks.findRun.mockResolvedValue({
      id: "run",
      projectId: "project",
      userId: "user",
      status: "FAILED",
    });
    releaseScript({});
    await vi.waitFor(() => expect(mocks.findRun).toHaveBeenCalledTimes(2));
    expect(mocks.bible).not.toHaveBeenCalled();
    expect(mocks.images).not.toHaveBeenCalled();
    expect(mocks.updateRun).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "COMPLETED" }),
      })
    );
  });
  it("keeps authored action and camera when the director proposes a different performance", async () => {
    const authored = {
      ...scenes[0],
      actionBeat: "右手提起信封到胸前，末段停住",
      cameraMovement: "static",
    };
    mocks.storyboard.mockResolvedValue({ scenes: [authored, scenes[1]] });
    mocks.director.mockResolvedValue({
      actionBeat: "微微抬眼",
      cameraMovement: "orbit",
    });
    await run("full", false);
    expect(mocks.director.mock.calls[0][0].scene.cameraMovement).toBe("static");
    const prompt = mocks.video.mock.calls[0][0].prompts[0];
    expect(prompt).toContain(authored.actionBeat);
    expect(prompt).toContain('"cameraMovement":"static"');
    expect(prompt).not.toContain("微微抬眼");
  });
  it("does not create an unverified auxiliary tail for a matching action but conflicting ending", async () => {
    const authored = {
      ...scenes[0],
      actionBeat: "右手放下杯子",
      cameraMovement: "static",
    };
    mocks.storyboard.mockResolvedValue({ scenes: [authored] });
    mocks.director.mockResolvedValue({
      actionBeat: authored.actionBeat,
      cameraMovement: "static",
      variationType: "large",
      endFrameDesc: "杯子仍举在头顶",
    });
    mocks.capability.mockReturnValue({ supportsFirstLastFrame: true });
    mocks.shouldTail.mockReturnValue(true);
    await run("full", false);
    expect(mocks.tail).not.toHaveBeenCalled();
    expect(mocks.video.mock.calls[0][0].prompts[0]).toContain(
      authored.actionBeat
    );
    expect(mocks.video.mock.calls[0][0].lastFrameImage).toBeUndefined();
  });
  it("generates image and TTS but never quotes, directs, generates or reviews video in motion", async () => {
    mocks.tiers.mockRejectedValue(new Error("video quotation unavailable"));
    await run("motion");
    expect(mocks.images).toHaveBeenCalledOnce();
    expect(mocks.audio).toHaveBeenCalledTimes(2);
    expect(mocks.ttsConfig).toHaveBeenCalledOnce();
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(mocks.updateScene).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { audioUrl: "/audio.mp3", audioStatus: "COMPLETED" },
      })
    );
    for (const action of [
      mocks.tiers,
      mocks.director,
      mocks.video,
      mocks.capability,
      mocks.estimate,
      mocks.tail,
      mocks.review,
    ])
      expect(action).not.toHaveBeenCalled();
    expect(mocks.charge).toHaveBeenCalledTimes(2);
    expect(
      mocks.charge.mock.calls.every(([, item]) => item.kind === "tts")
    ).toBe(true);
  });
  it("completes images without entering media or video review when TTS is disabled", async () => {
    await run("motion", false);
    expect(mocks.images).toHaveBeenCalledOnce();
    for (const action of [
      mocks.findScenes,
      mocks.audio,
      mocks.tiers,
      mocks.video,
      mocks.review,
    ])
      expect(action).not.toHaveBeenCalled();
  });
  it.each([undefined, "full", "hybrid"] as const)(
    "preserves %s video routing and audio generation",
    async (mode) => {
      await run(mode);
      const videos = mode === "hybrid" ? 1 : 2;
      expect(mocks.video).toHaveBeenCalledTimes(videos);
      expect(mocks.director).toHaveBeenCalledTimes(videos);
      expect(mocks.estimate).toHaveBeenCalledTimes(videos);
      expect(mocks.tiers).toHaveBeenCalledOnce();
      expect(mocks.review).toHaveBeenCalledOnce();
      expect(mocks.audio).toHaveBeenCalledTimes(2);
      expect(
        mocks.charge.mock.calls.filter(([, item]) => item.kind === "video")
      ).toHaveLength(videos);
    }
  );
});
