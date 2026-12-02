import { describe, it, expect } from "vitest";
import {
  writingPrompt,
  reviewPrompt,
  correctionPrompt,
  searchPrompt,
} from "../../scripts/science-daily/prompts";
import { researchBrief } from "../../scripts/science-daily/topic-research";
const research = {
  mode: "SEARCHED" as const,
  retrievedAt: "2026-12-01T11:00:00Z",
  answer: "观众在追问为何主动降噪挡不住人声；这条需求不能当成科学事实。",
  sources: [
    { title: "参考视频", url: "https://www.bilibili.com/video/BV1example" },
  ],
};
describe("流量与科普的选题分析进入制作链路", () => {
  it("搜索覆盖生活领域、要可核对需求信号，也保留待开发的好题", () => {
    const p = searchPrompt("2026-12-02", []);
    for (const s of [
      "衣物",
      "声音",
      "光学",
      "出行",
      "评论",
      "抓取时间",
      "待开发",
      "流量",
      "科普",
    ])
      expect(p).toContain(s);
  });
  it("写稿、审稿、修稿都保留研究结论，平台热度不能代替科学来源", () => {
    const brief = researchBrief(research);
    for (const p of [
      writingPrompt([], [], brief),
      reviewPrompt({}, [], [], brief),
      correctionPrompt({}, {}, [], [], brief),
    ]) {
      expect(p).toContain(research.answer);
      expect(p).toContain("不能作为科学主张的证据");
      expect(p).toContain("https://www.bilibili.com/video/BV1example");
    }
  });
  it("搜索未知降级必须明确没有热度证据，不能编造观众喜欢", () => {
    const brief = researchBrief({
      mode: "DIRECT_SOURCES",
      retrievedAt: "2026-12-01T11:00:00Z",
      answer: "",
      sources: [],
    });
    expect(brief).toContain("没有核实平台热度或评论需求");
    expect(brief).toContain("待验证");
  });
  it("拒绝坏时间和无来源报告，限制报告大小，不允许任意协议引用", () => {
    expect(() =>
      researchBrief({ ...research, retrievedAt: "invalid" })
    ).toThrow();
    expect(() => researchBrief({ ...research, sources: [] })).toThrow();
    expect(() =>
      researchBrief({
        ...research,
        sources: [{ title: "bad", url: "file:///etc/passwd" }],
      })
    ).toThrow();
    expect(() =>
      researchBrief({ ...research, answer: "x".repeat(50000) })
    ).toThrow();
  });
});
