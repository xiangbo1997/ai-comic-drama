import { describe, expect, it } from "vitest";
import {
  PROOF_LINE_UNITS,
  PROOF_PAGE_LINES,
  planProofPages,
  proofClipLimit,
  proofPromptPage,
  wrapProofText,
} from "@/lib/production-proof";

describe("制作证明排版", () => {
  it("长中文和长英文都折行，不丢字", () => {
    const text = "雨夜里她把合同推回桌面，".repeat(6) + "x".repeat(90);
    const rows = wrapProofText(text);
    expect(rows.join("")).toBe(text);
    expect(rows.every((row) => row.length <= PROOF_LINE_UNITS * 2)).toBe(true);
    expect(wrapProofText("甲\n\n乙")).toEqual(["甲", "", "乙"]);
  });
  it("放不下的镜头写明数量，每页不超行", () => {
    const shots = Array.from({ length: 80 }, (_, i) => [
      "",
      `第 ${i + 1} 段`,
      "提示词".repeat(30),
    ]);
    const { pages, omitted } = planProofPages(["标题"], shots, 3);
    expect(pages.length).toBeLessThanOrEqual(3);
    expect(pages.every((page) => page.length <= PROOF_PAGE_LINES)).toBe(true);
    expect(omitted).toBeGreaterThan(0);
    expect(pages.at(-1)!.at(-1)).toContain(`另有 ${omitted} 个镜头`);
  });
  it("剧集表过长时也不超页", () => {
    const { pages, omitted } = planProofPages(
      Array.from({ length: 300 }, (_, i) => `第 ${i} 集`),
      [["第 1 段"]],
      4
    );
    expect(pages.length).toBeLessThanOrEqual(4);
    expect(omitted).toBe(1);
  });
  it("片段最多占一半时长，超长提示词写明只显示开头", () => {
    expect(proofClipLimit(60)).toBe(3);
    expect(proofClipLimit(180)).toBe(6);
    const page = proofPromptPage("第 1 段", "长".repeat(2000));
    expect(page.length).toBeLessThanOrEqual(PROOF_PAGE_LINES);
    expect(page.at(-1)).toContain("只显示开头");
  });
});
