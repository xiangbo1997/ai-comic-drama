import { beforeEach, expect, it, vi } from "vitest";
const { trace, generation, end } = vi.hoisted(() => ({
  trace: vi.fn(),
  generation: vi.fn(),
  end: vi.fn(),
}));
vi.mock("@/lib/env", () => ({
  DEFAULT_LANGFUSE_FLUSH_AT: 1,
  getObservabilityEnv: () => ({
    LANGFUSE_PUBLIC_KEY: "test",
    LANGFUSE_SECRET_KEY: "test",
  }),
}));
vi.mock("langfuse", () => ({
  Langfuse: class {
    trace = trace;
  },
}));
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  trace.mockReturnValue({ generation });
  generation.mockReturnValue({ end });
});
it("writing traces suppress private reference/draft input and response but retain usage", async () => {
  const { observeLLM } = await import("@/lib/observability/langfuse");
  const result = await observeLLM(
    { name: "writing", input: ["PRIVATE_BOOK"], redactPayload: true },
    async () => "PRIVATE_SCRIPT",
    () => ({ output: "PRIVATE_SCRIPT", usage: { totalTokens: 123 } })
  );
  expect(result).toBe("PRIVATE_SCRIPT");
  expect(JSON.stringify(generation.mock.calls)).not.toContain("PRIVATE_BOOK");
  expect(JSON.stringify(end.mock.calls)).not.toContain("PRIVATE_SCRIPT");
  expect(end).toHaveBeenCalledWith(
    expect.objectContaining({ usage: { totalTokens: 123 } })
  );
});
it("private model error body cannot leak through trace status", async () => {
  const { observeLLM } = await import("@/lib/observability/langfuse");
  await expect(
    observeLLM(
      { name: "writing", input: "PRIVATE", redactPayload: true },
      async () => {
        throw Error("PRIVATE_UPSTREAM_BODY");
      }
    )
  ).rejects.toThrow("PRIVATE_UPSTREAM_BODY");
  expect(JSON.stringify(end.mock.calls)).not.toContain("PRIVATE_UPSTREAM_BODY");
});
