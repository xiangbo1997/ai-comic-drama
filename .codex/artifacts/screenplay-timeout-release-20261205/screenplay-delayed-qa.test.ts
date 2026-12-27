import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { chatCompletion } from "@/services/ai";

it("一次真实 HTTP 调用读取第 329 秒才返回的正文", async () => {
  let calls = 0;
  let clientClosedEarly = false;
  const server = createServer((request, response) => {
    calls++;
    request.resume();
    const reply = setTimeout(() => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: "慢响应已读取" } }],
      }));
    }, 329_000);
    response.on("close", () => {
      clearTimeout(reply);
      clientClosedEarly = !response.writableFinished;
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const previous = process.env.INTERNAL_API_ALLOWLIST;
  process.env.INTERNAL_API_ALLOWLIST = origin;
  try {
    const start = performance.now();
    const text = await chatCompletion([{ role: "user", content: "QA" }], {
      config: { baseUrl: origin, model: "test", protocol: "openai", apiKey: "qa" },
      disableRetries: true,
      timeoutMs: 660_000,
    });
    expect(text).toBe("慢响应已读取");
    expect(performance.now() - start).toBeGreaterThan(328_000);
    expect(calls).toBe(1);
    expect(clientClosedEarly).toBe(false);
  } finally {
    if (previous === undefined) delete process.env.INTERNAL_API_ALLOWLIST;
    else process.env.INTERNAL_API_ALLOWLIST = previous;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 365_000);
