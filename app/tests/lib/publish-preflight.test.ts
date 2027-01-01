import { describe, expect, it } from "vitest";
import { buildPublishPreflight } from "@/lib/publish-preflight";

const scenes = [
  {
    id: "s1",
    order: 0,
    description: "婆婆把红袋护在身后",
    dialogue: "你别抢，这是看病的钱。",
    narration: null,
  },
] as const;

describe("buildPublishPreflight", () => {
  it("keeps ordinary fictional conflict clear while reminding about media review", () => {
    const result = buildPublishPreflight({
      title: "米缸里的红袋",
      scenes,
    });
    expect(result.status).toBe("ok");
    expect(result.lines.join("\n")).toContain("未检查实际画面");
    expect(result.suggestions).toEqual([]);
  });

  it("blocks a disabled AI disclosure", () => {
    const result = buildPublishPreflight({
      title: "虚构故事",
      scenes,
      aiDisclosure: { enabled: false },
    });
    expect(result.status).toBe("bad");
    expect(result.suggestions[0]?.text).toContain("开启 AI 生成提示标识");
  });

  it("warns about special topics with a scene location", () => {
    const result = buildPublishPreflight({
      title: "虚构故事",
      scenes: [{ ...scenes[0], dialogue: "公安已经立案。" }],
    });
    expect(result.status).toBe("warn");
    expect(result.lines.join("\n")).toContain("特殊题材");
    expect(result.suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sceneId: "s1", sceneOrder: 1 }),
      ])
    );
  });

  it("checks the title as well as scene text", () => {
    const result = buildPublishPreflight({
      title: "真实事件：恶婆婆的监控实拍",
      scenes,
    });
    expect(result.status).toBe("bad");
    expect(result.suggestions[0].text).toContain("必须修改");
    expect(result.suggestions.every((item) => !item.sceneId)).toBe(true);
    expect(result.lines.join("\n")).toContain("真实事件");
  });

  it("普通视频不提时长和编号，只提醒选择含 AI 生成内容", () => {
    const check = (edition?: "plain" | "review" | "publish") => {
      const result = buildPublishPreflight({
        title: "分界",
        scenes: [],
        durationSec: 40,
        edition,
      });
      return [
        ...result.lines,
        ...result.suggestions.map(({ text }) => text),
      ].join("\n");
    };
    expect(check("plain")).not.toMatch(/不足 1 分钟|节目编号/);
    expect(check("plain")).toContain("含 AI 生成内容");
    expect(check()).not.toContain("不足 1 分钟");
    expect(check("review")).toMatch(/不足 1 分钟[^]*节目编号/);
    expect(check("publish")).toContain("不足 1 分钟");
  });
});
