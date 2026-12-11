import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { GET } from "@/app/api/script/parse/[id]/route";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: { generationTask: { findUnique: vi.fn() } },
}));
const rejectedDraft = {
  filmTitle: "待修稿",
  hookReview: { status: "NEEDS_REVISION", pass: false },
  marketResearch: { analysis: { status: "PARTIAL" } },
  scenes: [{ index: 1, description: "母亲把钥匙压在桌沿" }],
};
const task = () => ({
  id: "failed-draft",
  type: "SCRIPT_PARSE",
  status: "FAILED",
  input: { kind: "drama_script", userId: "owner" },
  output: { rejectedDraft },
  error: "钩子承诺尚未兑现",
});
const read = () =>
  GET(new NextRequest("http://localhost/api/script/parse/failed-draft"), {
    params: Promise.resolve({ id: "failed-draft" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
  vi.mocked(prisma.generationTask.findUnique).mockResolvedValue(
    task() as never
  );
});

describe("待修稿任务读取权限独立回归", () => {
  it("owner能读取失败草稿和审核意见，状态仍为FAILED", async () => {
    const response = await read();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      status: "FAILED",
      error: "钩子承诺尚未兑现",
      rejectedDraft,
    });
    expect(body).not.toHaveProperty("result");
  });

  it("其他用户和未登录用户不能取得草稿或研究", async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: "other" } } as never);
    const other = await read();
    expect(other.status).toBe(403);
    expect(await other.json()).not.toHaveProperty("rejectedDraft");
    vi.mocked(auth).mockResolvedValue(null as never);
    const anonymous = await read();
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).not.toHaveProperty("rejectedDraft");
  });

  it("没有明确owner的任务不能默认为公开待修稿", async () => {
    vi.mocked(prisma.generationTask.findUnique).mockResolvedValue({
      ...task(),
      input: { kind: "drama_script" },
    } as never);
    const response = await read();
    expect(response.status).toBe(403);
    expect(await response.json()).not.toHaveProperty("rejectedDraft");
  });
});
