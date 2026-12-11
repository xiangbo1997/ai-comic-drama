import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { GET, HEAD } from "@/app/api/video-board-artifacts/[id]/content/route";
import { readVideoBoardResult } from "@/services/video-board-generation";

const mocks = vi.hoisted(() => ({
  rows: vi.fn(),
  derived: vi.fn(),
  image: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: mocks.rows } }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: vi.fn(async () => ({ success: true })) },
  rateLimitHeaders: vi.fn(() => ({})),
}));
vi.mock("@/services/video-board-generation", () => ({
  readVideoBoardResult: vi.fn(),
}));
vi.mock("@/services/assets/derived-media", () => ({
  privateDerivedAssetResponse: mocks.derived,
}));
vi.mock("@/services/assets/private-media", () => ({
  privateAssetImageResponse: mocks.image,
}));
const context = { params: Promise.resolve({ id: "artifact-1" }) };
const bytes = new Uint8Array([0, 1, 2, 3]);
const record = (mimeType = "video/mp4", objectKey = "derived/private.mp4") => ({
  projectId: "project-1",
  objectKey,
  contentHash: "exact-hash",
  mimeType,
  inputSnapshot: {
    parents: [{ id: "candidate-1", bindingId: "board:card-1" }],
  },
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
  mocks.rows.mockResolvedValue([record()]);
  const response = async (
    _owner: string,
    _key: string,
    _hash: string,
    request: Request,
    mime: string
  ) =>
    new Response(request.method === "HEAD" ? null : bytes, {
      status: request.headers.has("range") ? 206 : 200,
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, no-store",
        "Accept-Ranges": "bytes",
        "Content-Length": "4",
        ...(request.headers.has("range")
          ? { "Content-Range": "bytes 0-3/4" }
          : {}),
      },
    });
  mocks.derived.mockImplementation(response);
  mocks.image.mockImplementation(response);
});
it.each([
  ["video/mp4", "mp4"],
  ["application/zip", "zip"],
  ["video/webm", "webm"],
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["application/octet-stream", "bin"],
])("下载%s使用对应扩展名.%s并保留原内容类型和字节", async (mime, extension) => {
  mocks.rows.mockResolvedValue([
    record(
      mime,
      mime.startsWith("image/") ? "private/image" : "derived/private.file"
    ),
  ]);
  const response = await GET(
    new NextRequest(
      "https://comic.example/api/video-board-artifacts/artifact-1/content?download=1"
    ),
    context
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-disposition")).toBe(
    `attachment; filename="video-board-download.${extension}"`
  );
  expect(response.headers.get("content-type")).toBe(mime);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  expect(readVideoBoardResult).toHaveBeenCalledWith("owner", "candidate-1");
});
it("不带download的播放器请求不被强制附件下载", async () => {
  const response = await GET(
    new NextRequest(
      "https://comic.example/api/video-board-artifacts/artifact-1/content"
    ),
    context
  );
  expect(response.headers.get("content-disposition")).toBeNull();
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
it("HEAD Range下载保留底层206与空响应体", async () => {
  const request = new NextRequest(
    "https://comic.example/api/video-board-artifacts/artifact-1/content?download=1",
    { method: "HEAD", headers: { Range: "bytes=0-3" } }
  );
  const response = await HEAD(request, context);
  expect(response.status).toBe(206);
  expect(response.body).toBeNull();
  expect(response.headers.get("content-range")).toBe("bytes 0-3/4");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="video-board-download.mp4"'
  );
  expect(mocks.derived).toHaveBeenCalledWith(
    "owner",
    "derived/private.mp4",
    "exact-hash",
    request,
    "video/mp4"
  );
});
it.each(["GET", "HEAD"])("匿名%s不能查询产物或打开私有文件", async (method) => {
  vi.mocked(auth).mockResolvedValue(null as never);
  const request = new NextRequest(
    "https://comic.example/api/video-board-artifacts/artifact-1/content?download=1",
    { method }
  );
  expect(
    (await (method === "HEAD" ? HEAD : GET)(request, context)).status
  ).toBe(401);
  expect(mocks.rows).not.toHaveBeenCalled();
  expect(mocks.derived).not.toHaveBeenCalled();
  expect(mocks.image).not.toHaveBeenCalled();
});
it("不是该用户的产物不打开任何私有文件", async () => {
  mocks.rows.mockResolvedValue([]);
  expect(
    (
      await GET(
        new NextRequest(
          "https://comic.example/api/video-board-artifacts/artifact-1/content?download=1"
        ),
        context
      )
    ).status
  ).toBe(404);
  expect(mocks.derived).not.toHaveBeenCalled();
  expect(mocks.image).not.toHaveBeenCalled();
});
