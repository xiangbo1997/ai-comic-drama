import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ configs: vi.fn(), tiers: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: mocks.configs,
  getVideoTierCosts: mocks.tiers,
}));
vi.mock("@/services/short-video/store", () => ({}));
vi.mock("@/services/short-video/scripts", () => ({}));
import { PlanZ, priceState } from "@/services/short-video/plans";
import { stableHash } from "@/lib/short-video/hash";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configs.mockResolvedValue({
    COST_IMAGE_NORMAL: 1,
    COST_IMAGE_WITH_REF: 3,
    COST_TTS_PER_100_CHARS: 2,
  });
  mocks.tiers.mockResolvedValue({ 5: 10, 10: 20 });
});

describe("short video plan compatibility", () => {
  it("does not inject mode into persisted legacy plans or change their hash", () => {
    const legacy = {
      kind: "RENDER",
      videoVersion: 1,
      configIds: { IMAGE: "image", VIDEO: "video" },
      models: [],
      sceneMap: [],
      steps: [],
      upperBoundCredits: 0,
      supplierFees: "",
      ttsEnabled: false,
    };
    expect(PlanZ.parse(legacy)).toEqual(legacy);
    expect(stableHash(PlanZ.parse(legacy))).toBe(stableHash(legacy));
    expect(PlanZ.parse({ ...legacy, renderMode: "motion" }).renderMode).toBe(
      "motion"
    );
  });
  it("keeps legacy video price fingerprints unchanged", async () => {
    const before = await priceState();
    expect(before.tiers).toEqual({ 5: 10, 10: 20 });
    expect(before.fingerprint).toBe(
      stableHash({ image: 3, tts: 2, tiers: { 5: 10, 10: 20 } })
    );
  });
  it("does not request video quotes or depend on them for motion", async () => {
    mocks.tiers.mockRejectedValue(new Error("VIDEO unavailable"));
    const before = await priceState("motion");
    expect(before.tiers).toEqual({});
    expect(mocks.tiers).not.toHaveBeenCalled();
    mocks.configs.mockResolvedValue({
      COST_IMAGE_NORMAL: 1,
      COST_IMAGE_WITH_REF: 3,
      COST_TTS_PER_100_CHARS: 2,
      COST_VIDEO_TIER_5S: 999,
    });
    expect((await priceState("motion")).fingerprint).toBe(before.fingerprint);
  });
});
