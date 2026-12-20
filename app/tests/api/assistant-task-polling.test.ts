import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  read: vi.fn(),
  update: vi.fn(),
  scene: vi.fn(),
  transaction: vi.fn(),
  laterTask: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    generationTask: {
      findUnique: mocks.read,
      update: mocks.update,
      updateMany: mocks.update,
    },
    scene: { updateMany: mocks.scene },
    $transaction: mocks.transaction,
  },
}));
import { GET } from "@/app/api/generate/tasks/[taskId]/route";
const poll = () =>
  GET(new NextRequest("http://localhost/api/generate/tasks/t"), {
    params: Promise.resolve({ taskId: "t" }),
  });
const task = () => ({
  id: "t",
  type: "IMAGE_GENERATE",
  status: "PROCESSING",
  input: { userId: "u", executionRunId: "run" },
  sceneId: "s",
  updatedAt: new Date(Date.now() - 60 * 60 * 1000),
  createdAt: new Date(Date.now() - 61 * 60 * 1000),
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "u" } });
  mocks.read.mockResolvedValue(task());
  mocks.update.mockResolvedValue({ count: 1 });
  mocks.laterTask.mockResolvedValue(null);
  mocks.transaction.mockImplementation((run) =>
    typeof run === "function"
      ? run({
          generationTask: {
            updateMany: mocks.update,
            findFirst: mocks.laterTask,
          },
          scene: { updateMany: mocks.scene },
        })
      : Promise.all(run)
  );
});

describe("内部自动制作任务轮询", () => {
  it("长生成内部任务不被普通僵尸清理器伪造为确定失败", async () => {
    expect(await (await poll()).json()).toEqual({ status: "PROCESSING" });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("普通手动任务继续使用既有过期回收", async () => {
    mocks.read.mockResolvedValue({ ...task(), input: { userId: "u" } });
    expect(await (await poll()).json()).toMatchObject({ status: "FAILED" });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });
  it("returns a concurrent completion without changing its scene", async () => {
    const old = { ...task(), input: { userId: "u" } };
    mocks.read.mockResolvedValueOnce(old).mockResolvedValueOnce({
      ...old,
      status: "COMPLETED",
      output: { imageUrl: "/finished.png" },
    });
    mocks.update.mockResolvedValueOnce({ count: 0 });
    expect(await (await poll()).json()).toEqual({
      status: "COMPLETED",
      result: { imageUrl: "/finished.png" },
    });
    expect(mocks.update.mock.calls[0][0].where).toEqual({
      id: old.id,
      status: "PROCESSING",
      updatedAt: old.updatedAt,
    });
    expect(mocks.scene).not.toHaveBeenCalled();
  });
  it("keeps the scene processing when a newer task owns that media kind", async () => {
    mocks.read.mockResolvedValue({ ...task(), input: { userId: "u" } });
    mocks.laterTask.mockResolvedValue({ id: "new" });
    expect(await (await poll()).json()).toMatchObject({ status: "FAILED" });
    expect(mocks.scene).not.toHaveBeenCalled();
  });
  it("内部标识不能绕过任务归属校验", async () => {
    mocks.read.mockResolvedValue({
      ...task(),
      input: { userId: "other", executionRunId: "run" },
    });
    expect((await poll()).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
