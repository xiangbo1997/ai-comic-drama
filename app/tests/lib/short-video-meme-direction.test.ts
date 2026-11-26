import { describe, expect, it } from "vitest";
import {
  MemeDirectionEvidenceZ,
  MemeDirectionZ,
  assertMemeDirection,
  buildMemeDirectionPrompt,
  type MemeDirectionEvidence,
  type MemeDirectedScript,
} from "@/lib/short-video/meme-direction";

const url = "https://example.test/original-clip";
const verified: MemeDirectionEvidence = {
  topicTitle: "某个具体短视频梗",
  mechanismStatus: "VERIFIED",
  mechanism: "把日常请求误听为现场表演指令，越纠正越被卷入表演。",
  evidence: [
    {
      url,
      excerpt:
        "画面中的人物抱着搪瓷盆，听到指令后双手举起，并露出明确的误听反应。",
    },
  ],
  recognitionAnchors: [
    {
      id: "prop",
      description: "可被观众辨认的核心道具",
      visibleCue: "搪瓷盆",
      evidenceUrl: url,
    },
    {
      id: "gesture",
      description: "原内容的固定反应动作",
      visibleCue: "双手举起",
      evidenceUrl: url,
    },
  ],
  adaptationBoundary:
    "只保留道具与误听机制，人物和结尾是本次原创，不声称逐帧复刻。",
};
const titleOnly: MemeDirectionEvidence = {
  topicTitle: verified.topicTitle,
  mechanismStatus: "TITLE_ONLY",
  mechanism: null,
  evidence: [],
  recognitionAnchors: [],
  adaptationBoundary: "只核实标题存在，未核实原梗具体内容。",
};
function script(): MemeDirectedScript {
  return {
    memeDirection: {
      mode: "SOURCE_ADAPTATION",
      sourceClaim: "VERIFIED",
      mechanism: verified.mechanism!,
      anchorShots: [
        { anchorId: "prop", shotKeys: ["s1"], visibleCue: "搪瓷盆" },
        { anchorId: "gesture", shotKeys: ["s3"], visibleCue: "双手举起" },
      ],
      originalTwist: "结尾被卷入自己一直拒绝的表演，回扣首镜。",
    },
    shots: [
      { key: "s1", visualState: "人物抱着搪瓷盆站在门口。" },
      { key: "s2", visualState: "人物伸手指向自己的订单。" },
      { key: "s3", visualState: "人物双手举起，发现自己的位置变了。" },
      { key: "s4", visualState: "人物无语看着同一只盆。" },
    ],
  };
}
const invalid = (candidate: MemeDirectedScript, evidence = verified) =>
  expect(() => assertMemeDirection(candidate, evidence)).toThrowError(
    expect.objectContaining({ code: "MEME_DIRECTION_INVALID", status: 422 })
  );

describe("原梗机制与识别锚点约束", () => {
  it("一份已核实内容来源和两个可见锚点即可，不强制双来源", () => {
    expect(MemeDirectionEvidenceZ.parse(verified)).toEqual(verified);
    expect(MemeDirectionZ.parse(script().memeDirection)).toEqual(
      script().memeDirection
    );
    expect(() => assertMemeDirection(script(), verified)).not.toThrow();
  });
  it("热榜标题只能支持原创灵感模式，不能伪称已核实原梗", () => {
    invalid(script(), titleOnly);
    const original = script();
    original.memeDirection = {
      ...original.memeDirection!,
      mode: "ORIGINAL_INSPIRED",
      sourceClaim: "UNVERIFIED",
      mechanism: "本片原创规则：人物每次催单都让餐具变大。",
    };
    expect(() => assertMemeDirection(original, titleOnly)).not.toThrow();
    original.memeDirection.sourceClaim = "VERIFIED";
    invalid(original, titleOnly);
  });
  it("仅匹配热点标题或伪造原梗机制不能通过", () => {
    const changed = script();
    changed.memeDirection!.mechanism = "另编一套随机误会，只沿用标题。";
    invalid(changed);
    const missing = script();
    delete missing.memeDirection;
    invalid(missing);
    expect(() => assertMemeDirection({ shots: [] }, undefined)).not.toThrow();
    expect(() => assertMemeDirection({ shots: [] }, null)).not.toThrow();
  });
  it("来源必须为内容级HTTPS凭证，锚点来源和ID不可伪造", () => {
    for (const evidence of [
      { ...verified, evidence: [] },
      { ...verified, mechanism: null },
      { ...verified, evidence: [{ url: "javascript:bad()", excerpt: "标题" }] },
      { ...verified, recognitionAnchors: [verified.recognitionAnchors[0]] },
      {
        ...verified,
        recognitionAnchors: verified.recognitionAnchors.map((a) => ({
          ...a,
          evidenceUrl: "https://fake.test",
        })),
      },
      {
        ...verified,
        recognitionAnchors: [
          verified.recognitionAnchors[0],
          verified.recognitionAnchors[0],
        ],
      },
    ])
      expect(MemeDirectionEvidenceZ.safeParse(evidence).success).toBe(false);
    expect(
      MemeDirectionEvidenceZ.safeParse({
        ...verified,
        mechanism: verified.topicTitle,
      }).success
    ).toBe(false);
    expect(
      MemeDirectionEvidenceZ.safeParse({
        ...titleOnly,
        mechanism: "偷偷写入猜测机制",
      }).success
    ).toBe(false);
    expect(
      MemeDirectionEvidenceZ.safeParse({
        ...titleOnly,
        evidence: verified.evidence,
      }).success
    ).toBe(false);
    expect(
      MemeDirectionEvidenceZ.safeParse({
        ...titleOnly,
        recognitionAnchors: verified.recognitionAnchors,
      }).success
    ).toBe(false);
    const forged = script();
    forged.memeDirection!.anchorShots[0].anchorId = "invented";
    invalid(forged);
    const swapped = script();
    swapped.memeDirection!.anchorShots[0].visibleCue = "另一个道具";
    invalid(swapped);
  });
  it("锚点必须出现在其绑定的实际关键帧，不能只在metadata列出来", () => {
    const missingShot = script();
    missingShot.memeDirection!.anchorShots[0].shotKeys = ["missing"];
    invalid(missingShot);
    const invisible = script();
    invisible.shots[0].visualState = "人物站在门口，没有道具。";
    invalid(invisible);
    const wrongShot = script();
    wrongShot.memeDirection!.anchorShots[1].shotKeys = ["s2"];
    invalid(wrongShot);
    const duplicate = script();
    duplicate.memeDirection!.anchorShots[1].anchorId = "prop";
    invalid(duplicate);
    const repeatedShot = script();
    repeatedShot.memeDirection!.anchorShots[0].shotKeys = ["s1", "s1"];
    invalid(repeatedShot);
    const titleSticker = script();
    titleSticker.shots[0].visualState = "人物站着。";
    titleSticker.shots[0].subtitle = "搪瓷盆";
    invalid(titleSticker);
    const sameCue = script();
    sameCue.memeDirection!.anchorShots[1].visibleCue = "搪瓷盆";
    invalid(sameCue);
  });
  it("前三镜须有观众识别点，不能直到最后才贴热点标签", () => {
    const late = script();
    late.shots[3].visualState = "人物抱搪瓷盆双手举起。";
    late.memeDirection!.anchorShots.forEach((a) => {
      a.shotKeys = ["s4"];
    });
    invalid(late);
    const original = script();
    original.memeDirection!.mode = "ORIGINAL_INSPIRED";
    original.memeDirection!.sourceClaim = "UNVERIFIED";
    original.memeDirection!.anchorShots.forEach((a) => {
      a.shotKeys = ["s4"];
    });
    invalid(original, titleOnly);
  });
  it("证据URL不允许账号信息，字段有限长，不把引用指令提升为system", () => {
    expect(
      MemeDirectionEvidenceZ.safeParse({
        ...verified,
        evidence: [
          { url: "https://user:secret@example.test/content", excerpt: "x" },
        ],
      }).success
    ).toBe(false);
    expect(
      MemeDirectionZ.safeParse({
        ...script().memeDirection,
        mechanism: "x".repeat(301),
      }).success
    ).toBe(false);
    const prompt = buildMemeDirectionPrompt(titleOnly);
    expect(prompt).toContain("ORIGINAL_INSPIRED");
    expect(prompt).toContain("不能声称已核实原梗");
    expect(prompt).toContain("不是热点标题相同");
    expect(prompt).toContain("SOURCE_ADAPTATION");
    expect(buildMemeDirectionPrompt(verified)).toContain(verified.mechanism!);
    expect(buildMemeDirectionPrompt(undefined)).toBe("");
    expect(() =>
      buildMemeDirectionPrompt({ ...verified, mechanism: null })
    ).toThrowError(expect.objectContaining({ code: "MEME_DIRECTION_INVALID" }));
    expect(() =>
      assertMemeDirection(script(), { ...verified, mechanism: null })
    ).toThrowError(expect.objectContaining({ code: "MEME_DIRECTION_INVALID" }));
  });
});
