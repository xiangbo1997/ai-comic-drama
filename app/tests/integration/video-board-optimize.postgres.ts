import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { chatCompletion } from "@/services/ai";
import { POST, GET } from "@/app/api/projects/[id]/video-board/optimize/route";
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: vi.fn(async () => ({ success: true })) },
  rateLimitHeaders: vi.fn(),
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({ model: "fixture" })),
}));
vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
vi.mock("@/lib/content-safety", () => ({
  contentSafetyMiddleware: vi.fn(async () => ({ safe: true })),
}));
let userId: string, projectId: string;
const prompt =
  "初始站位：林秀兰在西侧。\n镜头一：中景。\n台词（林秀兰）：你好。";
const candidate = prompt.replace("镜头一：中景。", "镜头一：中景。缓慢推近。");
const post = (body: Record<string, unknown>) =>
  POST(
    new NextRequest(
      "http://localhost/api/projects/" + projectId + "/video-board/optimize",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, references: [], ...body }),
      }
    ),
    { params: Promise.resolve({ id: projectId }) }
  );
const get = (operationId: string) =>
  GET(
    new NextRequest(
      "http://localhost/api/projects/" +
        projectId +
        "/video-board/optimize?operationId=" +
        operationId
    ),
    { params: Promise.resolve({ id: projectId }) }
  );
beforeEach(async () => {
  const u = await prisma.user.create({
    data: { email: randomUUID() + "@optimize.test" },
  });
  userId = u.id;
  const p = await prisma.project.create({
    data: { userId, title: "优化验收" },
  });
  projectId = p.id;
  vi.mocked(auth).mockResolvedValue({ user: { id: userId } } as never);
  vi.mocked(chatCompletion).mockReset().mockResolvedValue(candidate);
});
afterAll(() => prisma.$disconnect());
it("候选原文保护与同请求重放，读取回执不重复调用模型", async () => {
  const operationId = randomUUID();
  const first = await post({ operationId });
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({
    status: "COMPLETED",
    prompt: candidate,
  });
  expect((await post({ operationId })).status).toBe(200);
  expect((await get(operationId)).status).toBe(200);
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  expect((await post({ operationId, instruction: "changed" })).status).toBe(
    409
  );
  vi.mocked(chatCompletion).mockResolvedValue(prompt.replace("西侧", "东侧"));
  expect((await post({ operationId: randomUUID() })).status).toBe(422);
});
it("请求处理中可刷新读取，外部未知不会重投，过期回执明确待核对", async () => {
  let finish!: (value: string) => void;
  vi.mocked(chatCompletion).mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      })
  );
  const operationId = randomUUID();
  const pending = post({ operationId });
  await vi.waitFor(() => expect(chatCompletion).toHaveBeenCalledTimes(1));
  expect(await (await get(operationId)).json()).toMatchObject({
    status: "PROCESSING",
  });
  expect((await post({ operationId })).status).toBe(409);
  finish(candidate);
  expect((await pending).status).toBe(200);
  vi.mocked(chatCompletion).mockRejectedValue(new Error("connection lost"));
  const unknown = randomUUID();
  expect((await post({ operationId: unknown })).status).toBe(409);
  expect(await (await get(unknown)).json()).toMatchObject({
    status: "UNKNOWN",
  });
  await post({ operationId: unknown });
  expect(chatCompletion).toHaveBeenCalledTimes(2);
  await prisma.$executeRaw`UPDATE "VideoBoardOptimization" SET status='PROCESSING',"createdAt"=now()-interval '5 minutes' WHERE "operationId"=${unknown}`;
  expect(await (await get(unknown)).json()).toMatchObject({
    status: "UNKNOWN",
  });
});
it("读取失败、未登录和他人作品无权限，回执不会向其他用户暴露", async () => {
  expect((await get(randomUUID())).status).toBe(404);
  const op = randomUUID();
  await post({ operationId: op });
  vi.mocked(auth).mockResolvedValue({ user: { id: "other" } } as never);
  expect((await get(op)).status).toBe(404);
  vi.mocked(auth).mockResolvedValue(null as never);
  expect((await get(op)).status).toBe(401);
});
