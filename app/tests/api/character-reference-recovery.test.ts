import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  tasks: vi.fn(),
  characters: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    generationTask: { findMany: mocks.tasks },
    character: { findMany: mocks.characters },
  },
}));
import { GET } from "@/app/api/characters/reference-generations/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "owner" } });
  mocks.characters.mockResolvedValue([
    { id: "hero", referenceImages: ["selected"] },
  ]);
  mocks.tasks.mockResolvedValue([]);
});

describe("角色参考图任务恢复", () => {
  it("匿名请求不读取任何任务", async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect(mocks.tasks).not.toHaveBeenCalled();
  });

  it("按任务用户和角色用户双重隔离，只返回原任务标识", async () => {
    mocks.tasks.mockResolvedValue([
      {
        id: "pending",
        status: "PROCESSING",
        input: { characterId: "hero" },
        output: null,
      },
      {
        id: "unselected",
        status: "COMPLETED",
        input: { characterId: "hero" },
        output: { candidates: [{ imageUrl: "new" }] },
      },
      {
        id: "selected",
        status: "COMPLETED",
        input: { characterId: "hero" },
        output: {
          candidates: [{ imageUrl: "other" }, { imageUrl: "selected" }],
        },
      },
      {
        id: "foreign-character",
        status: "PROCESSING",
        input: { characterId: "foreign" },
        output: null,
      },
      {
        id: "empty",
        status: "COMPLETED",
        input: { characterId: "hero" },
        output: { candidates: [] },
      },
      { id: "invalid", status: "COMPLETED", input: null, output: null },
    ]);
    const response = await GET();
    expect(await response.json()).toEqual({
      tasks: [
        { taskId: "pending", characterId: "hero" },
        { taskId: "unselected", characterId: "hero" },
      ],
    });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.tasks).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [
            { input: { path: ["kind"], equals: "character_reference" } },
            { input: { path: ["userId"], equals: "owner" } },
          ],
        }),
        take: 100,
      })
    );
    expect(mocks.characters).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: "owner" }),
      })
    );
  });

  it("空任务列表不查询角色", async () => {
    expect(await (await GET()).json()).toEqual({ tasks: [] });
    expect(mocks.characters).not.toHaveBeenCalled();
  });

  it("已选图片从轮播移除后仍不恢复该批次", async () => {
    mocks.characters.mockResolvedValue([
      {
        id: "hero",
        referenceImages: [],
        referenceAssets: [{ url: "previously-selected" }],
      },
    ]);
    mocks.tasks.mockResolvedValue([
      {
        id: "selected-before",
        status: "COMPLETED",
        input: { characterId: "hero" },
        output: { candidates: [{ imageUrl: "previously-selected" }] },
      },
    ]);
    expect(await (await GET()).json()).toEqual({ tasks: [] });
  });

  it("损坏的候选记录不会阻断其它批次", async () => {
    mocks.tasks.mockResolvedValue([
      {
        id: "bad",
        status: "COMPLETED",
        input: { characterId: "hero" },
        output: { candidates: [null, {}, { imageUrl: 7 }] },
      },
    ]);
    expect(await (await GET()).json()).toEqual({ tasks: [] });
  });

  it("数据库故障不暴露内部信息", async () => {
    mocks.tasks.mockRejectedValue(new Error("private database error"));
    const response = await GET();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("private");
  });
});
