import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  read: vi.fn(),
  reviewed: vi.fn(),
  projects: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    writingWorkspace: { findFirst: mocks.workspace },
    generationTask: { findMany: mocks.projects },
  },
}));
vi.mock("@/services/screenplay/store", () => ({
  readWritingWorkspace: mocks.read,
  writingFullyReviewed: mocks.reviewed,
}));
vi.mock("@/services/creation-series", () => ({}));
import {
  productionSource,
  readFullScript,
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

const next = {
  ...parent,
  id: "reviewed",
  input: {
    userId: "one",
    originalWorkspaceId: "draft",
    serialSource: JSON.stringify({ runId: "root", sourceVersion: 5 }),
  },
  output: { ...parent.output, writingWorkspaceId: "final" },
};
function workspaces() {
  const units = Array.from({ length: 4 }, (_, i) => ({
    key: "episode-" + (i + 1),
    unitType: "episode",
    order: i + 1,
    title: "集名" + (i + 1),
  }));
  const original = {
    id: "draft",
    title: "原稿",
    version: 5,
    status: "unknown",
    units,
    artifacts: units.map(({ key }) => ({
      unitKey: key,
      currentRevision: { text: "已保存" },
    })),
  };
  const final = {
    ...original,
    id: "final",
    title: "定稿",
    version: 8,
    status: "completed",
  };
  mocks.workspace.mockImplementation(({ where }) => {
    if (where.userId !== "one" || where.deletedAt !== null) return null;
    if (where.id === "draft" && where.operationId === "creation:root")
      return original;
    if (where.id === "final" && where.operationId === "creation:reviewed")
      return final;
    return null;
  });
  mocks.read.mockResolvedValue(final);
  mocks.reviewed.mockReturnValue(true);
  return final;
}
it("同集数旧稿的完整剧本优先打开来源版本一致的终审稿，拍摄副本仍打开指定原稿", async () => {
  workspaces();
  const rows = [next, parent, a];
  const expected = {
    workspaceId: "final",
    title: "定稿",
    total: 4,
    finalVersion: 8,
    finalRunId: "reviewed",
    episodeTitles: ["集名1", "集名2", "集名3", "集名4"],
  };
  expect(await readFullScript("one", "draft", rows)).toMatchObject(expected);
  expect(await readFullScript("one", "final", rows)).toMatchObject(expected);
  expect(await readFullScript("one", "shoot-a", rows)).toMatchObject({
    workspaceId: "draft",
  });
  mocks.projects.mockResolvedValue(rows);
  expect(
    await readFullScript("one", "draft", [next, ...Array(39).fill(a)])
  ).toMatchObject(expected);
});
it("来源、账号、工作区绑定、全剧正文或当前终审不匹配时不覆盖原稿", async () => {
  const fallback = {
    workspaceId: "draft",
    title: "原稿",
    total: 4,
    episodeTitles: ["集名1", "集名2", "集名3", "集名4"],
  };
  const final = workspaces();
  for (const input of [
    { ...next.input, userId: "other" },
    { ...next.input, originalWorkspaceId: "unrelated" },
    { ...next.input, serialSource: "{" },
    {
      ...next.input,
      serialSource: JSON.stringify({ runId: "wrong", sourceVersion: 5 }),
    },
    {
      ...next.input,
      serialSource: JSON.stringify({ runId: "root", sourceVersion: 4 }),
    },
  ])
    expect(
      await readFullScript("one", "draft", [{ ...next, input }, parent])
    ).toEqual(fallback);
  for (const invalid of [
    { ...next, id: "wrong" },
    { ...next, output: { ...next.output, writingWorkspaceId: "deleted" } },
    { ...next, output: { ...next.output, status: "writing" } },
    {
      ...next,
      output: {
        ...next.output,
        brief: { ...next.output.brief, episodeCount: 3 },
      },
    },
  ])
    expect(await readFullScript("one", "draft", [invalid, parent])).toEqual(
      fallback
    );
  mocks.reviewed.mockReturnValue(false);
  expect(await readFullScript("one", "draft", [next, parent])).toEqual(
    fallback
  );
  mocks.reviewed.mockReturnValue(true);
  final.artifacts = final.artifacts.slice(1);
  expect(await readFullScript("one", "draft", [next, parent])).toEqual(
    fallback
  );
});
