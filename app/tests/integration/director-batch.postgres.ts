import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/timed-storyboard/route";
import { emptyTimedDocument } from "@/lib/timed-storyboard";
import { prisma } from "@/lib/prisma";
import { sweepDirectorBatches } from "@/services/storyboard/director-batch";

const stub = vi.hoisted(() => ({ owner: "", complete: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: stub.owner } }),
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({ model: "test", protocol: "openai" }),
}));
vi.mock("@/services/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ai")>()),
  chatCompletion: stub.complete,
}));
afterAll(() => prisma.$disconnect());

type Item = {
  episodeId: string;
  status: string;
  error?: string;
  stale?: boolean;
  adopted?: boolean;
  board?: { episodeId: string };
};
type Batch = { id: string; state: string; note?: string; items: Item[] };

const source = [1, 2, 3]
  .map((n) => `第${n}集\n${n}-1 老店${n}\n△她拿起信封${n}。`)
  .join("\n");
const document = { ...emptyTimedDocument, source };
let endpoint = "";
/** 指定集数的调用会抛错。 */
let broken = new Set<number>();
let calls: number[] = [];
let during: ((episode: number) => Promise<void>) | undefined;

const post = async (body: object) => {
  const response = await POST(
    new NextRequest(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
  return { status: response.status, body: await response.json() };
};
const read = async (boards = false): Promise<Batch> =>
  (
    await (
      await GET(
        new NextRequest(
          `${endpoint}&directorBatch=1${boards ? "&boards=1" : ""}`
        )
      )
    ).json()
  ).batch;
const until = async (check: (batch: Batch) => boolean) => {
  for (let i = 0; i < 100; i++) {
    const batch = await read();
    if (check(batch)) return batch;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`等待超时：${JSON.stringify(await read())}`);
};
const submit = (episodeIds = ["1", "2", "3"]) =>
  post({
    action: "direct-batch",
    expectedVersion: 1,
    episodeIds,
    settings: document.options,
    configId: "default",
    modelId: "",
  });

beforeEach(async () => {
  stub.owner = (
    await prisma.user.create({
      data: { email: `${randomUUID()}@example.invalid` },
    })
  ).id;
  endpoint = `http://localhost/api/timed-storyboard?board=batch-${randomUUID()}`;
  broken = new Set();
  calls = [];
  during = undefined;
  stub.complete.mockImplementation(async (messages) => {
    const { scenes } = JSON.parse(messages[1].content);
    const episode = Number(/信封(\d)/u.exec(messages[1].content)?.[1]);
    calls.push(episode);
    await during?.(episode);
    if (broken.has(episode)) throw new Error("模拟中断");
    return JSON.stringify({
      scenes: scenes.map((s: { id: string; units: { id: string }[] }) => ({
        id: s.id,
        anchor: "柜台",
        axis: "沿门框",
        purpose: {
          understand: "等信",
          visibleAction: "拆信封",
          change: "她不再犹豫",
        },
        shots: s.units.map(({ id }) => ({
          units: [id],
          visual: "她看向信封",
          shotSize: "中景",
          camera: "固定",
          lighting: "日光",
          sound: "风声",
          continuity: "手持信封",
          direction: {
            intent: "发现线索",
            focus: "信封",
            framingReason: "保留反应",
            cameraPosition: "左侧",
            axisSide: "A",
            performance: "抬头",
            cut: "回头时",
            role: "reaction",
            characters: [],
            props: [],
            performanceMs: 1500,
            pauseMs: 100,
          },
        })),
      })),
    });
  });
  expect(
    (await post({ action: "save", document, expectedVersion: 0 })).status
  ).toBe(200);
});

it("逐集执行，保留其他集的结果，继续时只重做失败的集", async () => {
  broken.add(2);
  const created = await submit();
  expect(created.status, JSON.stringify(created.body)).toBe(202);
  expect((await submit()).status).toBe(409);
  const first = await until(({ state }) => state === "done");
  expect(first.items.map(({ status }) => status)).toEqual([
    "ready",
    "failed",
    "ready",
  ]);
  expect(first.items[1].error).toContain("本集未拆完");

  broken.clear();
  calls = [];
  const resumed = await post({
    action: "control-batch",
    batchId: first.id,
    command: "resume",
  });
  expect(resumed.status, JSON.stringify(resumed.body)).toBe(200);
  await until(({ state }) => state === "done");
  expect(new Set(calls)).toEqual(new Set([2]));

  // 只采用第一集，第三集保存时改了设置之外的内容，不受影响。
  const ready = await read(true);
  expect(ready.items.every(({ board, stale }) => board && !stale)).toBe(true);
  const saved = await post({
    action: "save",
    expectedVersion: 1,
    document: { ...document, boards: [ready.items[0].board] },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect(
    (await read(true)).items.map(({ adopted, stale }) => [adopted, stale])
  ).toEqual([
    [true, false],
    [false, false],
    [false, false],
  ]);

  const owner = stub.owner;
  stub.owner = "someone-else";
  expect(await read()).toBeNull();
  stub.owner = owner;
});

it("执行中改过的集标为已有新修改，停止后不再提交下一集", async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  during = async (episode) => {
    if (episode === 1) await gate;
  };
  await submit(["1", "2"]);
  const running = await until(({ items }) => items[0].status === "running");
  await vi.waitFor(() => expect(calls).toContain(1));
  const edited = document.source.replace("拿起信封1", "撕开信封1");
  expect(
    (
      await post({
        action: "save",
        expectedVersion: 1,
        document: { ...document, source: edited },
      })
    ).status
  ).toBe(200);
  const stopped = await post({
    action: "control-batch",
    batchId: running.id,
    command: "stop",
  });
  expect(stopped.body.batch.state).toBe("stopped");
  release();
  await until(({ items }) => items[0].status === "ready");
  const batch = await read(true);
  expect(batch.state).toBe("stopped");
  expect(batch.items[0]).toMatchObject({ stale: true, adopted: false });
  expect(batch.items[1].status).toBe("pending");
  expect(calls).not.toContain(2);
});

it("连续两集失败后暂停", async () => {
  broken = new Set([1, 2, 3]);
  await submit();
  const batch = await until(({ state }) => state === "paused");
  expect(batch.items.map(({ status }) => status)).toEqual([
    "failed",
    "failed",
    "pending",
  ]);
  expect(batch.note).toContain("已暂停");
  expect(calls).not.toContain(3);
});

it("执行进程中断后由其他进程接手，不重做完成的集，也不重复调用结果不明的集", async () => {
  await submit(["1", "2", "3"]);
  const done = await until(({ state }) => state === "done");
  const row = await prisma.generationTask.findUniqueOrThrow({
    where: { id: done.id },
  });
  const output = row.output as {
    items: Array<{ taskId?: string; status: string }>;
  };
  // 还原成“第二集执行到一半进程退出，第三集没开始”的状态。
  const interrupted = output.items[1].taskId!;
  const old = new Date(Date.now() - 10 * 60_000);
  await prisma.generationTask.update({
    where: { id: interrupted },
    data: { status: "PROCESSING", output: {}, updatedAt: old, startedAt: old },
  });
  await prisma.generationTask.deleteMany({
    where: { id: output.items[2].taskId },
  });
  output.items[1].status = "running";
  output.items[2] = {
    ...output.items[2],
    status: "pending",
    taskId: undefined,
  };
  await prisma.generationTask.update({
    where: { id: done.id },
    data: {
      status: "PROCESSING",
      updatedAt: old,
      output: JSON.parse(
        JSON.stringify({ ...output, state: "running", owner: "dead-process" })
      ),
    },
  });
  calls = [];
  await sweepDirectorBatches();
  const batch = await until(({ state }) => state === "done");
  expect(batch.items.map(({ status }) => status)).toEqual([
    "ready",
    "unknown",
    "ready",
  ]);
  expect(new Set(calls)).toEqual(new Set([3]));
});

it("版本列表给出集数和总时长", async () => {
  await submit(["1"]);
  await until(({ state }) => state === "done");
  const { items } = await read(true);
  await post({
    action: "save",
    expectedVersion: 1,
    document: { ...document, boards: [items[0].board] },
  });
  const { versions } = await (
    await GET(new NextRequest(`${endpoint}&versions=1`))
  ).json();
  expect(versions).toMatchObject([
    { version: 2, episodes: 1 },
    { version: 1, episodes: 0, durationMs: 0 },
  ]);
  expect(versions[0].durationMs).toBeGreaterThan(0);
});
