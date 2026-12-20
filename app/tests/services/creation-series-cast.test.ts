import { beforeEach, expect, it, vi } from "vitest";
import type { CreationRun } from "@/lib/creation-agent";
import {
  seriesCastPlan,
  verifySeriesPortrait,
} from "@/services/creation-series-cast";

const mocks = vi.hoisted(() => ({
  classify: vi.fn(),
  prior: vi.fn(),
  characters: vi.fn(),
  scenes: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    writingArtifact: { findFirst: async () => null },
    generationTask: { findFirst: mocks.prior },
    character: { findMany: mocks.characters },
    scene: { findMany: mocks.scenes },
  },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({ model: "vision" }),
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: async () => ({
    COST_IMAGE_NORMAL: 2,
    COST_IMAGE_WITH_REF: 3,
  }),
}));
vi.mock("@/services/generation/jobs/image", () => ({
  submitImageJob: vi.fn(),
}));
vi.mock("@/services/agents/vision-reviewer", () => ({
  classifyFrameStyle: mocks.classify,
}));

const run = {
  id: "run",
  brief: { title: "家庭", style: "国产都市写实风格" },
  result: { screenplayId: "w", episodes: [{ projectId: "p" }] },
} as CreationRun;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.scenes.mockResolvedValue([
    {
      description: "桂芳推门",
      selectedCharacterIds: ["c"],
      sceneCharacters: [],
    },
  ]);
  mocks.characters.mockResolvedValue([
    {
      id: "c",
      name: "桂芳",
      referenceImages: [],
      projects: [{ projectId: "p" }],
    },
    { id: "manual", name: "小林", referenceImages: ["user.png"] },
  ]);
  mocks.prior.mockResolvedValue({
    id: "old",
    status: "COMPLETED",
    output: { imageUrl: "old.jpg" },
  });
});
it("按实际镜头仅保留在场主要角色，单镜背景路人不扣定妆费", async () => {
  mocks.characters.mockResolvedValue([
    {
      id: "c",
      name: "桂芳",
      referenceImages: [],
      projects: [{ projectId: "p" }],
    },
    {
      id: "extra",
      name: "路人甲",
      referenceImages: [],
      projects: [{ projectId: "p" }],
    },
    {
      id: "voice",
      name: "小梁",
      referenceImages: [],
      projects: [{ projectId: "p" }],
    },
  ]);
  mocks.scenes.mockResolvedValue([
    {
      description: "桂芳抬手，路人甲从背景路过，电话里传来小梁的声音",
      selectedCharacterIds: ["c", "extra"],
      sceneCharacters: [],
    },
  ]);
  const cast = await seriesCastPlan("u", run, {}, ["copy"]);
  expect(cast.map((c) => c.name)).toEqual(["桂芳"]);
  expect(mocks.scenes).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { projectId: { in: ["copy"] }, project: { userId: "u" } },
    })
  );
  expect(mocks.prior).toHaveBeenCalledTimes(1);
});
it("只在后续集出场的角色按首个实际关联项目核对定妆回执", async () => {
  const [card] = await seriesCastPlan("u", {
    ...run,
    result: {
      ...run.result!,
      episodes: [
        { projectId: "intro", title: "序", sceneCount: 1, assetCount: 0 },
        ...run.result!.episodes,
      ],
    },
  });
  expect(card.projectId).toBe("p");
  expect(mocks.prior).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ projectId: "p" }),
    })
  );
});
it("人工参考不覆盖，旧真人卡通过实审后复用", async () => {
  const cast = await seriesCastPlan("u", run);
  expect(cast).toHaveLength(1);
  expect(cast[0]).toMatchObject({ ready: false, taskId: "old", maxCost: 3 });
  expect(cast[0].prompt).toContain("真人电影");
  mocks.classify.mockResolvedValue("live_action");
  await verifySeriesPortrait("u", run, cast[0], "old.jpg");
  expect(cast[0]).toMatchObject({ ready: true, taskId: "old" });
});
it("旧插画只自动重做一次，重制后仍为插画则阻断", async () => {
  const [card] = await seriesCastPlan("u", run);
  mocks.classify.mockResolvedValue("illustration");
  await verifySeriesPortrait("u", run, card, "old.jpg");
  expect(card.taskId).toBeUndefined();
  expect(card.ready).toBe(false);
  card.taskId = "new";
  await expect(verifySeriesPortrait("u", run, card, "new.jpg")).rejects.toThrow(
    "插画"
  );
  expect(card.taskId).toBe("new");
});
it("识别失败不动原卡，不重复提交未知任务", async () => {
  const [card] = await seriesCastPlan("u", run);
  mocks.classify.mockResolvedValue(null);
  await expect(verifySeriesPortrait("u", run, card, "old.jpg")).rejects.toThrow(
    "无法确认"
  );
  expect(card.taskId).toBe("old");
  mocks.prior.mockResolvedValue({
    status: "FAILED",
    output: { unknown: true },
  });
  await expect(seriesCastPlan("u", run)).rejects.toThrow("待核对");
});
it("明确动漫项目无须真人审核", async () => {
  const [card] = await seriesCastPlan("u", {
    ...run,
    brief: { ...run.brief, style: "anime" },
  });
  expect(card).toMatchObject({ ready: false, taskId: "old", maxCost: 0 });
  await verifySeriesPortrait(
    "u",
    { ...run, brief: { ...run.brief, style: "anime" } },
    card,
    "old.jpg"
  );
  expect(card.ready).toBe(true);
  expect(mocks.classify).not.toHaveBeenCalled();
});
