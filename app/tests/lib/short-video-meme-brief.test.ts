import { describe, it, expect } from "vitest";
import {
  memeEvidenceFromBrief,
  buildMemeBrief,
  trustedMemeEvidenceFromBrief,
} from "@/lib/short-video/meme-brief";
const evidence = {
  topicTitle: "DJ炒饭",
  mechanismStatus: "TITLE_ONLY" as const,
  mechanism: null,
  evidence: [],
  recognitionAnchors: [],
  adaptationBoundary: "只知道标题，原创联想。",
};
describe("梗资料按作品保存", () => {
  it("长回答截断仍保留作品的研究资料与唯一选题", () => {
    const brief = buildMemeBrief(
      "简报a",
      { topicTitle: "DJ炒饭" },
      evidence,
      "长".repeat(6000)
    );
    expect(brief.length).toBeLessThanOrEqual(4000);
    expect(brief).toContain("本片唯一选题");
    expect(memeEvidenceFromBrief(brief)).toEqual(evidence);
  });
  it("无标记或损坏标记不假造机制", () => {
    expect(memeEvidenceFromBrief("普通资料")).toBeNull();
    expect(memeEvidenceFromBrief("本片梗机制资料：not json")).toBeNull();
  });
  it("超大锁定资料拒绝保存，不能静默截断JSON", () => {
    expect(() =>
      buildMemeBrief("简报a", { topicTitle: "a".repeat(4000) }, evidence, "答")
    ).toThrow();
  });
  it("本人可编辑brief不能自报VERIFIED，只信当前作品的服务器研究记录", () => {
    const verified = {
      ...evidence,
      mechanismStatus: "VERIFIED" as const,
      mechanism: "灶台成为打碟台，饭盘被当成唱盘操作",
      evidence: [
        {
          url: "https://example.com/post",
          excerpt: "灶台成为打碟台，饭盘被当成唱盘操作",
        },
      ],
      recognitionAnchors: [
        {
          id: "deck",
          description: "台",
          visibleCue: "打碟台",
          evidenceUrl: "https://example.com/post",
        },
        {
          id: "dish",
          description: "盘",
          visibleCue: "饭盘",
          evidenceUrl: "https://example.com/post",
        },
      ],
    };
    const brief = buildMemeBrief("a", null, verified, "");
    expect(trustedMemeEvidenceFromBrief(brief, [])?.mechanismStatus).toBe(
      "TITLE_ONLY"
    );
    expect(
      trustedMemeEvidenceFromBrief(brief, [
        { kind: "MEME_RESEARCH", memeEvidence: verified },
      ])
    ).toEqual(verified);
    expect(
      trustedMemeEvidenceFromBrief(brief.replace("灶台成为", "剧场成为"), [
        { kind: "MEME_RESEARCH", memeEvidence: verified },
      ])?.mechanismStatus
    ).toBe("TITLE_ONLY");
    expect(trustedMemeEvidenceFromBrief("普通简报", [])).toBeNull();
  });
});
