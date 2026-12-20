import { NextRequest } from "next/server";
import { it, expect, vi, beforeEach } from "vitest";
import { stableHash } from "@/lib/stable-hash";
const mock = vi.hoisted(() => ({
  auth: vi.fn(),
  manifest: vi.fn(),
  read: vi.fn(),
  history: vi.fn(),
  project: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: mock.auth }));
vi.mock("@/services/video-export-manifest", () => ({
  readVideoExportManifest: mock.manifest,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: mock.project },
    generationTask: { findFirst: mock.read, findMany: mock.history },
  },
}));
import { GET } from "@/app/api/projects/[id]/export/package/route";
const get = (params = "taskId=t") =>
  GET(
    new NextRequest("http://localhost/api/projects/p/export/package?" + params),
    { params: Promise.resolve({ id: "p" }) }
  );
const plan = {
  version: 1,
  captions: [{ startMs: 0, endMs: 1200, text: "回来！" }],
  shots: [],
  effects: [],
  music: [],
};
beforeEach(() => {
  vi.resetAllMocks();
  mock.auth.mockResolvedValue({ user: { id: "owner" } });
  mock.read.mockResolvedValue({ output: { renderPlan: plan } });
  mock.manifest.mockResolvedValue({
    status: "ready_for_review",
    renderPlanHash: stableHash(plan),
    exportTaskId: "t",
    timelineVersion: 5,
    deliveryHash: "h",
  });
});
it("按任务打包实测镜头、字幕与音画记录", async () => {
  const response = await get();
  expect(mock.manifest).toHaveBeenCalledWith("owner", "p", "t", true);
  expect(mock.read.mock.calls[0][0].where).toMatchObject({
    id: "t",
    projectId: "p",
    type: "EXPORT",
    status: "COMPLETED",
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/zip");
  const raw = Buffer.from(await response.arrayBuffer()).toString();
  for (const file of [
    "manifest.json",
    "captions.srt",
    "shots.json",
    "audio.json",
    "render-plan.json",
    "回来！",
  ])
    expect(raw).toContain(file);
});
it("过期、资料被替换、缺失或版本不符时不能用当前内容替代", async () => {
  mock.manifest.mockResolvedValueOnce({ status: "stale" });
  expect((await get()).status).toBe(409);
  mock.read.mockResolvedValueOnce({
    output: { renderPlan: { ...plan, captions: [] } },
  });
  expect((await get()).status).toBe(409);
  expect((await get("taskId=t&hash=" + "1".repeat(64))).status).toBe(409);
  expect((await get("taskId=")).status).toBe(400);
});
it("匿名和跨用户不能列出历史", async () => {
  mock.auth.mockResolvedValueOnce(null);
  expect((await get()).status).toBe(401);
  expect((await get("history=1")).status).toBe(404);
  expect(mock.history).not.toHaveBeenCalled();
});
it("历史列表不带原始任务输入", async () => {
  mock.project.mockResolvedValue({ id: "p" });
  mock.history.mockResolvedValue([
    { id: "t", createdAt: new Date(), status: "COMPLETED" },
  ]);
  expect((await (await get("history=1")).json()).history[0].id).toBe("t");
  expect(mock.history.mock.calls[0][0].select).toEqual({
    id: true,
    createdAt: true,
    status: true,
  });
});
