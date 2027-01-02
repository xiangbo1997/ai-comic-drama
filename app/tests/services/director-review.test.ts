import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  notesRequest,
  readReviewRequest,
  reviewRequest,
} from "@/lib/clip-quote";
import type { VideoBoardCard } from "@/lib/video-board";
import { rewriteClipText } from "@/services/clip-text";
import { parseDirectorDecision } from "@/services/creation-director-decision";
import { craftFor } from "@/services/director/skills/craft";
import { readTakeView, unseenView } from "@/services/director/take-review";
import { viewLine } from "@/services/director/tools/video-review";

const model = vi.hoisted(() => vi.fn());
vi.mock("@/services/ai", () => ({ chatCompletion: model }));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "mock", protocol: "openai" }),
}));
beforeEach(() => model.mockReset());

describe("选用导演做法", () => {
  it("固定的总带上，提到的再加，不整张表都塞", () => {
    expect(craftFor("clip").names).toEqual(["表演", "动作和道具"]);
    expect(craftFor("clip", "镜头推近一点").names).toContain("镜头运动");
    expect(craftFor("talk", "今天天气").names).toEqual([]);
    expect(craftFor("review", "推近 站位 灯光 声音 开头").names.length).toBe(
      craftFor("review").names.length
    );
  });
});

describe("改一段视频的文字", () => {
  const prompt = [
    "【场景与落位】",
    "@客厅 里母亲坐在桌边。",
    "【镜头序列】共 2 镜",
    "镜头 1（约 3 秒）：母亲端着碗。",
    "镜头 2（约 2 秒）：母亲说：“你回来了。”",
    "【声音要求】",
    "只有碗筷声。",
  ].join("\n");
  const card = {
    id: "a",
    prompt,
    references: [{ id: "r", alias: "@客厅", name: "客厅", type: "image" }],
  } as unknown as VideoBoardCard;
  const good = prompt.replace("端着碗", "攥紧碗边，先看门口");
  const ok = '{"done":true,"problem":null}';

  it("改了没让改的台词，带着问题重改一次", async () => {
    model
      .mockResolvedValueOnce(good.replace("你回来了", "怎么才回来"))
      .mockResolvedValueOnce(good)
      .mockResolvedValueOnce(ok);
    const done = await rewriteClipText("u", card, "再紧张一点");
    expect(done.card.prompt).toContain("你回来了");
    expect(done.check).toContain("核对过");
    expect(done.spoken).toBe(false);
    expect(model.mock.calls[1][0][1].content).toContain("动了台词");
  });
  it("两次都动了镜头编号就不保存", async () => {
    model.mockResolvedValue(
      good.replace("镜头 2（约 2 秒）", "镜头 3（约 5 秒）")
    );
    await expect(rewriteClipText("u", card, "再紧张一点")).rejects.toThrow(
      "没有改动"
    );
    expect(model).toHaveBeenCalledTimes(2);
  });
  it("丢了画面里有谁的那句，要写回来", async () => {
    const staged = {
      ...card,
      prompt: prompt.replace(
        "母亲端着碗。",
        "画面里只有母亲，还有路人1。母亲端着碗。"
      ),
    };
    const kept = staged.prompt.replace("端着碗", "攥紧碗边");
    model
      .mockResolvedValueOnce(kept.replace("，还有路人1", ""))
      .mockResolvedValueOnce(kept)
      .mockResolvedValueOnce(ok);
    const done = await rewriteClipText("u", staged, "再紧张一点");
    expect(done.card.prompt).toContain("还有路人1");
    expect(model.mock.calls[1][0][1].content).toContain("画面里有谁");
  });
  it("意思还差一点就保存，并照实说", async () => {
    model
      .mockResolvedValueOnce(good)
      .mockResolvedValueOnce('{"done":false,"problem":"没写停顿"}')
      .mockResolvedValueOnce(good)
      .mockResolvedValueOnce('{"done":false,"problem":"没写停顿"}');
    const done = await rewriteClipText("u", card, "紧张，要有停顿");
    expect(done.check).toContain("没写停顿");
  });
  it("核对没做成也照实说", async () => {
    model.mockResolvedValueOnce(good).mockRejectedValueOnce(new Error("x"));
    const done = await rewriteClipText("u", card, "再紧张一点");
    expect(done.check).toContain("没能自动核对");
  });
});

describe("看片结论", () => {
  const at = { seconds: 6, times: [0, 2000, 4000], takes: 1 };
  const read = (value: object, more = {}) =>
    readTakeView(JSON.stringify(value), { ...at, ...more });

  it("说不清怎么改、剪哪里的，请作者看", () => {
    const problem = "手穿过了碗";
    expect(read({ verdict: "rewrite", problem }).verdict).toBe("look");
    expect(read({ verdict: "trim", problem }).verdict).toBe("look");
    expect(read({ verdict: "trim", problem, cutEnd: 5.5 }).verdict).toBe(
      "look"
    );
    expect(read({ verdict: "again" }).verdict).toBe("look");
    expect(readTakeView("看不懂", at).verdict).toBe("look");
  });
  it("时间落在抽过的画面上", () => {
    const view = read({
      verdict: "trim",
      problem: "结尾定住了",
      atMs: 3900,
      cutEnd: 1,
    });
    expect(view).toMatchObject({ verdict: "trim", atMs: 4000 });
    expect(viewLine(view)).toBe(
      "剪一下就行。第 4 秒，结尾定住了。结尾剪掉 1 秒。"
    );
  });
  it("拍过三条还不行就换拍法", () => {
    const again = { verdict: "again", problem: "脸变了" };
    expect(read(again).verdict).toBe("again");
    expect(read(again, { takes: 3 }).verdict).toBe("look");
    expect(read({ ...again, change: "改成拍背影" }, { takes: 3 }).verdict).toBe(
      "rewrite"
    );
  });
  it("没看画面时只说自动检查查到的", () => {
    const report = { duration: 5, issues: ["画面有黑场"] };
    const check = { id: "q", status: "completed", contentHash: "h", report };
    expect(viewLine(unseenView(check as never))).toBe(
      "自动检查提醒：画面有黑场。"
    );
  });
  it("按钮上的话能原样读回来", () => {
    expect(readReviewRequest(reviewRequest(2))).toEqual({
      apply: false,
      episode: 2,
      clips: undefined,
    });
    expect(readReviewRequest(notesRequest(1, [3, 4]))).toEqual({
      apply: true,
      episode: 1,
      clips: [3, 4],
    });
    expect(readReviewRequest("不要按看片建议改第 1 集第 3 段")).toBeUndefined();
  });
});

it("一句话里的几步都读得出来", () => {
  const step = { name: "clip_settings", input: { seconds: 6 }, say: "拍 6 秒" };
  expect(
    parseDirectorDecision(
      JSON.stringify({
        intent: "page_action",
        confidence: 0.9,
        actions: [step, { ...step, say: null }],
        rest: "发到抖音",
      }),
      ""
    )
  ).toMatchObject({
    intent: "page_action",
    actions: [step, {}],
    rest: "发到抖音",
  });
});
