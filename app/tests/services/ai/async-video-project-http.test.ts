import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { AIServiceConfig } from "@/types";

let server: Server;
let storage: string;
let base: string;
let media: Buffer;
let generate: typeof import("@/services/generation/segmented-video").generateSceneVideoSegmented;
let capability: typeof import("@/services/ai/video-capabilities").getVideoModelCapability;
const requests: Array<{
  path: string;
  method: string;
  authorization?: string;
  body?: unknown;
}> = [];
const taskIds: string[] = [];

beforeAll(async () => {
  storage = await mkdtemp(path.join(tmpdir(), "comic-async-video-test-"));
  const clip = path.join(storage, "fixture.mp4");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=160x120:r=10:d=2",
    "-an",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-pix_fmt",
    "yuv420p",
    clip,
  ]);
  media = await readFile(clip);
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const item = {
      path: req.url || "",
      method: req.method || "",
      authorization: req.headers.authorization,
      body: undefined as unknown,
    };
    if (chunks.length) item.body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push(item);
    if (req.url === "/v1/videos/generations" && req.method === "POST") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ task_id: "original-task" }));
    }
    if (req.url === "/v1/videos/generations/original-task") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ status: "succeeded" }));
    }
    if (req.url === "/v1/videos/original-task/content?index=0") {
      if (req.headers.authorization !== "Bearer integration-key") {
        res.statusCode = 401;
        return res.end();
      }
      res.setHeader("Content-Type", "video/mp4");
      return res.end(media);
    }
    if (req.url?.startsWith("/uploads/")) {
      res.setHeader("Content-Type", "video/mp4");
      return res.end(
        await readFile(path.join(storage, req.url.slice("/uploads/".length)))
      );
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  base = "http://127.0.0.1:" + address.port;
  vi.stubEnv("INTERNAL_API_ALLOWLIST", base);
  vi.stubEnv("APP_BASE_URL", base);
  vi.stubEnv("LOCAL_STORAGE_DIR", storage);
  vi.stubEnv("LOCAL_STORAGE_URL_PREFIX", "/uploads");
  vi.stubEnv("USE_LOCAL_STORAGE", "true");
  vi.stubEnv("R2_ENDPOINT", "");
  vi.stubEnv("R2_ACCESS_KEY_ID", "");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "");
  ({ generateSceneVideoSegmented: generate } =
    await import("@/services/generation/segmented-video"));
  ({ getVideoModelCapability: capability } =
    await import("@/services/ai/video-capabilities"));
}, 20_000);

afterAll(async () => {
  if (server)
    await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.unstubAllEnvs();
  if (storage) await rm(storage, { recursive: true, force: true });
});

describe("项目视频完整链路：真实 HTTP、鉴权、存储与编码", () => {
  it.each([true, false])(
    "通过现有 AI 门面及分段器生成并保存可解码 MP4，豁免裁剪=%s",
    async (exemptFromTrim) => {
      requests.length = 0;
      const config: AIServiceConfig = {
        apiKey: "integration-key",
        baseUrl: base,
        model: "gv6-grok-imagine-video-1.5",
        protocol: "openai",
        extraConfig: { videoApiMode: "async-generations" },
      };
      const result = await generate({
        imageUrl: "https://example.com/frame.jpg",
        requestedSeconds: 1,
        capability: capability("openai", config.model),
        prompts: ["blue scene"],
        config,
        userId: "owner",
        projectId: "project",
        sceneId: "scene",
        exemptFromTrim,
        onTaskSubmitted: async (taskId) => {
          taskIds.push(taskId);
        },
      });
      expect(result.isSelfHosted).toBe(true);
      expect(result.videoUrl).toMatch(/^\/uploads\/owner\/project\/videos\//);
      expect(result.videoUrl).not.toMatch(/data:|integration-key|content\?/);
      expect(taskIds).toContain("original-task");
      expect(requests.filter((r) => r.method === "POST")).toHaveLength(1);
      expect(requests[0].body).toMatchObject({
        duration: 1,
        resolution: "480p",
        model: config.model,
      });
      const file = path.join(
        storage,
        result.videoUrl.slice("/uploads/".length)
      );
      const probe = JSON.parse(
        execFileSync("ffprobe", [
          "-v",
          "error",
          "-show_entries",
          "format=duration:stream=codec_name,width,height",
          "-of",
          "json",
          file,
        ]).toString()
      );
      expect(probe.streams[0]).toMatchObject({
        codec_name: "h264",
        width: 160,
        height: 120,
      });
      const duration = Number(probe.format.duration);
      if (exemptFromTrim) {
        expect(duration).toBeCloseTo(2, 1);
      } else {
        // 现有 stream-copy 裁剪按包边界，10fps 的 B 帧可能多保留 0.2 秒。
        expect(duration).toBeGreaterThanOrEqual(1);
        expect(duration).toBeLessThanOrEqual(1.3);
        expect(result.measuredDurationSeconds).toBeCloseTo(duration, 2);
      }
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-threads",
        "1",
        "-i",
        file,
        "-f",
        "null",
        "-",
      ]);
    }
  );
});
