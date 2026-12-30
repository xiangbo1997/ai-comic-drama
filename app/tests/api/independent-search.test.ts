import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, PUT, POST, DELETE } from "@/app/api/ai-models/search/route";
import { POST as models } from "@/app/api/ai-models/search/models/route";
import { decrypt, encrypt } from "@/lib/encryption";
import { SearchResponseError } from "@/services/ai/search-response";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  after: vi.fn(),
  search: vi.fn(),
  fetch: vi.fn(),
  table: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("@/lib/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/prisma", () => ({ prisma: { userSearchConfig: m.table } }));
vi.mock("@/services/ai/web-search", () => ({ searchWebWithModel: m.search }));
vi.mock("@/lib/url-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/url-guard")>()),
  safeFetch: m.fetch,
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: m.after,
}));
const baseUrl = "https://gateway.example/v1";
const fields = {
  baseUrl,
  model: "research",
  reasoningEffort: "auto",
  isEnabled: true,
};
const updatedAt = "2026-12-01T00:00:00.000Z";
const key = "testing-only-credential";
function request(body: unknown) {
  return new Request("https://app.example/api/ai-models/search", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
function row() {
  const { encrypted, iv } = encrypt(key);
  return {
    ...fields,
    userId: "owner",
    apiKey: encrypted,
    apiKeyIv: iv,
    updatedAt: new Date(updatedAt),
    lastTestedAt: new Date(updatedAt),
    testStatus: "SUCCESS",
    testMessage: "passed",
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
  vi.stubEnv("INTERNAL_API_ALLOWLIST", "");
  m.auth.mockResolvedValue({ user: { id: "owner" } });
  m.table.findUnique.mockResolvedValue(row());
  m.table.update.mockImplementation(async ({ data }) => ({
    ...row(),
    ...data,
  }));
  m.table.create.mockImplementation(async ({ data }) => ({
    ...row(),
    ...data,
  }));
});
afterEach(() => vi.unstubAllEnvs());
it("anonymous requests cannot read, mutate, probe or list credentials", async () => {
  m.auth.mockResolvedValue(null);
  for (const fn of [GET, PUT, POST, DELETE, models])
    expect((await fn(request({}))).status).toBe(401);
  expect(m.table.findUnique).not.toHaveBeenCalled();
  expect(m.fetch).not.toHaveBeenCalled();
});
it("creates a separately encrypted credential, accepts the pasted directory URL, and returns only masked fields", async () => {
  m.table.findUnique.mockResolvedValue(null);
  const r = await PUT(
    request({
      ...fields,
      baseUrl: baseUrl + "/models",
      updatedAt: null,
      apiKey: key,
      userId: "other",
      testStatus: "SUCCESS",
    })
  );
  expect(r.status).toBe(200);
  const input = m.table.create.mock.calls[0][0].data;
  expect(input).toMatchObject({ ...fields, userId: "owner" });
  expect(input.testStatus).toBeUndefined();
  expect(decrypt(input.apiKey, input.apiKeyIv)).toBe(key);
  const result = await r.json();
  expect(result.config.apiKeyMasked).toContain("***");
  expect(JSON.stringify(result)).not.toContain(key);
  expect(JSON.stringify(result)).not.toContain(input.apiKey);
  expect(result.config.userId).toBeUndefined();
  expect(result.config.apiKeyIv).toBeUndefined();
});
it("changing the model retains the original credential but clears its test evidence", async () => {
  const r = await PUT(request({ ...fields, updatedAt, model: "new-1.0" }));
  expect((await r.json()).config).toMatchObject({
    model: "new-1.0",
    testMessage: null,
    testStatus: null,
    lastTestedAt: null,
  });
  const write = m.table.update.mock.calls[0][0];
  expect(write.where).toEqual({
    userId: "owner",
    updatedAt: new Date(updatedAt),
  });
  expect(write.data.apiKey).toBeUndefined();
  expect(write.data.apiKeyIv).toBeUndefined();
});
it.each([
  "https://other.example/v1",
  "https://gateway.example/v1/other",
  "http://127.0.0.1/v1",
  "https://user:pass@gateway.example",
  "https://example.org?key=bad",
])("不会将旧密钥发送或保存到变更后的网关 %s", async (changed) => {
  expect(
    (await PUT(request({ ...fields, updatedAt, baseUrl: changed }))).status
  ).toBe(400);
  expect((await models(request({ baseUrl: changed }))).status).toBe(400);
  expect(m.fetch).not.toHaveBeenCalled();
  expect(m.table.update).not.toHaveBeenCalled();
});
it("lists models only with the owner's matching gateway and does not issue search proof", async () => {
  m.fetch.mockResolvedValue(
    Response.json({
      data: [
        { id: "research" },
        { id: "research" },
        { id: "bad id" },
        { id: "small" },
      ],
    })
  );
  expect(await (await models(request({ baseUrl }))).json()).toEqual({
    models: ["research", "small"],
  });
  expect(m.fetch).toHaveBeenCalledWith(
    baseUrl + "/models",
    expect.objectContaining({ headers: { Authorization: "Bearer " + key } })
  );
  expect(m.table.findUnique).toHaveBeenCalledWith({
    where: { userId: "owner" },
  });
  expect(m.table.update).not.toHaveBeenCalled();
});
it("claims a version once, reports progress on refresh, binds the result to that version", async () => {
  const pending = (await (await POST(request({ updatedAt }))).json()).config;
  expect(pending.testStatus).toBe("PENDING");
  m.table.findUnique.mockResolvedValue({
    ...row(),
    testStatus: "PENDING",
    updatedAt: new Date(pending.updatedAt),
  });
  expect((await (await GET()).json()).config.testStatus).toBe("PENDING");
  expect((await POST(request({ updatedAt: pending.updatedAt }))).status).toBe(
    409
  );
  expect(m.after).toHaveBeenCalledTimes(1);
  m.search.mockResolvedValue({ toolCalls: 1, sources: [{}] });
  await m.after.mock.calls[0][0]();
  expect(m.search).toHaveBeenCalledWith(
    expect.objectContaining({ apiKey: key, model: fields.model, baseUrl }),
    expect.any(String)
  );
  const completion = m.table.updateMany.mock.calls[0][0];
  expect(completion.where).toEqual({
    userId: "owner",
    updatedAt: new Date(pending.updatedAt),
    testStatus: "PENDING",
  });
  expect(completion.data.testStatus).toBe("SUCCESS");
  expect(completion.data.updatedAt).toEqual(completion.data.lastTestedAt);
});
it.each([new Error(key), new SearchResponseError("限流（HTTP 429）")])(
  "errors persist safely and affect only the search row",
  async (error) => {
    m.search.mockRejectedValue(error);
    await POST(request({ updatedAt }));
    await m.after.mock.calls[0][0]();
    const { data } = m.table.updateMany.mock.calls[0][0];
    expect(data.testStatus).toBe("FAILED");
    expect(data.testMessage).not.toContain(key);
    if (error instanceof SearchResponseError)
      expect(data.testMessage).toContain("429");
  }
);
it("expired pending tests can be retried and a stale editor cannot delete the new revision", async () => {
  m.table.findUnique.mockResolvedValue({
    ...row(),
    testStatus: "PENDING",
    updatedAt: new Date(Date.now() - 250000),
  });
  const expired = (await (await GET()).json()).config;
  expect(expired.testStatus).toBe("FAILED");
  expect((await DELETE(request({ updatedAt }))).status).toBe(409);
  expect((await DELETE(request({ updatedAt: expired.updatedAt }))).status).toBe(
    200
  );
  expect(m.table.delete).toHaveBeenCalledWith({
    where: { userId: "owner", updatedAt: new Date(expired.updatedAt) },
  });
});
