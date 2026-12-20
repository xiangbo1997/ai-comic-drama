import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  read: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/services/video-composition-manifest", () => ({
  readVideoCompositionManifest: mocks.read,
}));

import { GET } from "@/app/api/projects/[id]/video-board/manifest/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "owner", status: "ACTIVE" } });
  mocks.read.mockResolvedValue({
    schemaVersion: 1,
    projectId: "p1",
    mode: "episode-drama",
    manifestRevision: 3,
    manifestHash: "a".repeat(64),
    sources: { videoBoardVersion: 3, timelineVersion: 4 },
    canvas: { aspectRatio: "16:9", fps: 30, width: 1280, height: 720 },
    shots: [],
    tracks: [],
    audioCues: [],
    blockers: [],
    status: "ready",
  });
});

describe("GET /api/projects/[id]/video-board/manifest", () => {
  it("returns the read-only manifest for the current owner", async () => {
    const response = await GET(
      new NextRequest("http://localhost/api/projects/p1/video-board/manifest"),
      { params: Promise.resolve({ id: "p1" }) }
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      manifest: {
        schemaVersion: 1,
        projectId: "p1",
        manifestRevision: 3,
        status: "ready",
      },
    });
    expect(mocks.read).toHaveBeenCalledWith("owner", "p1");
  });

  it("keeps the login boundary from calling the manifest service", async () => {
    mocks.auth.mockResolvedValue(null);
    const response = await GET(
      new NextRequest("http://localhost/api/projects/p1/video-board/manifest"),
      { params: Promise.resolve({ id: "p1" }) }
    );

    expect(response.status).toBe(401);
    expect(mocks.read).not.toHaveBeenCalled();
  });
});
