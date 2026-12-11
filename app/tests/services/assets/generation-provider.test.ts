import { beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { safeFetch } from "@/lib/url-guard";
import {
  assetImageOptions,
  compileAssetImageRequest,
  submitAssetImageRequest,
} from "@/services/assets/generation-provider";
import type { AssetReferenceEntry } from "@/lib/assets/types";
vi.mock("@/lib/url-guard", () => ({ safeFetch: vi.fn() }));
const config = {
  apiKey: "private",
  baseUrl: "https://images.test/v1",
  protocol: "openai" as const,
  model: "gpt-image-1",
};
const bytes = Buffer.from("ref bytes");
const reference: AssetReferenceEntry = {
  assetId: "a",
  revisionId: "r",
  variantId: "v",
  mediaId: "m",
  contentHash: createHash("sha256").update(bytes).digest("hex"),
  role: "prop",
  purpose: "主参考",
  required: true,
  order: 0,
};
beforeEach(() => vi.clearAllMocks());
it("最终multipart含全部有序参考，不补人物锁脸词或静默切模型", async () => {
  const compiled = compileAssetImageRequest({
    prompt: "一只箱子",
    aspectRatio: "1:1",
    references: [reference],
    config,
  });
  vi.mocked(safeFetch).mockResolvedValue(
    new Response(JSON.stringify({ data: [{ b64_json: "eA==" }] }), {
      headers: { "x-request-id": "req-1", "content-type": "application/json" },
    })
  );
  const sent = vi.fn();
  const result = await submitAssetImageRequest(
    compiled,
    config,
    [{ entry: reference, bytes, mimeType: "image/png" }],
    { onActualSent: sent }
  );
  expect(safeFetch).toHaveBeenCalledTimes(1);
  const [url, init] = vi.mocked(safeFetch).mock.calls[0];
  expect(url).toBe("https://images.test/v1/images/edits");
  const form = init!.body as FormData;
  expect(form.get("model")).toBe("gpt-image-1");
  expect(form.get("prompt")).toBe("一只箱子");
  expect(form.getAll("image[]")).toHaveLength(1);
  expect(sent).toHaveBeenCalledOnce();
  expect(result.receipt.accepted).toBeNull();
  expect(result.receipt.actualSent).toEqual([reference]);
  expect(result.receipt.requestId).toBe("req-1");
});
it("超能力、缺参考和字节hash变化均在外发前拒绝", async () => {
  expect(() =>
    compileAssetImageRequest({
      prompt: "图",
      aspectRatio: "1:1",
      references: Array.from({ length: 5 }, (_, i) => ({
        ...reference,
        order: i,
      })),
      config,
    })
  ).toThrow("能力");
  const compiled = compileAssetImageRequest({
    prompt: "图",
    aspectRatio: "1:1",
    references: [reference],
    config,
  });
  await expect(submitAssetImageRequest(compiled, config, [])).rejects.toThrow(
    "参考"
  );
  await expect(
    submitAssetImageRequest(compiled, config, [
      { entry: reference, bytes: Buffer.from("wrong"), mimeType: "image/png" },
    ])
  ).rejects.toThrow("hash");
  expect(safeFetch).not.toHaveBeenCalled();
});
it("404编辑失败也不fallback、不传输重试、不暴露上游正文", async () => {
  const compiled = compileAssetImageRequest({
    prompt: "图",
    aspectRatio: "1:1",
    references: [reference],
    config,
  });
  vi.mocked(safeFetch).mockResolvedValue(
    new Response("secret api key leaked upstream", { status: 404 })
  );
  await expect(
    submitAssetImageRequest(compiled, config, [
      { entry: reference, bytes, mimeType: "image/png" },
    ])
  ).rejects.toThrow("HTTP 404");
  expect(safeFetch).toHaveBeenCalledTimes(1);
});
it("配置/模型变化阻断已确认编译，不偷换为另一个请求", async () => {
  const compiled = compileAssetImageRequest({
    prompt: "图",
    aspectRatio: "1:1",
    references: [],
    config,
  });
  await expect(
    submitAssetImageRequest(compiled, { ...config, model: "another" }, [])
  ).rejects.toThrow("配置");
  expect(safeFetch).not.toHaveBeenCalled();
});
it("grok私有参考不能伪传不受支持data URL；未知协议不可假支持", () => {
  expect(() =>
    compileAssetImageRequest({
      prompt: "图",
      aspectRatio: "1:1",
      references: [reference],
      config: { ...config, protocol: "grok", model: "grok-imagine-image" },
    })
  ).toThrow("私有");
  expect(() =>
    compileAssetImageRequest({
      prompt: "图",
      aspectRatio: "1:1",
      references: [],
      config: { ...config, protocol: "fal" },
    })
  ).toThrow("协议");
});
it("flow SSE一次提交按编译模型传全部内联参考，末尾帧无双换行也能读取", async () => {
  const flow = {
    ...config,
    protocol: "flow2api" as const,
    model: "gemini-3.0-pro-image-landscape",
  };
  const compiled = compileAssetImageRequest({
    prompt: "空景",
    aspectRatio: "9:16",
    references: [reference],
    config: flow,
  });
  vi.mocked(safeFetch).mockResolvedValue(
    new Response(
      'data: {"choices":[{"delta":{"content":"![image](https://result.test/a.png)"},"finish_reason":"stop"}]}',
      { headers: { "content-type": "text/event-stream" } }
    )
  );
  const result = await submitAssetImageRequest(compiled, flow, [
    { entry: reference, bytes, mimeType: "image/png" },
  ]);
  const init = vi.mocked(safeFetch).mock.calls[0][1]!;
  const body = JSON.parse(init.body as string);
  expect(body.model).toContain("portrait");
  expect(body.messages[0].content[0].image_url.url).toMatch(
    /^data:image\/png;base64,/
  );
  expect(result.output).toBe("https://result.test/a.png");
  expect(safeFetch).toHaveBeenCalledTimes(1);
});

it("候选画幅展示实际可请求的纵横像素，Flow 只声明方向", () => {
  expect(assetImageOptions(config)).toEqual([
    { value: "1:1", label: "1:1 方图", size: "1024x1024" },
    { value: "2:3", label: "2:3 竖图", size: "1024x1536" },
    { value: "3:2", label: "3:2 横图", size: "1536x1024" },
  ]);
  expect(assetImageOptions({ ...config, model: "dall-e-3" })[1]).toMatchObject({
    value: "4:7",
    size: "1024x1792",
  });
  const flow = assetImageOptions({
    ...config,
    protocol: "flow2api",
    model: "gemini-3.0-pro-image-portrait",
  });
  expect(flow).toContainEqual({
    value: "9:16",
    label: "竖图 · 尺寸以成图为准",
  });
  expect(flow.every((option) => !option.size)).toBe(true);
});

it("chatgpt2api 的图像模型提供网关支持的五种画幅", () => {
  const gateway = { ...config, model: "gpt-image-2.6" };
  const options = assetImageOptions(gateway);
  expect(options.map(({ value, size }) => [value, size])).toEqual([
    ["16:9", "1536x864"],
    ["9:16", "864x1536"],
    ["1:1", "1024x1024"],
    ["4:3", "1536x1152"],
    ["3:4", "1152x1536"],
  ]);
  for (const { value, size } of options) {
    expect(
      compileAssetImageRequest({
        prompt: "角色定妆照",
        aspectRatio: value,
        references: [],
        config: gateway,
        requestedSize: size,
      }).size
    ).toBe(size);
  }
  expect(
    compileAssetImageRequest({
      prompt: "历史资产计划",
      aspectRatio: "2:3",
      references: [],
      config: gateway,
      requestedSize: "1024x1536",
    }).size
  ).toBe("1024x1536");
});

it("GPT Image 2 六种画幅使用精确尺寸，历史计划继续使用原请求", async () => {
  const flexible = { ...config, model: "gpt-image-2" };
  const options = assetImageOptions(flexible);
  expect(options.map(({ value }) => value)).toEqual([
    "16:9",
    "9:16",
    "1:1",
    "3:2",
    "2:3",
    "21:9",
  ]);
  expect(options.map(({ size }) => size)).toEqual([
    "1536x864",
    "864x1536",
    "1024x1024",
    "1536x1024",
    "1024x1536",
    "1680x720",
  ]);
  const historic = compileAssetImageRequest({
    prompt: "图",
    aspectRatio: "9:16",
    references: [],
    config: flexible,
  });
  expect(historic.size).toBe("1024x1536");
  const compiled = compileAssetImageRequest({
    prompt: "图",
    aspectRatio: "21:9",
    references: [reference],
    config: flexible,
    requestedSize: "1680x720",
  });
  vi.mocked(safeFetch).mockResolvedValue(
    new Response(JSON.stringify({ data: [{ b64_json: "eA==" }] }))
  );
  await submitAssetImageRequest(compiled, flexible, [
    { entry: reference, bytes, mimeType: "image/png" },
  ]);
  expect(
    (vi.mocked(safeFetch).mock.calls[0][1]?.body as FormData).get("size")
  ).toBe("1680x720");
});
