import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  board: vi.fn(),
  validate: vi.fn(),
  link: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { jimengCanvasLink: { findUnique: mocks.link } },
}));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/services/video-board-store", () => ({
  readVideoBoardWorkspace: mocks.board,
  validateVideoBoardReferences: mocks.validate,
}));
import { GET } from "@/app/api/projects/[id]/jimeng-canvas/route";

const image = (id: string, name: string, kind: string) => ({
  id,
  type: "image",
  alias: `@${name}-1`,
  name,
  kind,
  mediaId: `media-${id}`,
  contentHash: id,
});
const read = async () => {
  const response = await GET(
    new NextRequest("http://localhost/api/projects/p1/jimeng-canvas"),
    { params: Promise.resolve({ id: "p1" }) }
  );
  return { status: response.status, body: await response.json() };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "owner");
  mocks.auth.mockResolvedValue({ user: { id: "owner", status: "ACTIVE" } });
  mocks.validate.mockResolvedValue([]);
  mocks.link.mockResolvedValue(null);
  mocks.board.mockResolvedValue({
    version: 3,
    episodeSource: { episodeId: "2" },
    document: {
      cards: [
        {
          id: "c1",
          title: "第一段",
          prompt: "@周建国-1走进@病房-1。",
          references: [
            image("r1", "周建国", "character"),
            image("r2", "病房", "location"),
          ],
          duration: 6,
          aspectRatio: "9:16",
          sourceSceneIds: [],
        },
      ],
    },
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/projects/[id]/jimeng-canvas", () => {
  it("返回本集核对结果，不带提示词和图片编号", async () => {
    const { status, body } = await read();
    expect(status).toBe(200);
    expect(body).toEqual({
      available: true,
      version: 3,
      ready: true,
      clips: [
        {
          cardId: "c1",
          title: "第一段",
          key: "E02/S01",
          duration: 6,
          references: 2,
          issues: [],
        },
      ],
    });
  });

  it("图片没有通过审核时不算就绪", async () => {
    mocks.validate.mockResolvedValue([
      {
        cardId: "c1",
        referenceId: "r1",
        message: "@周建国-1 尚未通过当前用途审核",
      },
    ]);
    const { body } = await read();
    expect(body.ready).toBe(false);
    expect(body.clips[0].issues).toEqual([
      { level: "block", message: "@周建国-1 尚未通过当前用途审核" },
    ]);
  });

  it("不是即梦登录所属的账号，不读取画板", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "other", status: "ACTIVE" } });
    expect((await read()).body).toEqual({ available: false });
    expect(mocks.board).not.toHaveBeenCalled();
  });

  it("没有登录时拒绝", async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await read()).status).toBe(401);
  });
});
