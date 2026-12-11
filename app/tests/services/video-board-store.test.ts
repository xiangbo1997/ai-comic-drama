import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  project: vi.fn(),
  asset: vi.fn(),
  media: vi.fn(),
  scene: vi.fn(),
  raw: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: mocks.project },
    libraryAsset: { findFirst: mocks.asset },
    libraryAssetMedia: { findFirst: mocks.media },
    scene: { findMany: mocks.scene },
    $queryRaw: mocks.raw,
  },
}));
import { emptyVideoBoardDocument } from "@/lib/video-board";
import {
  requireVideoBoardProject,
  validateVideoBoardReferences,
  videoBoardCardInputHash,
} from "@/services/video-board-store";
const card = {
  id: "card",
  title: "宴会厅",
  prompt: "@林秀兰-1",
  references: [],
  duration: 8,
  aspectRatio: "9:16" as const,
  sourceSceneIds: [],
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.project.mockResolvedValue({ id: "project", generationParams: {} });
});
describe("video board ownership and reference checks", () => {
  it("denies projects before exposing board state", async () => {
    mocks.project.mockResolvedValue(null);
    await expect(
      requireVideoBoardProject("user", "project")
    ).rejects.toMatchObject({ status: 404 });
  });
  it("uses stable card-local fingerprints independent of JSON property order and display version", () => {
    expect(videoBoardCardInputHash(card)).toBe(
      videoBoardCardInputHash({ version: 9, ...card })
    );
    const reordered = JSON.parse(
      JSON.stringify(card, Object.keys(card).reverse())
    );
    expect(videoBoardCardInputHash(card)).toBe(
      videoBoardCardInputHash(reordered)
    );
    expect(videoBoardCardInputHash({ ...card, prompt: "new prompt" })).not.toBe(
      videoBoardCardInputHash(card)
    );
  });
  it("preserves missing media and voice as recoverable draft issues", async () => {
    const refs = [
      {
        id: "image",
        type: "image" as const,
        name: "林秀兰",
        alias: "@林秀兰-1",
      },
      {
        id: "voice",
        type: "voice" as const,
        name: "林秀兰",
        alias: "@使用林秀兰的声音",
      },
    ];
    const document = {
      ...emptyVideoBoardDocument(),
      cards: [{ ...card, references: refs }],
    };
    expect(
      await validateVideoBoardReferences("user", "project", document)
    ).toHaveLength(2);
    await expect(
      validateVideoBoardReferences("user", "project", document, undefined, true)
    ).rejects.toMatchObject({ status: 409 });
  });
  it("rechecks current exact voice identity instead of trusting the client", async () => {
    mocks.asset.mockResolvedValue({
      kind: "character",
      id: "asset",
      name: "林秀兰",
      voice: {
        voiceId: "current",
        voiceProvider: "volcano",
        voiceName: "current",
      },
      revisions: [{ id: "revision", definition: {} }],
    });
    const document = {
      ...emptyVideoBoardDocument(),
      cards: [
        {
          ...card,
          prompt: "@使用林秀兰的声音",
          references: [
            {
              id: "voice",
              type: "voice" as const,
              name: "林秀兰",
              alias: "@使用林秀兰的声音",
              assetId: "asset",
              revisionId: "revision",
              voiceId: "stale",
              provider: "volcano",
            },
          ],
        },
      ],
    };
    expect(
      await validateVideoBoardReferences("user", "project", document)
    ).toEqual([
      expect.objectContaining({
        message: expect.stringContaining("音色已变化"),
      }),
    ]);
  });
});

it("checks uploaded image ownership and immutable content hash", async () => {
  const document = {
    ...emptyVideoBoardDocument(),
    cards: [
      {
        ...card,
        prompt: "@上传图-1",
        references: [
          {
            id: "upload-ref",
            type: "image" as const,
            name: "上传图",
            alias: "@上传图-1",
            mediaId: "upload:1",
            contentHash: "hash",
          },
        ],
      },
    ],
  };
  mocks.raw.mockResolvedValue([]);
  await expect(
    validateVideoBoardReferences("user", "project", document)
  ).rejects.toMatchObject({ status: 404 });
  mocks.raw.mockResolvedValue([{ contentHash: "other" }]);
  await expect(
    validateVideoBoardReferences("user", "project", document)
  ).rejects.toMatchObject({ status: 409 });
  mocks.raw.mockResolvedValue([{ contentHash: "hash" }]);
  expect(
    await validateVideoBoardReferences("user", "project", document)
  ).toEqual([]);
});
