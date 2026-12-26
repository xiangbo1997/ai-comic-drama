import { expect, it, vi } from "vitest";
import {
  persistCreationAssets,
  persistCreationStoryboard,
} from "@/services/creation-agent-artifacts";
import { emptyTimedDocument } from "@/lib/timed-storyboard";
import { createAssetRecord } from "@/services/assets/store";

vi.mock("@/services/screenplay/store", () => ({}));
vi.mock("@/services/assets/store", () => ({ createAssetRecord: vi.fn() }));

it("分镜稿仅按原任务建立独立分镜，格式无效时拒绝保存", async () => {
  const create = vi.fn();
  const tx = { timedStoryboardRevision: { create } } as never;
  await persistCreationStoryboard(tx, "owner", "run", emptyTimedDocument);
  expect(create).toHaveBeenCalledWith({
    data: {
      userId: "owner",
      scope: "standalone:run",
      version: 1,
      document: emptyTimedDocument,
    },
  });
  await expect(
    persistCreationStoryboard(tx, "owner", "run", {
      ...emptyTimedDocument,
      boards: [{} as never],
    })
  ).rejects.toThrow();
  expect(create).toHaveBeenCalledTimes(1);
});

it("分镜前可按创作回合独立建档，同类型同名复用，保留来源版本", async () => {
  vi.mocked(createAssetRecord)
    .mockResolvedValueOnce("a")
    .mockResolvedValueOnce("b");
  const character = {
    kind: "character" as const,
    name: "甲",
    description: "人物",
  };
  const origin = { turnId: "t", workspaceId: "w", sourceBasis: "basis" };
  const assets = await persistCreationAssets(
    {} as never,
    "owner",
    "run",
    [character, character, { ...character, kind: "prop" }],
    origin
  );
  expect([...assets.values()]).toEqual(["a", "b"]);
  expect(createAssetRecord).toHaveBeenCalledTimes(2);
  expect(createAssetRecord).toHaveBeenCalledWith(
    {},
    "owner",
    expect.objectContaining({
      source: { kind: "creation_agent", runId: "run", ...origin },
      operationId: expect.stringMatching(/^creation:run:asset:/u),
    })
  );
});
