import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PATCH } from "@/app/api/projects/[id]/drama-script/[scriptId]/storyboard/route";
import { buildStoryboardSourceBasis } from "@/lib/storyboard-coverage";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: { shortDramaScript: { findFirst: vi.fn(), updateMany: vi.fn() } },
}));
vi.mock("@/lib/ai-config", () => ({ getUserLLMConfig: vi.fn() }));
vi.mock("@/services/drama-script", () => ({
  generateStoryboardTable: vi.fn(),
}));

const cells = Array.from({ length: 9 }, (_, i) => ({
  index: i + 1,
  sourceSceneIndex: i * 2 + 1,
  sceneTitle: `原镜${i * 2 + 1}`,
  shot: "特写·静止",
  dialogue: null,
  closeup: "桌面上的蛋糕盒",
  transition: "切",
}));
const doc = {
  scenes: cells.map((c) => ({
    index: c.sourceSceneIndex,
    title: c.sceneTitle,
    dialogue: null,
  })),
};
const patch = (sourceCells = cells) =>
  PATCH(
    new NextRequest(
      "http://localhost/api/projects/p1/drama-script/s1/storyboard",
      {
        method: "PATCH",
        body: JSON.stringify({
          storyboard: { cells: sourceCells },
          expectedSourceBasis: buildStoryboardSourceBasis(doc),
          expectedVersion: 1,
        }),
      }
    ),
    { params: Promise.resolve({ id: "p1", scriptId: "s1" }) }
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
  vi.mocked(prisma.shortDramaScript.findFirst).mockResolvedValue({
    id: "s1",
    version: 1,
    scriptDoc: doc,
  } as never);
  vi.mocked(prisma.shortDramaScript.updateMany).mockResolvedValue({ count: 1 });
});

describe("九宫格来源绑定保存", () => {
  it("逐格打磨保存后保留原镜绑定，不能被schema剥离", async () => {
    expect((await patch()).status).toBe(200);
    expect(prisma.shortDramaScript.findFirst).toHaveBeenCalledWith({
      where: { id: "s1", projectId: "p1", project: { userId: "owner" } },
    });
    const data = vi.mocked(prisma.shortDramaScript.updateMany).mock.calls[0][0]
      .data;
    expect(data.storyboard).toEqual({
      cells,
      sourceBasis: buildStoryboardSourceBasis(doc),
    });
  });

  it.each([0, -1, 1.5])("拒绝非法来源镜号%s", async (sourceSceneIndex) => {
    expect(
      (await patch(cells.map((cell) => ({ ...cell, sourceSceneIndex })))).status
    ).toBe(400);
    expect(prisma.shortDramaScript.updateMany).not.toHaveBeenCalled();
  });

  it("不能修改其他用户的脚本", async () => {
    vi.mocked(prisma.shortDramaScript.findFirst).mockResolvedValue(null);
    expect((await patch()).status).toBe(404);
    expect(prisma.shortDramaScript.updateMany).not.toHaveBeenCalled();
  });
  it("来源镜不存在或重复概览格号不能保存", async () => {
    expect(
      (await patch(cells.map((c) => ({ ...c, sourceSceneIndex: 999 })))).status
    ).toBe(400);
    expect((await patch(cells.map((c) => ({ ...c, index: 1 })))).status).toBe(
      400
    );
    expect(prisma.shortDramaScript.updateMany).not.toHaveBeenCalled();
  });
  it("剧本修改后旧编辑返回409，不将旧表绑定到新稿", async () => {
    vi.mocked(prisma.shortDramaScript.findFirst).mockResolvedValue({
      id: "s1",
      version: 2,
      scriptDoc: { ...doc, logline: "新稿" },
    } as never);
    expect((await patch()).status).toBe(409);
    expect(prisma.shortDramaScript.updateMany).not.toHaveBeenCalled();
  });
  it("条件写发现并发修改时返回409", async () => {
    vi.mocked(prisma.shortDramaScript.updateMany).mockResolvedValue({
      count: 0,
    });
    expect((await patch()).status).toBe(409);
  });
});
