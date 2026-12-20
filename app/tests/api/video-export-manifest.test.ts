import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  read: vi.fn(),
  task: vi.fn(),
  quality: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/services/video-composition-manifest", () => ({
  readVideoCompositionManifest: mocks.read,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    generationTask: { findFirst: mocks.task },
    $queryRaw: mocks.quality,
  },
}));

import { WritingHttpError } from "@/services/screenplay/errors";
import { GET } from "@/app/api/projects/[id]/export/manifest/route";

const get = (query = "") =>
  GET(
    new NextRequest("http://localhost/api/projects/p1/export/manifest" + query),
    { params: Promise.resolve({ id: "p1" }) }
  );
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "owner", status: "ACTIVE" } });
  mocks.read.mockResolvedValue({
    projectId: "p1",
    manifestRevision: 3,
    manifestHash: "a".repeat(64),
    sources: { videoBoardVersion: 0, timelineVersion: 3 },
    status: "ready",
    blockers: [],
    shots: [],
    tracks: [],
    audioCues: [],
  });
  mocks.task.mockResolvedValue({
    id: "t1",
    status: "PROCESSING",
    input: {
      manifestHash: "a".repeat(64),
      manifestRevision: 3,
      videoEditVersion: 3,
      qualityReviewIds: ["review1"],
    },
    output: { progress: 21 },
  });
  mocks.quality.mockResolvedValue([
    { id: "review1", status: "completed", approved: true, current: true },
  ]);
});

describe("GET /api/projects/[id]/export/manifest", () => {
  it("先校验作品归属，按项目和任务类型读取指定任务和绑定审核", async () => {
    const response = await get("?taskId=t1");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({
      manifest: {
        projectId: "p1",
        exportTaskId: "t1",
        task: { progress: 21 },
        quality: { approvedCount: 1 },
        status: "processing",
      },
    });
    expect(mocks.read).toHaveBeenCalledWith("owner", "p1");
    expect(mocks.task).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "t1", projectId: "p1", type: "EXPORT" },
      })
    );
    expect(mocks.quality).toHaveBeenCalledOnce();
    expect(mocks.quality.mock.calls[0].slice(1)).toEqual(
      expect.arrayContaining(["owner", "p1", ["review1"]])
    );
  });

  it("没有导出任务的作品显示待导出，避免读取无关审核", async () => {
    mocks.task.mockResolvedValue(null);
    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      manifest: { exportTaskId: null, status: "blocked" },
    });
    expect(mocks.task).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: "p1", type: "EXPORT" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      })
    );
    expect(mocks.quality).not.toHaveBeenCalled();
  });

  it("显式指定不存在或跨项目任务时拒绝回落到最新任务", async () => {
    mocks.task.mockResolvedValue(null);
    expect((await get("?taskId=foreign")).status).toBe(404);
    expect(mocks.quality).not.toHaveBeenCalled();
  });

  it("剪辑工作区按当前作品和 videoEdit 标志筛选导出", async () => {
    expect((await get("?videoEdit=1")).status).toBe(200);
    expect(mocks.task).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectId: "p1",
          type: "EXPORT",
          input: { path: ["videoEdit"], equals: true },
        },
      })
    );
  });

  it("未登录或无权读取该作品时不读取任务", async () => {
    mocks.auth.mockResolvedValueOnce(null);
    expect((await get()).status).toBe(401);
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.read.mockRejectedValueOnce(new WritingHttpError("作品不存在", 404));
    expect((await get()).status).toBe(404);
    expect(mocks.task).not.toHaveBeenCalled();
    expect(mocks.quality).not.toHaveBeenCalled();
  });

  it.each([
    "?taskId=",
    "?taskId=" + "a".repeat(201),
    "?taskId=x&taskId=y",
    "?videoEdit=invalid",
  ])("无效任务参数返回 400", async (query) => {
    expect((await get(query)).status).toBe(400);
    expect(mocks.read).not.toHaveBeenCalled();
  });
});
