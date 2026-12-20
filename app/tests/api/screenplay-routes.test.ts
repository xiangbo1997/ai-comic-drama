import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import * as builtinCatalog from "@/app/api/admin/writing-skills/route";
import * as personalCatalog from "@/app/api/writing-skills/personal/route";
import * as personalStore from "@/services/screenplay/personal-skills";
import { GET, POST } from "@/app/api/screenplays/route";
import {
  GET as detail,
  PATCH,
  POST as command,
} from "@/app/api/screenplays/[...path]/route";
import * as store from "@/services/screenplay/store";
import * as history from "@/services/screenplay/history";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/admin", () => ({
  requireAdmin: vi.fn(async () => ({
    response: new Response(null, { status: 403 }),
  })),
}));
vi.mock("@/services/screenplay/personal-skills", () => ({
  listPersonalWritingSkills: vi.fn(async () => []),
  savePersonalWritingSkill: vi.fn(async () => ({})),
  deletePersonalWritingSkill: vi.fn(async () => ({})),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: vi.fn(async () => ({ success: true })) },
  rateLimitHeaders: vi.fn(() => ({})),
}));
vi.mock("@/services/screenplay/store", () => ({
  listWritingWorkspaces: vi.fn(async () => []),
  createWritingWorkspace: vi.fn(async () => ({ id: "w1" })),
  readWritingWorkspace: vi.fn(async () => ({ id: "w1" })),
  updateWritingWorkspace: vi.fn(),
  editWritingArtifact: vi.fn(),
  saveWritingArtifactDraft: vi.fn(async () => ({ id: "w1" })),
  saveWritingScriptDraft: vi.fn(async () => ({ id: "w1" })),
  startWritingJob: vi.fn(),
  confirmWritingRequirements: vi.fn(async () => ({ id: "w1" })),
  applyWritingRequirementsSuggestions: vi.fn(async () => ({ id: "w1" })),
  pauseWritingWorkspace: vi.fn(),
  resumeWritingWorkspace: vi.fn(),
  addWritingReference: vi.fn(),
  readWritingReference: vi.fn(),
  deleteWritingReference: vi.fn(),
}));
vi.mock("@/services/screenplay/history", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/screenplay/history")>()),
  readWritingHistory: vi.fn(async () => ({ revisions: [], nextCursor: null })),
  restoreWritingRevision: vi.fn(async () => ({ id: "w1", version: 3 })),
}));
vi.mock("@/services/screenplay/export", () => ({
  exportWritingDocument: vi.fn(),
}));
vi.mock("@/services/screenplay/handoff", () => ({
  handoffWritingUnit: vi.fn(),
}));
const req = (
  path = "/api/screenplays",
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {}
) =>
  new NextRequest("https://comic.cloudsentryai.com" + path, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
beforeEach(() => {
  vi.clearAllMocks();
  process.env.SCREENPLAY_WRITING_ENABLED = "true";
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
});
it("all writing access requires authentication before reading workspaces", async () => {
  vi.mocked(auth).mockResolvedValue(null as never);
  expect((await GET(req())).status).toBe(401);
  expect(
    (
      await detail(req("/api/screenplays/w1"), {
        params: Promise.resolve({ path: ["w1"] }),
      })
    ).status
  ).toBe(401);
  expect(store.listWritingWorkspaces).not.toHaveBeenCalled();
  expect(store.readWritingWorkspace).not.toHaveBeenCalled();
});
it("首稿接口以会话账号保存原文，包括换行和尾部空白", async () => {
  const text = "\n1-1 内 日 店\n△林秀兰推开木门。\n林秀兰：开门了。\n ";
  const body = { unitKey: "e1", expectedVersion: 2, text };
  const result = await command(
    req("/api/screenplays/w1/script-draft", "POST", body),
    {
      params: Promise.resolve({ path: ["w1", "script-draft"] }),
    }
  );
  expect(result.status).toBe(200);
  expect(store.saveWritingScriptDraft).toHaveBeenCalledWith(
    "owner",
    "w1",
    body
  );
});

it("session owner is passed to store, body cannot select another user", async () => {
  const settings = {
    ...defaultWritingSettings(),
    requirements: "一位母亲重建老字号",
  };
  expect(
    (
      await POST(
        req(undefined, "POST", {
          title: "老字号",
          settings,
          operationId: "create-one",
          userId: "victim",
        })
      )
    ).status
  ).toBe(200);
  expect(store.createWritingWorkspace).toHaveBeenCalledWith(
    "owner",
    expect.not.objectContaining({ userId: "victim" })
  );
});
it("cross-origin mutation and over-limit bodies are rejected before persistence", async () => {
  expect(
    (await POST(req(undefined, "POST", {}, { origin: "https://evil.example" })))
      .status
  ).toBe(403);
  expect(
    (await POST(req(undefined, "POST", {}, { "content-length": "3000000" })))
      .status
  ).toBe(413);
  expect(store.createWritingWorkspace).not.toHaveBeenCalled();
});
it("invalid job action cannot dispatch model calls", async () => {
  const response = await command(
    req("/api/screenplays/w1/jobs", "POST", { action: "generate-video" }),
    { params: Promise.resolve({ path: ["w1", "jobs"] }) }
  );
  expect(response.status).toBe(400);
  expect(store.startWritingJob).not.toHaveBeenCalled();
});

it("requirements commands bind the authenticated owner to explicit versions and choices", async () => {
  const post = (resource: string, body: unknown) =>
    command(req(`/api/screenplays/w1/${resource}`, "POST", body), {
      params: Promise.resolve({ path: ["w1", resource] }),
    });
  const confirmation = { expectedVersion: 4, revisionId: "draft-2" };
  const adoption = {
    expectedVersion: 4,
    candidateRevisionId: "candidate-2",
    suggestionIds: ["suggestion-1"],
  };
  expect(
    (
      await post("requirements-baseline", {
        ...confirmation,
        userId: "other",
      })
    ).status
  ).toBe(200);
  expect(store.confirmWritingRequirements).toHaveBeenCalledWith(
    "owner",
    "w1",
    confirmation
  );
  expect((await post("requirements-suggestions", adoption)).status).toBe(200);
  expect(store.applyWritingRequirementsSuggestions).toHaveBeenCalledWith(
    "owner",
    "w1",
    adoption
  );
  expect(
    (await post("requirements-suggestions", { ...adoption, suggestionIds: [] }))
      .status
  ).toBe(400);
  expect(store.applyWritingRequirementsSuggestions).toHaveBeenCalledTimes(1);
});

it("reference replacement is versioned and routed to the authenticated owner", async () => {
  vi.mocked(store.addWritingReference).mockResolvedValue({
    id: "new-ref",
  } as never);
  const context = { params: Promise.resolve({ path: ["w1", "references"] }) };
  const input = {
    title: "新原文",
    text: "第一章\n旧店重新开门。",
    replaceId: "old-ref",
  };
  expect(
    (
      await command(
        req("/api/screenplays/w1/references", "POST", input),
        context
      )
    ).status
  ).toBe(400);
  expect(store.addWritingReference).not.toHaveBeenCalled();
  const versioned = { ...input, expectedVersion: 7 };
  expect(
    (
      await command(
        req("/api/screenplays/w1/references", "POST", versioned),
        context
      )
    ).status
  ).toBe(200);
  expect(store.addWritingReference).toHaveBeenCalledWith(
    "owner",
    "w1",
    versioned
  );
});
it("artifact edits cannot forge reviewer approval and require server revision", async () => {
  await PATCH(
    req("/api/screenplays/w1/artifacts", "PATCH", {
      artifactId: "a1",
      expectedVersion: 2,
      text: "手写正文",
      pass: true,
      review: { status: "pass" },
    }),
    { params: Promise.resolve({ path: ["w1", "artifacts"] }) }
  );
  expect(store.editWritingArtifact).toHaveBeenCalledWith("owner", "w1", {
    artifactId: "a1",
    expectedVersion: 2,
    text: "手写正文",
  });
});
it("disabled feature returns503 without dispatch", async () => {
  process.env.SCREENPLAY_WRITING_ENABLED = "false";
  expect((await GET(req())).status).toBe(503);
  expect(store.listWritingWorkspaces).not.toHaveBeenCalled();
});

it("history is private and forwards only validated cursor parameters", async () => {
  const response = await detail(
    req("/api/screenplays/w1/history?artifactId=a1&cursor=r2&limit=5"),
    { params: Promise.resolve({ path: ["w1", "history"] }) }
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(history.readWritingHistory).toHaveBeenCalledWith("owner", "w1", {
    artifactId: "a1",
    cursor: "r2",
    limit: 5,
  });
  const invalid = await detail(
    req("/api/screenplays/w1/history?artifactId=a1&limit=200"),
    { params: Promise.resolve({ path: ["w1", "history"] }) }
  );
  expect(invalid.status).toBe(400);
  expect(history.readWritingHistory).toHaveBeenCalledTimes(1);
});
it("restore requires authentication, same origin and a positive workspace version", async () => {
  const ctx = { params: Promise.resolve({ path: ["w1", "restore"] }) };
  vi.mocked(auth).mockResolvedValue(null as never);
  expect(
    (
      await command(
        req("/api/screenplays/w1/restore", "POST", {
          artifactId: "a1",
          revisionId: "r1",
          expectedVersion: 2,
        }),
        ctx
      )
    ).status
  ).toBe(401);
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
  expect(
    (
      await command(
        req(
          "/api/screenplays/w1/restore",
          "POST",
          { artifactId: "a1", revisionId: "r1", expectedVersion: 2 },
          { origin: "https://evil.example" }
        ),
        ctx
      )
    ).status
  ).toBe(403);
  expect(
    (
      await command(
        req("/api/screenplays/w1/restore", "POST", {
          artifactId: "a1",
          revisionId: "r1",
          expectedVersion: 0,
        }),
        ctx
      )
    ).status
  ).toBe(400);
  expect(history.restoreWritingRevision).not.toHaveBeenCalled();
  expect(
    (
      await command(
        req("/api/screenplays/w1/restore", "POST", {
          artifactId: "a1",
          revisionId: "r1",
          expectedVersion: 2,
        }),
        ctx
      )
    ).status
  ).toBe(200);
  expect(history.restoreWritingRevision).toHaveBeenCalledWith("owner", "w1", {
    artifactId: "a1",
    revisionId: "r1",
    expectedVersion: 2,
  });
});

it("job API preserves explicit Part scope and null full-run reset, rejects empty scope", async () => {
  vi.mocked(store.startWritingJob).mockResolvedValue({ id: "w1" } as never);
  const path = "/api/screenplays/w1/jobs";
  const context = { params: Promise.resolve({ path: ["w1", "jobs"] }) };
  const body = {
    action: "script",
    artifactKind: "script",
    unitKey: "e2",
    expectedVersion: 3,
    idempotencyKey: "part-2",
    auto: true,
    scope: { planRevisionId: "plan-v1", unitKeys: ["e2"] },
  };
  expect((await command(req(path, "POST", body), context)).status).toBe(200);
  expect(store.startWritingJob).toHaveBeenLastCalledWith("owner", "w1", body);
  expect(
    (
      await command(
        req(path, "POST", { ...body, idempotencyKey: "full-run", scope: null }),
        context
      )
    ).status
  ).toBe(200);
  expect(store.startWritingJob).toHaveBeenLastCalledWith("owner", "w1", {
    ...body,
    idempotencyKey: "full-run",
    scope: null,
  });
  expect(
    (
      await command(
        req(path, "POST", { ...body, scope: { ...body.scope, unitKeys: [] } }),
        context
      )
    ).status
  ).toBe(400);
  expect(store.startWritingJob).toHaveBeenCalledTimes(2);
});

it("内置 Skill 的增删改查均需管理员", async () => {
  const path = "/api/admin/writing-skills";
  expect((await builtinCatalog.GET(req(path))).status).toBe(403);
  expect((await builtinCatalog.POST(req(path, "POST", {}))).status).toBe(403);
  expect((await builtinCatalog.PATCH(req(path, "PATCH", {}))).status).toBe(403);
  expect((await builtinCatalog.DELETE(req(path, "DELETE", {}))).status).toBe(
    403
  );
});

it("个人 Skill 库操作按当前登录账号执行", async () => {
  const path = "/api/writing-skills/personal";
  const id = "0dae2cdd-cdfa-498c-a614-e5b0e1972883";
  const input = { name: "动作", content: "用动作交代选择。" };
  expect((await personalCatalog.GET(req(path))).status).toBe(200);
  expect(personalStore.listPersonalWritingSkills).toHaveBeenCalledWith("owner");
  expect(
    (
      await personalCatalog.POST(
        req(path, "POST", { ...input, userId: "other" })
      )
    ).status
  ).toBe(200);
  expect(personalStore.savePersonalWritingSkill).toHaveBeenCalledWith(
    "owner",
    input
  );
  expect(
    (await personalCatalog.PATCH(req(path, "PATCH", { ...input, id }))).status
  ).toBe(400);
  expect(
    (
      await personalCatalog.DELETE(
        req(
          path,
          "DELETE",
          { id, expectedVersion: 1 },
          { origin: "https://other.example" }
        )
      )
    ).status
  ).toBe(403);
  expect(personalStore.deletePersonalWritingSkill).not.toHaveBeenCalled();
  expect(
    (
      await personalCatalog.DELETE(
        req(path, "DELETE", { id, expectedVersion: 1 })
      )
    ).status
  ).toBe(200);
  expect(personalStore.deletePersonalWritingSkill).toHaveBeenCalledWith(
    "owner",
    id,
    1
  );
});

it("首稿请求只允许手动创作阶段并按会话归属写入", async () => {
  const body = {
    unitKey: "global",
    kind: "skeleton",
    expectedVersion: 3,
    text: "  林秀兰保住老店。\n",
  };
  const send = (input: unknown) =>
    command(req("/api/screenplays/w1/artifact-draft", "POST", input), {
      params: Promise.resolve({ path: ["w1", "artifact-draft"] }),
    });
  for (const invalid of [
    { kind: "idea" },
    { kind: "script" },
    { text: " " },
    { expectedVersion: 0 },
  ])
    expect((await send({ ...body, ...invalid })).status).toBe(400);
  expect(
    (await send({ ...body, userId: "other", confirmed: true })).status
  ).toBe(200);
  expect(store.saveWritingArtifactDraft).toHaveBeenCalledExactlyOnceWith(
    "owner",
    "w1",
    body
  );
});
