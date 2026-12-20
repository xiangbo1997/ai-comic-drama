import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { reviewSeriesClip } from "@/services/assistant-execution/series-clip-review";
import type { AIServiceConfig } from "@/types";

const config: AIServiceConfig = {
  baseUrl: "https://example.invalid/vision/",
  model: "gpt-4o",
  apiKey: "test",
  protocol: "openai",
};
const context = {
  visual: "铜牌已摘除，柜台保持空白。",
  cast: ["小安"],
  references: [{ name: "小安", url: "https://example.invalid/private.png" }],
};
const pass = { cards: 1, opening: ["ok"], middle: ["ok"], ending: ["ok"] };
const request = vi.fn();
let dir: string;
let file: string;
let longFile: string;
function reply(verdict: unknown) {
  request.mockResolvedValue({
    ok: true,
    json: async () => ({
      choices: [
        {
          finish_reason: "stop",
          message: { content: JSON.stringify(verdict) },
        },
      ],
    }),
  });
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "clip-review-"));
  file = join(dir, "private clip.mp4");
  longFile = join(dir, "long clip.mp4");
  for (const [output, seconds] of [
    [file, 3],
    [longFile, 8],
  ] as const) {
    await promisify(execFile)(
      "ffmpeg",
      [
        "-nostdin",
        "-hide_banner",
        "-v",
        "error",
        "-threads",
        "1",
        "-filter_threads",
        "1",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=108x192:r=12:d=" + seconds,
        "-c:v",
        "mpeg4",
        "-threads",
        "1",
        output,
      ],
      { timeout: 15000 }
    );
  }
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  vi.stubGlobal("fetch", request);
  reply(pass);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("用真实视频三帧和已标注角色卡作一次审核，无问题才返回空数组", async () => {
  expect(await reviewSeriesClip(file, config, context)).toEqual([]);
  expect(request).toHaveBeenCalledTimes(1);
  const [endpoint, options] = request.mock.calls[0];
  expect(endpoint).toBe("https://example.invalid/vision/chat/completions");
  const { content } = JSON.parse(options.body).messages[1];
  const urls = content.flatMap(
    (part: { image_url?: { url: string } }) => part.image_url?.url ?? []
  );
  expect(urls).toHaveLength(4);
  expect(urls[0]).toEqual(context.references[0].url);
  const frames = urls.slice(1);
  expect(new Set(frames).size).toBe(3);
  for (const frame of frames)
    expect(frame.startsWith("data:image/jpeg;base64,/9j/")).toBe(true);
  expect(options.body.includes(context.visual)).toBe(true);
  expect(options.body.includes("小安")).toBe(true);
  expect(options.body.includes(file)).toBe(false);
});

it("仅输出预设的中文严重问题并指出发生位置", async () => {
  reply({
    cards: 1,
    opening: ["identity", "collage"],
    middle: ["illustration", "extra_cast"],
    ending: ["prop_reset", "subtitles"],
  });
  const issues = await reviewSeriesClip(file, config, context);
  expect(issues).toHaveLength(6);
  expect(issues.join("")).toMatch(
    /开头.*角色卡.*拼版.*中间.*插画.*出镜.*近尾.*道具.*字幕/u
  );
});

it("八秒长片补看两帧，标注实际取样时间，单次请求不超过九图", async () => {
  reply({ ...pass, quarter: ["ok"], threeQuarter: ["prop_reset"] });
  const result = await reviewSeriesClip(longFile, config, context);
  expect(result.join("")).toMatch(/6\.000 秒.*道具/);
  expect(request).toHaveBeenCalledOnce();
  const messages = JSON.parse(request.mock.calls[0][1].body).messages;
  expect(messages[0].content).toContain("threeQuarter");
  expect(
    messages[1].content.filter(
      (part: { type: string }) => part.type === "image_url"
    )
  ).toHaveLength(6);
});

it("长片补看的帧缺少结论时不能默认为通过", async () => {
  await expect(reviewSeriesClip(longFile, config, context)).rejects.toThrow(
    /无法确认/
  );
});

it("长片角色多时不扩增批次，文字核对沿用首中尾三帧", async () => {
  const cast = Array.from({ length: 6 }, (_, i) => "角色" + i);
  const references = cast.map((name, i) => ({
    name,
    url: "https://example.invalid/" + i + ".png",
  }));
  reply({ ...pass, cards: 6 });
  expect(
    await reviewSeriesClip(longFile, config, { ...context, cast, references })
  ).toEqual([]);
  expect(request).toHaveBeenCalledOnce();
  request.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              ...pass,
              quarter: ["ok"],
              threeQuarter: ["ok"],
            }),
          },
        },
      ],
    }),
  });
  reply({ frames: ["", "80,000 元", ""] });
  expect(
    await reviewSeriesClip(longFile, config, {
      ...context,
      visual: "仅实物上可辨「80,000 元」，姓名不代表本人出镜。",
    })
  ).toEqual([]);
  expect(request).toHaveBeenCalledTimes(3);
  expect(
    JSON.parse(request.mock.calls[2][1].body).messages[1].content
  ).toHaveLength(3);
});

it("空镜无需角色卡，仍须核实三个画面", async () => {
  reply({ ...pass, cards: 0 });
  expect(
    await reviewSeriesClip(file, config, {
      visual: "空镜",
      cast: [],
      references: [],
    })
  ).toEqual([]);
});

it("群戏分批比对全部角色卡，每批含三帧也不超过九张图", async () => {
  const cast = Array.from({ length: 7 }, (_, i) => "角色" + i);
  const references = cast.map((name, i) => ({
    name,
    url: "https://example.invalid/" + i + ".png",
  }));
  request.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      choices: [
        { message: { content: JSON.stringify({ ...pass, cards: 6 }) } },
      ],
    }),
  });
  const issues = await reviewSeriesClip(file, config, {
    ...context,
    cast,
    references,
  });
  expect(issues).toEqual([]);
  const urls = request.mock.calls.map(([, options]) =>
    JSON.parse(options.body).messages[1].content.flatMap(
      (part: { image_url?: { url: string } }) => part.image_url?.url ?? []
    )
  );
  expect(urls.map((batch) => batch.length)).toEqual([9, 4]);
  expect(urls[0].slice(-3)).toEqual(urls[1].slice(-3));
  expect(urls.flatMap((batch) => batch.slice(0, -3))).toEqual(
    references.map((ref) => ref.url)
  );
});

it.each([
  { ...pass, middle: ["unknown"] },
  { ...pass, ending: undefined },
  { ...pass, cards: 0 },
  { ...pass, opening: ["ok", "collage"] },
  { ...pass, opening: [] },
  { ...pass, ending: ["PRIVATE"] },
  { ...pass, uncertain: true },
  "PRIVATE",
])("审核不完整、结论冲突或内容异常均不能通过 %#", async (result) => {
  reply(result);
  await expect(reviewSeriesClip(file, config, context)).rejects.toThrow(
    /^片段视觉审核结果无法确认，请重新审核。$/u
  );
});

it("服务异常不把私密响应和地址交给调用方", async () => {
  request.mockRejectedValueOnce(new Error("PRIVATE"));
  await expect(reviewSeriesClip(file, config, context)).rejects.toThrow(
    /^片段视觉审核服务暂不可用，请稍后重试。$/u
  );
});

it("无法抽帧、模型不支持或角色卡不可读时不发送残缺请求", async () => {
  await expect(
    reviewSeriesClip(join(dir, "missing.mp4"), config, context)
  ).rejects.toThrow(/抽帧/u);
  await expect(
    reviewSeriesClip(file, { ...config, model: "deepseek-chat" }, context)
  ).rejects.toThrow(/视觉模型/u);
  await expect(
    reviewSeriesClip(file, config, {
      ...context,
      references: [{ name: "小安", url: "/unreadable.png" }],
    })
  ).rejects.toThrow(/角色卡/u);
  expect(request).not.toHaveBeenCalled();
});
it("角色和风格复核通过后另查回单，数字错一位仍然拦截", async () => {
  request.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify(pass) } }],
    }),
  });
  reply({ frames: ["", "收款人 林建平 80,00元", ""] });
  const result = await reviewSeriesClip(file, config, {
    ...context,
    visual:
      "仅实物上可辨「收款人 林建平」、「80,000 元」，姓名不代表本人出镜。",
  });
  expect(result.join()).toContain("80,000 元");
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][1].body).not.toContain("80,000");
});
