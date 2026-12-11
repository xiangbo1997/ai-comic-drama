import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocked = vi.hoisted(() => ({
  project: vi.fn(),
  synthesize: vi.fn(),
  task: vi.fn(),
  update: vi.fn(),
  render: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => ({ user: { id: "owner" } })),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: mocked.project, update: mocked.update },
    generationTask: { create: mocked.task, update: mocked.update },
    libraryAssetRender: { findFirst: mocked.render },
    libraryAssetBinding: {
      findFirst: vi.fn(async () => ({
        id: "bindingB",
        items: [{ instanceId: "instance1" }],
      })),
    },
    libraryShotPointer: {
      findFirst: vi.fn(async () => ({
        sceneId: "scene1",
        currentBindingId: "bindingB",
        currentRenderId: "renderB",
      })),
      findMany: vi.fn(async () => [
        {
          sceneId: "scene1",
          currentBindingId: "bindingB",
          currentRenderId: "renderB",
        },
      ]),
    },
  },
}));
vi.mock("@/services/video-synthesis", () => ({
  synthesizeVideoToPath: mocked.synthesize,
}));
vi.mock("@/services/storage", () => ({ uploadFileFromPath: vi.fn() }));
vi.mock("@/lib/generation-concurrency", () => ({
  runWithGenerationSlot: (_key: string, run: () => unknown) => run(),
}));
import { POST } from "@/app/api/projects/[id]/export/route";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.UNIFIED_ASSETS_ENABLED = "true";
  mocked.render.mockResolvedValue({
    id: "renderB",
    sceneId: "scene1",
    bindingId: "bindingB",
    outputKey: "private",
    outputHash: "hash",
    kind: "image",
    scope: { mimeType: "image/png" },
  });
  mocked.project.mockResolvedValue({
    id: "project1",
    title: "旧视频不能冒充新资产",
    aspectRatio: "9:16",
    generationParams: { renderStrategy: "full" },
    seriesId: null,
    scenes: [
      {
        id: "scene1",
        order: 1,
        duration: 3,
        imageUrl: "/api/asset-renders/renderB/content",
        videoUrl: "https://old-video.invalid/v1.mp4",
        audioUrl: null,
        dialogue: null,
        narration: null,
      },
    ],
  });
  mocked.task.mockResolvedValue({ id: "task1" });
  mocked.synthesize.mockResolvedValue({
    url: "https://export.invalid/result.mp4",
    size: 10,
  });
});
it("图片动态漫也须先生成当前B绑定，不能把旧A图当作B当前产物", async () => {
  const p = await mocked.project();
  mocked.project.mockResolvedValue({
    ...p,
    generationParams: { renderStrategy: "motion" },
  });
  mocked.render.mockResolvedValueOnce(null);
  const response = await POST(
    new NextRequest("https://comic.example/api/projects/project1/export", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sync: true }),
    }),
    { params: Promise.resolve({ id: "project1" }) }
  );
  expect(response.status).toBe(409);
  expect(mocked.synthesize).not.toHaveBeenCalled();
});
it("当前B图准备好后图片动态漫只消费B图，旧视频仍保留在项目快照", async () => {
  const p = await mocked.project();
  mocked.project.mockResolvedValue({
    ...p,
    generationParams: { renderStrategy: "motion" },
  });
  const response = await POST(
    new NextRequest("https://comic.example/api/projects/project1/export", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sync: true }),
    }),
    { params: Promise.resolve({ id: "project1" }) }
  );
  expect(response.status).toBe(200);
  expect(mocked.synthesize.mock.calls[0][0][0]).toMatchObject({
    imageUrl: "/api/asset-renders/renderB/content",
    videoUrl: null,
  });
  expect(p.scenes[0].videoUrl).toBe("https://old-video.invalid/v1.mp4");
});
it("冻结资产B已有新图时，完整视频导出不能继续消费旧视频V1", async () => {
  const response = await POST(
    new NextRequest("https://comic.example/api/projects/project1/export", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sync: true }),
    }),
    { params: Promise.resolve({ id: "project1" }) }
  );
  expect(response.status).toBe(409);
  expect(mocked.synthesize).not.toHaveBeenCalled();
});
