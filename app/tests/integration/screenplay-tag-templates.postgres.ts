import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/writing-tag-templates/route";
import { DELETE } from "@/app/api/writing-tag-templates/[id]/route";
import { prisma } from "@/lib/prisma";

const session = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/auth", () => ({
  auth: async () => (session.id ? { user: session } : null),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: async () => ({ success: true }) },
  rateLimitHeaders: () => ({}),
}));

const owner = randomUUID();
const other = randomUUID();
const url = "http://localhost/api/writing-tag-templates";
const request = (body?: unknown) =>
  new NextRequest(url, {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
const tag = "conflict:family:养老照护责任";

beforeAll(async () => {
  process.env.SCREENPLAY_WRITING_ENABLED = "true";
  await prisma.user.createMany({
    data: [owner, other].map((id) => ({ id, email: `${id}@example.test` })),
  });
});
afterAll(() => prisma.$disconnect());

it("写作模板需要登录并按账号隔离，重试复用同一快照", async () => {
  expect((await GET(request())).status).toBe(401);
  session.id = owner;
  const input = { name: "养老家庭短剧", tags: [tag, "conflict:family", tag] };
  const results = await Promise.all([
    POST(request(input)),
    POST(request(input)),
  ]);
  expect(results.map((result) => result.status)).toEqual([200, 200]);
  const [template, retry] = await Promise.all(
    results.map((result) => result.json())
  );
  expect(retry).toEqual(template);
  expect(template.tags).toEqual([tag]);
  expect(
    (await POST(request({ ...input, tags: ["conflict:family:婆媳矛盾"] })))
      .status
  ).toBe(409);
  expect(
    (await POST(request({ ...input, tags: ["not-in-library"] }))).status
  ).toBe(400);

  const deleteTemplate = () =>
    DELETE(new NextRequest(`${url}/${template.id}`, { method: "DELETE" }), {
      params: Promise.resolve({ id: template.id }),
    });
  session.id = other;
  expect(await (await GET(request())).json()).toEqual([]);
  expect((await deleteTemplate()).status).toBe(404);
  expect((await POST(request(input))).status).toBe(200);
  session.id = owner;
  expect(await (await GET(request())).json()).toEqual([template]);
  expect((await deleteTemplate()).status).toBe(200);
  expect(await (await GET(request())).json()).toEqual([]);
});
