import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  readProjectOverview: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/services/project-overview", () => ({
  readProjectOverview: mocks.readProjectOverview,
}));

import { GET } from "@/app/api/projects/[id]/overview/route";

describe("GET /api/projects/:id/overview", () => {
  it("未登录时不读取项目数据", async () => {
    mocks.auth.mockResolvedValue(null);
    const response = await GET(
      new NextRequest("http://localhost/api/projects/project-1/overview"),
      { params: Promise.resolve({ id: "project-1" }) }
    );

    expect(response.status).toBe(401);
    expect(mocks.readProjectOverview).not.toHaveBeenCalled();
  });

  it("返回项目总览并禁止缓存", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    mocks.readProjectOverview.mockResolvedValue({
      project: { id: "project-1", title: "测试", status: "DRAFT" },
      stageSummary: { blocked: 0 },
      taskSummary: { total: 0 },
      blockers: [],
    });

    const response = await GET(
      new NextRequest("http://localhost/api/projects/project-1/overview"),
      { params: Promise.resolve({ id: "project-1" }) }
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      project: { id: "project-1" },
    });
    expect(mocks.readProjectOverview).toHaveBeenCalledWith(
      "user-1",
      "project-1"
    );
  });

  it("项目不存在时返回 404", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    mocks.readProjectOverview.mockResolvedValue(null);
    const response = await GET(
      new NextRequest("http://localhost/api/projects/missing/overview"),
      { params: Promise.resolve({ id: "missing" }) }
    );

    expect(response.status).toBe(404);
  });
});
