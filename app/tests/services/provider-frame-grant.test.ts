import { describe, expect, it, vi } from "vitest";
import { issueProviderFrameGrant } from "@/services/assets/provider-frame-grant";
import { GET, HEAD } from "@/app/api/provider-frames/[token]/route";

const config = {
  protocol: "openai" as const,
  model: "sd11-seedance-2.0-fast",
  baseUrl: "https://cn-vapi.chuangxiangai.asia/v1",
  apiKey: "test",
};
const bytes = Buffer.from([255, 216, 255, 0, 1, 255, 217]);

describe("Seedance private frame grant", () => {
  it("serves one JPEG, exposes no cache, and revokes at completion", async () => {
    vi.stubEnv("APP_BASE_URL", "https://example.com");
    const grant = await issueProviderFrameGrant(bytes, config);
    try {
      const token = grant.url.split("/").at(-1)!;
      expect(token).toMatch(/^[a-f0-9]{64}$/);
      const context = { params: Promise.resolve({ token }) };
      const res = await GET(new Request(grant.url), context);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("content-type")).toBe("image/jpeg");
      expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes);
      const head = await HEAD(
        new Request(grant.url, { method: "HEAD" }),
        context
      );
      expect(head.headers.get("content-length")).toBe(String(bytes.length));
      expect((await head.arrayBuffer()).byteLength).toBe(0);
      const expires = Date.now() + 15 * 60_000 + 10;
      const clock = vi.spyOn(Date, "now").mockReturnValue(expires);
      try {
        expect((await GET(new Request(grant.url), context)).status).toBe(404);
      } finally {
        clock.mockRestore();
      }
      expect(
        (
          await GET(new Request(grant.url), {
            params: Promise.resolve({ token: "../" + token }),
          })
        ).status
      ).toBe(404);
      await grant.revoke();
      expect((await GET(new Request(grant.url), context)).status).toBe(404);
    } finally {
      await grant.revoke();
      vi.unstubAllEnvs();
    }
  });

  it("rejects alternate model origins and non-images before writing a grant", async () => {
    await expect(
      issueProviderFrameGrant(bytes, {
        ...config,
        baseUrl: "https://unapproved.example",
      })
    ).rejects.toThrow("无法使用");
    await expect(
      issueProviderFrameGrant(Buffer.from("not a JPEG"), config)
    ).rejects.toThrow("JPEG");
  });
});
