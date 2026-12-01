import { describe, expect, it, vi } from "vitest";
import {
  getVideoDirectionCache,
  setVideoDirectionCache,
} from "@/lib/cache/video-direction-cache";
import type { VideoDirectorInput } from "@/services/generation/video-director";

vi.mock("@/lib/redis", () => ({ getRedis: async () => null }));

describe("video director context cache", () => {
  it("does not reuse direction after authored movement or camera changes", async () => {
    const input: VideoDirectorInput = {
      scene: {
        description: "cache fixture unique door",
        duration: 5,
        cameraMovement: "static",
      },
      authoredPrompt: "右手把门拉开",
      characters: [],
    };
    await setVideoDirectionCache(input, "original direction");
    expect(await getVideoDirectionCache(input)).toBe("original direction");
    expect(
      await getVideoDirectionCache({ ...input, authoredPrompt: "右手把门关上" })
    ).toBeNull();
    expect(
      await getVideoDirectionCache({
        ...input,
        scene: { ...input.scene, cameraMovement: "tracking" },
      })
    ).toBeNull();
  });
});
