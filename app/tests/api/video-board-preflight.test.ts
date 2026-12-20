import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/services/video-composition-preflight", () => ({
  readVideoBoardPreflight: mocks.read,
}));
import { GET } from "@/app/api/projects/[id]/video-board/preflight/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "owner", status: "ACTIVE" } });
  mocks.read.mockResolvedValue({
    preflight: {
      manifestRevision: 4,
      manifestHash: "a".repeat(64),
      status: "ready",
      blockers: [],
      summary: {
        shots: 1,
        ready: 1,
        completed: 0,
        unknown: 0,
        stale: 0,
        estimatedCredits: 10,
      },
      estimatedCreditsByShot: { shot: 10 },
      sources: { storyboardVersion: 2, boardVersion: 3, timelineVersion: 4 },
    },
  });
});

describe("GET /api/projects/[id]/video-board/preflight", () => {
  it("returns the read-only preflight summary for the current owner", async () => {
    const response = await GET(
      new NextRequest("http://localhost/api/projects/p1/video-board/preflight"),
      { params: Promise.resolve({ id: "p1" }) }
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      preflight: {
        manifestRevision: 4,
        status: "ready",
        summary: { shots: 1, estimatedCredits: 10 },
        estimatedCreditsByShot: { shot: 10 },
      },
    });
    expect(mocks.read).toHaveBeenCalledWith("owner", "p1");
  });

  it("keeps the login boundary from calling the preflight service", async () => {
    mocks.auth.mockResolvedValue(null);
    const response = await GET(
      new NextRequest("http://localhost/api/projects/p1/video-board/preflight"),
      { params: Promise.resolve({ id: "p1" }) }
    );

    expect(response.status).toBe(401);
    expect(mocks.read).not.toHaveBeenCalled();
  });
});
