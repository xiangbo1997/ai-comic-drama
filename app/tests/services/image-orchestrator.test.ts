import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  grid: vi.fn(),
  anchor: vi.fn(),
  cache: vi.fn(),
}));

vi.mock("@/services/ai", () => ({
  generateImage: mocks.generate,
}));
vi.mock("@/services/generation/face-validator", () => ({
  validateFaceConsistency: vi.fn(async () => ({
    passed: true,
    shouldRetry: false,
    faceCount: 0,
    scores: {},
  })),
}));
vi.mock("@/services/generation/reference-composite", () => ({
  composeReferenceGrid: mocks.grid,
}));
vi.mock("@/services/generation/environment-anchor", () => ({
  resolveEnvironmentAnchor: mocks.anchor,
}));
vi.mock("@/services/generation/scene-looks", () => ({
  resolveSceneCharacterLooks: vi.fn(async () => ({
    lookOverrides: new Map(),
    promptClauses: [],
    outfitByCharacterId: new Map(),
  })),
}));
vi.mock("@/lib/cache/prompt-cache", () => ({
  getPromptCache: mocks.cache,
  setPromptCache: vi.fn(),
}));

import { orchestrateImageGeneration } from "@/services/generation/image-orchestrator";
import type { OrchestratorRequest } from "@/services/generation/types";

const baseRequest = (): OrchestratorRequest => ({
  sceneId: "scene-1",
  userId: "user-1",
  projectId: "project-1",
  prompt: "两人核对回单",
  disableAuxiliaryGeneration: true,
  maxRetries: 1,
  imageConfig: {
    apiKey: "fake",
    baseUrl: "https://example.invalid",
    protocol: "openai",
    model: "gpt-image-1",
  },
  characters: [
    {
      id: "actor-a",
      name: "叶禾",
      role: "primary",
      canonicalImageUrl: "actor-a",
      trueCanonicalImageUrl: "actor-a",
      referenceImageUrls: ["actor-a", "actor-side"],
    },
    {
      id: "actor-b",
      name: "小苏",
      role: "secondary",
      canonicalImageUrl: "actor-b",
      trueCanonicalImageUrl: "actor-b",
    },
  ],
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.generate.mockResolvedValue("generated");
  mocks.grid.mockResolvedValue("grid");
  mocks.anchor.mockResolvedValue(null);
  mocks.cache.mockResolvedValue(null);
});

describe("image reference orchestration", () => {
  it("keeps approved scene and prop images beside a composed character grid", async () => {
    const request = {
      ...baseRequest(),
      referenceImages: [
        "actor-a",
        "actor-b",
        "room",
        "prop",
        "room",
        "actor-side",
      ],
    };
    await orchestrateImageGeneration(request);

    expect(mocks.generate).toHaveBeenCalledOnce();
    expect(mocks.generate.mock.calls[0][0]).toMatchObject({
      referenceImage: "grid",
      referenceImages: ["grid", "room", "prop"],
    });
    expect(mocks.generate.mock.calls[0][0].prompt).toContain(
      "The first reference image shows 2 characters"
    );
  });

  it("does not duplicate an environment anchor already folded into the grid", async () => {
    mocks.anchor.mockResolvedValue({ url: "room", sourceSceneId: "source" });
    await orchestrateImageGeneration({
      ...baseRequest(),
      referenceImages: ["actor-a", "actor-b", "room", "prop"],
    });

    expect(mocks.generate.mock.calls[0][0]).toMatchObject({
      referenceImage: "grid",
      referenceImages: ["grid", "prop"],
    });
  });

  it("reserves the previous-shot anchor for assistant repairs without reordering hand-picked refs", async () => {
    await orchestrateImageGeneration({
      ...baseRequest(),
      iterate: true,
      referenceImages: ["base", "room", "prop"],
      iterationAnchorUrl: "previous",
    });

    expect(mocks.generate.mock.calls[0][0].referenceImages).toEqual([
      "base",
      "room",
      "prop",
      "previous",
    ]);
  });

  it("leaves a manually full reference list untouched while enforcing a provider cap", async () => {
    await orchestrateImageGeneration({
      ...baseRequest(),
      disableAuxiliaryGeneration: false,
      iterate: true,
      referenceImages: ["base", "room", "prop", "hand-picked"],
      iterationAnchorUrl: "previous",
    });

    expect(mocks.generate.mock.calls[0][0].referenceImages).toEqual([
      "base",
      "room",
      "prop",
      "hand-picked",
    ]);
  });

  it("keeps only the original reference on a single-reference provider", async () => {
    await orchestrateImageGeneration({
      ...baseRequest(),
      imageConfig: {
        apiKey: "fake",
        baseUrl: "https://example.invalid",
        protocol: "replicate",
        model: "flux-image",
      },
      iterate: true,
      referenceImages: ["base", "room"],
      iterationAnchorUrl: "previous",
    });

    expect(mocks.generate.mock.calls[0][0]).toMatchObject({
      referenceImage: "base",
      referenceImages: ["base"],
    });
  });

  it("drops auto-added actor views before hand-picked references when flow2api reaches its cap", async () => {
    await orchestrateImageGeneration({
      ...baseRequest(),
      imageConfig: {
        apiKey: "fake",
        baseUrl: "https://example.invalid",
        protocol: "flow2api",
        model: "gemini-image",
      },
      iterate: true,
      referenceImages: ["base", "prop-1"],
      iterationAnchorUrl: "previous",
    });

    expect(mocks.generate.mock.calls[0][0].referenceImages).toEqual([
      "base",
      "prop-1",
      "previous",
    ]);
  });
});
