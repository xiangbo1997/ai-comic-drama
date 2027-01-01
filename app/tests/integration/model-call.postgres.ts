import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { withModelCallContext } from "@/services/ai/model-call";
import { performCreationCommand } from "@/services/creation-conversation-production";
import { directScene, project } from "./director-goal-fixture";

const network = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async (userId: string) => ({
    apiKey: "mock",
    baseUrl: "https://model.invalid",
    model: "writer",
    protocol: "openai",
    configId: "config-1",
    configOwnerId: userId,
  }),
}));
// 只替换网络层，文字调用入口和记录都走真实代码。
vi.mock("@/lib/url-guard", async (original) => ({
  ...(await original<typeof import("@/lib/url-guard")>()),
  safeFetch: network,
}));
afterAll(() => prisma.$disconnect());

const script = () =>
  [
    "第1集",
    ...Array.from({ length: 8 }, (_, i) =>
      [
        `1-${i + 1} 内 夜 钟表店`,
        "人物：小雪",
        "△小雪拿起旧表。",
        `小雪：这是第${i + 1}次了。`,
        "△小雪把旧表贴在耳边。",
        "小雪：它还在走。",
        "△小雪放下旧表，看向门口。",
        "小雪：我再修一回。",
      ].join("\n")
    ),
  ].join("\n");

it("A-177 第 6 场写不完切小后完成，每次请求各留一行，能按剧本查到", async () => {
  let rejected = false;
  network.mockImplementation(async (_url: string, init: { body: string }) => {
    const { messages } = JSON.parse(init.body);
    const [scene] = JSON.parse(messages[1].content).scenes;
    const cut = scene.id === "1-6" && scene.units.length > 3;
    let content = cut ? "半稿" : await directScene(messages);
    if (scene.id === "1-7" && !rejected) {
      rejected = true;
      content = '{"scenes":[]}';
    }
    return Response.json({
      choices: [
        { message: { content }, finish_reason: cut ? "length" : "stop" },
      ],
      usage: { prompt_tokens: 100, completion_tokens: cut ? 16384 : 800 },
    });
  });
  const works = await Promise.all([
    project(1, true, script),
    project(1, true, script),
  ]);
  const runs = await Promise.all(works.map((p) => p.run()));
  const taskIds = works.map(() => randomUUID());
  await Promise.all(
    works.map((p, i) =>
      withModelCallContext(
        { taskKind: "conversation", taskId: taskIds[i] },
        () =>
          performCreationCommand(
            p.userId,
            runs[i],
            { command: "storyboard", episode: 1 },
            randomUUID(),
            { message: "拆分镜", clipSec: 15 }
          )
      )
    )
  );
  expect(network.mock.calls.length).toBeGreaterThan(16);
  const read = (workspaceId: string) =>
    prisma.modelCall.findMany({
      where: { workspaceId },
      orderBy: { createdAt: "asc" },
    });
  await vi.waitFor(async () => {
    const all = (
      await Promise.all(works.map((p) => read(p.workspaceId)))
    ).flat();
    expect(all).toHaveLength(network.mock.calls.length);
    expect(all.some((row) => row.status === "RUNNING")).toBe(false);
    expect(all.filter((row) => row.rejected)).toHaveLength(1);
  });
  for (const [i, p] of works.entries()) {
    const rows = await read(p.workspaceId);
    expect(new Set(rows.map((r) => r.taskId))).toEqual(new Set([taskIds[i]]));
    expect(new Set(rows.map((r) => r.userId))).toEqual(new Set([p.userId]));
    expect(new Set(rows.map((r) => r.purpose))).toEqual(
      new Set(["storyboard_part"])
    );
    expect(rows.find((r) => r.status === "TRUNCATED")).toMatchObject({
      unit: expect.stringContaining("第 6/8 场"),
      model: "writer",
      finishReason: "length",
      outputTokens: 16384,
      outputChars: 2,
      maxTokens: expect.any(Number),
    });
    const text = JSON.stringify(rows);
    expect(text).not.toMatch(/旧表|半稿|它还在走/u);
  }
  const all = (await Promise.all(works.map((p) => read(p.workspaceId)))).flat();
  expect(all.find((r) => r.rejected)).toMatchObject({
    status: "OK",
    unit: expect.stringContaining("第 7/8 场"),
    rejected: expect.stringMatching(/^PLAN/u),
  });
});
