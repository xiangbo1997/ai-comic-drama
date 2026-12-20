import { it, expect, vi, afterEach } from "vitest";
import {
  checkReadableProp,
  expectedPropText,
} from "@/services/assistant-execution/series-text";
const visual =
  "把回单推过去。仅实物上可辨「收款人 林建平」、「80,000 元」，姓名不代表本人出镜。";
const config = {
  protocol: "openai" as const,
  apiKey: "test",
  baseUrl: "https://example.invalid",
  model: "vision",
};
afterEach(() => vi.unstubAllGlobals());
it("只对场记列明的实物文字要求逐字核对", () => {
  expect(expectedPropText(visual)).toEqual(["收款人 林建平", "80,000 元"]);
  expect(expectedPropText("他提到「王大明」")).toEqual([]);
});
it.each([
  ["收款人 林建平 ８０，０００元", true],
  ["收款人林建平 80,00元", false],
  ["收款人林桂芳 80,000元", false],
  ["收款人林建平 180,000元", false],
  ["", false],
] as const)("检查票据 %s，不给模型目标答案", async (text, ok) => {
  const f = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify({ frames: [text] }) } }],
    }),
  });
  vi.stubGlobal("fetch", f);
  const note = await checkReadableProp(
    visual,
    ["https://example.invalid/img.png"],
    config
  );
  expect(!note).toBe(ok);
  expect(f.mock.calls[0][1].body).not.toContain("林建平");
});
it("不同帧只拍到部分信息时没有完整证据", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                frames: ["收款人 林建平", "80,000元"],
              }),
            },
          },
        ],
      }),
    })
  );
  expect(
    await checkReadableProp(
      visual,
      ["https://example.invalid/img.png", "https://example.invalid/img2.png"],
      config
    )
  ).toContain("80,000 元");
});
it("空响应或错误不触发收费修图", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  await expect(
    checkReadableProp(visual, ["https://example.invalid/img.png"], config)
  ).rejects.toThrow("核对");
});
