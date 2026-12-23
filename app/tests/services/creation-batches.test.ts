import { expect, it, vi } from "vitest";
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/services/creation-series", () => ({}));
import {
  productionSource,
  completeBatches,
  scriptSource,
} from "@/services/creation-batches";
const parent = {
  id: "root",
  input: {
    userId: "one",
    serialSource: JSON.stringify({ originalWorkspaceId: "original" }),
  },
  output: {
    status: "ready",
    writingWorkspaceId: "draft",
    brief: { episodeCount: 4, title: "家门" },
  },
};
const project = (id: string, episodes: number[], digest = "abc") => ({
  id,
  input: {
    userId: "one",
    sourceKind: "serial_production_import",
    sourceRunId: "root",
    sourceDigest: digest,
    sourceWorkspaceId: "draft",
    sourceWorkspaceVersion: 5,
    sourceEpisodes: episodes.map((episode) => ({ episode })),
  },
  output: {
    status: "ready",
    result: { screenplayId: "shoot-" + id, episodes },
  },
});
const a = project("a", [1, 2]),
  b = project("b", [3, 4]);
it("原会话、未分批的重组稿和单批拍摄工作区能找到同一全剧，错误的来源不能借用", () => {
  expect(scriptSource("one", "original", [parent])?.id).toBe("root");
  expect(scriptSource("one", "draft", [parent])?.id).toBe("root");
  expect(scriptSource("one", "shoot-b", [b, parent])?.id).toBe("root");
  expect(
    scriptSource("one", "shoot-b", [
      { ...b, input: { ...b.input, sourceRunId: "wrong" } },
      parent,
    ])
  ).toBeUndefined();
  expect(scriptSource("other", "original", [parent])).toBeUndefined();
  expect(scriptSource("one", "unrelated", [parent])).toBeUndefined();
  expect(
    scriptSource("one", "original", [
      { ...parent, output: { ...parent.output, status: "writing" } },
    ])
  ).toBeUndefined();
});
it("只按当前账号的原稿或重组稿找到拍摄稿，同名和损坏的旧来源不能借用计划", () => {
  const rows = [b, a, parent];
  expect(productionSource("one", "original", rows)?.id).toBe("root");
  expect(productionSource("one", "draft", rows)?.id).toBe("root");
  const current = {
    ...parent,
    input: {
      userId: "one",
      serialSource: "{}",
      originalWorkspaceId: "original",
    },
  };
  expect(productionSource("one", "original", [current, a, b])?.id).toBe("root");
  expect(productionSource("one", "other", rows)).toBeUndefined();
  expect(productionSource("other", "original", rows)).toBeUndefined();
  expect(
    productionSource("one", "original", [
      a,
      b,
      { ...parent, input: { userId: "one", serialSource: "{" } },
    ])
  ).toBeUndefined();
});
it("集数必须按同版原稿完整连续，缺集、重叠、混版、错序、跨账号和重复工作区都不通过", () => {
  expect(completeBatches("one", parent, [b, a])?.map((x) => x.first)).toEqual([
    1, 3,
  ]);
  for (const bad of [
    [a],
    [a, project("b", [2, 3])],
    [a, project("b", [3, 4], "new")],
    [a, project("b", [4, 3])],
    [a, { ...b, input: { ...b.input, userId: "other" } }],
    [a, project("a", [3, 4])],
  ])
    expect(completeBatches("one", parent, bad)).toBeUndefined();
});
