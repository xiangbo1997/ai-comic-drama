import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { readCreationConversation } from "@/services/creation-conversation";
import { confirmProductionBatches } from "@/services/creation-batches";
import * as series from "@/services/creation-series";
afterAll(() => prisma.$disconnect());

it("旧会话与重组稿同源，拒绝旧价及越权，第二批失败完整回滚，双击仅提交一次", async () => {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test", credits: 99 },
  });
  const origin = randomUUID(),
    source = randomUUID(),
    root = randomUUID(),
    workspace = randomUUID();
  const brief = {
    title: "家门",
    requirements: "在饭桌前把话说清楚",
    audience: "家庭剧",
    style: "写实",
    aspectRatio: "9:16",
    episodeCount: 1,
    seconds: 75,
  };
  const make = async (
    id: string,
    ws: string,
    input: Record<string, string>,
    output: Record<string, string>
  ) => {
    await prisma.writingWorkspace.create({
      data: {
        id: ws,
        userId,
        operationId: "creation:" + id,
        settings: {},
        title: "家门",
      },
    });
    await prisma.generationTask.create({
      data: {
        id,
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: { kind: "creation_agent", userId, brief, ...input },
        output: { status: "ready", writingWorkspaceId: ws, brief, ...output },
      },
    });
  };
  await make(origin, root, {}, {});
  await make(
    source,
    workspace,
    { serialSource: JSON.stringify({ originalWorkspaceId: root }) },
    {}
  );
  await prisma.generationTask.update({
    where: { id: source },
    data: {
      output: {
        brief: { ...brief, episodeCount: 4 },
        status: "ready",
        writingWorkspaceId: workspace,
      },
    },
  });
  const runs: string[] = [];
  for (const first of [1, 3]) {
    const id = randomUUID(),
      ws = randomUUID();
    runs.push(id);
    await prisma.writingWorkspace.create({
      data: {
        id: ws,
        userId,
        operationId: "creation:" + id,
        settings: {},
        title: "家门",
      },
    });
    // 每个制作台都从第 1 集排起，只有 sourceEpisodes 记录全剧集号。
    const episodes = [1, 2].map((episode) => ({
      episode,
      status: "待制作",
      credits: 10,
    }));
    await prisma.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        id,
        status: "COMPLETED",
        input: {
          userId,
          kind: "creation_agent",
          sourceKind: "serial_production_import",
          sourceWorkspaceId: workspace,
          sourceRunId: source,
          sourceDigest: "abc",
          sourceWorkspaceVersion: 1,
          sourceEpisodes: [{ episode: first }, { episode: first + 1 }],
        },
        output: {
          status: "ready",
          brief: { ...brief, episodeCount: 2 },
          result: { screenplayId: ws, episodes },
        },
      },
    });
    await prisma.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: { userId, kind: "creation_series_run", runId: id },
        output: { status: "awaiting_confirmation", episodes },
      },
    });
  }
  const read = async (thread = origin) =>
    (await readCreationConversation(userId, thread)).productionBatches;
  const initial = await read();
  expect(initial?.batches.map(({ first, last }) => [first, last])).toEqual([
    [1, 2],
    [3, 4],
  ]);
  expect(initial?.total).toBe(4);
  expect(initial?.credits).toBe(40);
  expect(initial?.quote).toBeTruthy();
  expect(await read(source)).toEqual(initial);
  expect(
    (await readCreationConversation(randomUUID(), origin)).productionBatches
  ).toBeUndefined();
  const confirm = {
    sourceId: source,
    total: 4,
    budget: 40,
    quote: initial!.quote!,
  };
  const submit = () => confirmProductionBatches(userId, confirm);
  await expect(
    confirmProductionBatches(randomUUID(), confirm)
  ).rejects.toMatchObject({ status: 409 });
  for (const invalid of [
    { budget: 39 },
    { total: 2 },
    { quote: "b".repeat(64) },
  ])
    await expect(
      confirmProductionBatches(userId, { ...confirm, ...invalid })
    ).rejects.toMatchObject({ status: 409 });
  await prisma.user.update({ where: { id: userId }, data: { credits: 35 } });
  await expect(submit()).rejects.toThrow("无法覆盖");
  await prisma.user.update({ where: { id: userId }, data: { credits: 99 } });
  const real = series.confirmLockedSeriesQuote;
  const second = vi
    .spyOn(series, "confirmLockedSeriesQuote")
    .mockImplementationOnce(real)
    .mockResolvedValueOnce({ text: "计划已变化" });
  try {
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    expect(second).toHaveBeenCalledTimes(2);
  } finally {
    second.mockRestore();
  }
  expect(await read()).toEqual(initial);
  const both = await Promise.allSettled([submit(), submit()]);
  expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await read())?.quote).toBeUndefined();
  for (const run of runs)
    expect((await series.readSeriesReceipt(userId, run))?.series?.status).toBe(
      "running"
    );
  await expect(submit()).rejects.toMatchObject({ status: 409 });
});
