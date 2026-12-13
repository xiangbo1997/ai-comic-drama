import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/writing-tag-templates/route";
import { DELETE, PATCH } from "@/app/api/writing-tag-templates/[id]/route";
import { prisma } from "@/lib/prisma";
import { CARE_AND_DIGNITY_TAG_TEMPLATE } from "@/lib/screenplay/tag-presets";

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

it("保留迁移前标签，无损保存推荐模板并验证编辑归属和版本", async () => {
  await prisma.$executeRaw`INSERT INTO "WritingTagTemplate"
    (id, "userId", name, tags) VALUES
    (${randomUUID()}, ${owner}, '升级前家庭剧', ARRAY['world:reality:家庭伦理', ${tag}])`;
  const legacy = await prisma.writingTagTemplate.findUniqueOrThrow({
    where: { userId_name: { userId: owner, name: "升级前家庭剧" } },
  });
  expect(legacy.tags).toEqual(["world:reality:家庭伦理", tag]);
  expect(legacy.updatedAt).toEqual(legacy.createdAt);
  expect(legacy.primaryConflictTag).toBeNull();

  session.id = owner;
  const input = { ...CARE_AND_DIGNITY_TAG_TEMPLATE, name: "养老反击副本" };
  const created = await POST(request(input));
  expect(created.status).toBe(200);
  const original = await created.json();
  expect(original.primaryConflictTag).toBe(tag);
  expect(original.tags).toHaveLength(30);
  expect(original.storyPositioning).toContain("合法方式");
  const update = (expectedUpdatedAt: string) =>
    PATCH(
      new NextRequest(`${url}/${original.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedUpdatedAt,
          template: { ...input, name: "家庭照护与尊严" },
        }),
      }),
      { params: Promise.resolve({ id: original.id }) }
    );
  session.id = other;
  expect((await update(original.updatedAt)).status).toBe(404);
  session.id = owner;
  const changed = await update(original.updatedAt);
  expect(changed.status).toBe(200);
  const renamed = await changed.json();
  expect(renamed.name).toBe("家庭照护与尊严");
  expect(renamed.tags).toEqual(original.tags);
  expect(renamed.createdAt).toBe(original.createdAt);
  expect(renamed.updatedAt).not.toBe(original.updatedAt);
  expect((await update(original.updatedAt)).status).toBe(409);
});
