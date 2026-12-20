import { expect, it, vi } from "vitest";
import type { AssistantExecutionSnapshot } from "@/lib/assistant-execution";
import { readShotReceipts } from "@/services/assistant-execution/series-receipts";
const find = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({
  prisma: { generationTask: { findMany: find } },
}));
it("有执行计划时不能虚报已提交，无同镜任务编号的参考图不能进入回执", async () => {
  const step = { targetId: "scene", kind: "video", videoSource: "references" };
  const execution = {
    id: "run",
    projectId: "p",
    plan: { sceneIds: ["scene"], steps: [step] },
    steps: [{ ...step, taskId: "task", referenceKey: "key" }],
  } as unknown as AssistantExecutionSnapshot;
  const manifest = [
    {
      slot: 1,
      name: "周岚",
      kind: "character",
      id: "private-id",
      url: "data:image/png;base64,SECRET",
    },
  ];
  const row = {
    id: "task",
    sceneId: "scene",
    status: "PROCESSING",
    input: {
      seriesVideo: { source: "references", referenceKey: "key", manifest },
    },
  };
  find.mockResolvedValue([row]);
  expect(await readShotReceipts("me", execution)).toEqual([
    { order: 1, source: "references", status: "planned" },
  ]);
  expect(find.mock.calls[0][0].where).toMatchObject({
    projectId: "p",
    AND: [
      { input: { path: ["userId"], equals: "me" } },
      { input: { path: ["executionRunId"], equals: "run" } },
    ],
  });
  const accepted = {
    ...row,
    input: { ...row.input, upstreamVideoTasks: [{ taskId: "muse" }] },
  };
  find.mockResolvedValue([accepted]);
  expect(await readShotReceipts("me", execution)).toEqual([
    {
      order: 1,
      source: "references",
      status: "submitted",
      references: [{ slot: 1, name: "周岚", kind: "character" }],
    },
  ]);
  find.mockResolvedValue([{ ...accepted, sceneId: "other" }]);
  expect((await readShotReceipts("me", execution))[0].status).toBe("planned");
});
