import { describe, expect, it } from "vitest";
import {
  assetSetMemberCandidates,
  allocateVideoBoardReference,
  compileVideoBoardPrompt,
  parseVideoBoardMentions,
  replaceVideoBoardMention,
  VideoBoardReferenceZ,
  type VideoBoardReference,
} from "@/lib/video-board-references";
import { videoBoardBanquetPrompt as prompt } from "../fixtures/video-board-banquet";
const image = (
  name: string,
  suffix: number,
  mediaId = name
): VideoBoardReference => ({
  id: `${name}-${suffix}`,
  type: "image",
  alias: `@${name}-${suffix}`,
  name,
  assetId: name,
  revisionId: `rev-${name}`,
  variantId: `variant-${mediaId}`,
  mediaId,
  contentHash: `hash-${mediaId}`,
  kind: "character",
});
const refs: VideoBoardReference[] = [
  image("云川市酒店宴会厅", 1),
  image("林秀兰", 1),
  image("众宾客", 1),
  image("股权转让协议", 2),
  {
    id: "voice-lin",
    type: "voice",
    alias: "@使用林秀兰的声音",
    name: "林秀兰",
    voiceId: "voice-lin",
    provider: "volcano",
    assetId: "林秀兰",
  },
];
describe("video board media references", () => {
  it("将项目资产目录转换为可关联的图片和音色候选，并保留四栏图用途", () => {
    const candidates = assetSetMemberCandidates([
      {
        assetId: "character-1",
        revisionId: "revision-1",
        kind: "character",
        name: "周敏",
        definition: {
          voiceId: "voice-1",
          voiceName: "周敏女声",
          voiceProvider: "volcano",
        },
        images: [
          {
            variantId: "sheet-variant",
            variantName: "四栏视频角色参考图",
            mediaId: "sheet-media",
            contentHash: "sheet-hash",
            imageLayout: "character-sheet",
          },
        ],
      },
    ]);
    expect(candidates).toEqual([
      expect.objectContaining({
        type: "image",
        kind: "character",
        mediaId: "sheet-media",
        imageLayout: "character-sheet",
      }),
      expect.objectContaining({
        type: "voice",
        voiceId: "voice-1",
        provider: "volcano",
      }),
    ]);
  });
  it("将角色四栏作为单张附件，写入其外观职责并拒绝作为起画图", () => {
    const sheet: VideoBoardReference = {
      ...image("周敏", 1, "upload:sheet"),
      imageLayout: "character-sheet",
      purpose: "四栏视频角色参考图",
    };
    const start = image("开场", 1);
    const compiled = compileVideoBoardPrompt(
      "@周敏-1转身离开",
      [sheet, start],
      {
        startImageReferenceId: start.id,
      }
    );
    expect(compiled.attachments).toEqual([start, sheet]);
    expect(compiled.referenceManifest[1]).toMatchObject({
      slot: 2,
      inputRole: "reference",
      imageLayout: "character-sheet",
    });
    expect(compiled.submissionPrompt).toContain("[图2]转身离开");
    expect(compiled.submissionPrompt).toContain("四栏均为同一人物");
    expect(compiled.submissionPrompt).toContain("禁止复刻白底、分栏或并排人物");
    expect(() =>
      compileVideoBoardPrompt("", [sheet], { startImageReferenceId: sheet.id })
    ).toThrow("请选择实际开场画面");
  });
  it("preserves the whole banquet source and resolves eight image and two voice occurrences", () => {
    const parsed = parseVideoBoardMentions(prompt, refs);
    expect(parsed.unresolved).toEqual([]);
    expect(
      parsed.occurrences.filter((item) => item.type === "image")
    ).toHaveLength(8);
    expect(
      parsed.occurrences.filter((item) => item.type === "voice")
    ).toHaveLength(2);
    expect(
      parsed.occurrences.filter((item) => item.referenceId === "林秀兰-1")
    ).toHaveLength(5);
    for (const item of parsed.occurrences)
      expect(prompt.slice(item.start, item.end)).toBe(item.alias);
    expect(
      parsed.occurrences.find((item) =>
        prompt.slice(item.end).startsWith("围裙")
      )?.alias
    ).toBe("@林秀兰-1");
  });
  it("keeps pasted references unresolved until concrete media is selected", () => {
    const parsed = parseVideoBoardMentions(prompt, []);
    expect(parsed.unresolved).toHaveLength(10);
    expect(
      parsed.unresolved.filter((item) => item.type === "voice")
    ).toHaveLength(2);
    expect(
      parseVideoBoardMentions("@林秀兰-10", [refs[1]]).unresolved[0].alias
    ).toBe("@林秀兰-10");
  });
  it("uses UTF16 ranges, longest aliases and full-width markers", () => {
    const source = "😀＠林秀兰-1围裙\n@林秀兰-10。@林-1、@未知人物走过";
    const parsed = parseVideoBoardMentions(source, [
      refs[1],
      image("林秀兰", 10, "other"),
      image("林", 1),
    ]);
    expect(parsed.occurrences[0]).toMatchObject({
      start: 2,
      end: 8,
      referenceId: "林秀兰-1",
    });
    expect(source.slice(parsed.occurrences[0].end)).toMatch(/^围裙/);
    expect(parsed.occurrences.map((item) => item.alias)).toEqual([
      "＠林秀兰-1",
      "@林秀兰-10",
      "@林-1",
      "@未知人物走过",
    ]);
    expect(parsed.unresolved).toHaveLength(1);
  });
  it("compiles exact media slots, preserves source and non-marker voice wording", () => {
    const compiled = compileVideoBoardPrompt(prompt, refs);
    expect(compiled.sourcePrompt).toBe(prompt);
    expect(compiled.attachments.map((item) => item.mediaId)).toEqual(
      refs.slice(0, 4).map((item) => item.mediaId)
    );
    expect(compiled.compiledPrompt).toContain("股权转让协议[图4]");
    expect(compiled.compiledPrompt).toContain("林秀兰[图2]围裙");
    expect(compiled.compiledPrompt).toContain("台词（林秀兰的声音·激动）");
    expect(compiled.compiledPrompt).not.toContain("@使用林秀兰的声音");
    expect(compiled.occurrences.filter((item) => item.slot === 2)).toHaveLength(
      5
    );
    expect(compiled.unresolved).toEqual([]);
  });
  it("recompiles ordering and counts a selected start image as first slot", () => {
    expect(
      compileVideoBoardPrompt(prompt, [
        refs[3],
        refs[2],
        refs[1],
        refs[0],
        refs[4],
      ]).compiledPrompt
    ).toContain("股权转让协议[图1]");
    const result = compileVideoBoardPrompt(prompt, refs, {
      startImageReferenceId: refs[1].id,
    });
    expect(result.attachments[0].id).toBe(refs[1].id);
    expect(result.compiledPrompt).toContain("林秀兰[图1]围裙");
    expect(result.compiledPrompt).toContain("股权转让协议[图4]");
  });
  it("describes the duty of the exact submitted slots and can replay stored v2 prompts", () => {
    const location = { ...refs[0], kind: "location" as const };
    const refsForShot = [location, refs[1]];
    const startImageReferenceId = refs[1].id;
    const current = compileVideoBoardPrompt(prompt, refsForShot, {
      startImageReferenceId,
    });
    const previous = compileVideoBoardPrompt(prompt, refsForShot, {
      startImageReferenceId,
      compilerVersion: "video-board-mentions-v2",
    });
    expect(current.referenceManifest).toEqual(previous.referenceManifest);
    expect(current.submissionPrompt).toMatch(/\[图1\].*锁定起始构图/);
    expect(current.submissionPrompt).toMatch(/\[图2\].*空间关系与主光方向/);
    expect(previous.submissionPrompt).not.toContain("锁定起始构图");
    expect(previous.submissionPrompt).toMatch(/\[图1\].*作为本卡起始画面。/);
  });
  it("reserves external predecessor tail-frame slots without inventing an attachment", () => {
    const compiled = compileVideoBoardPrompt(prompt, refs, { slotOffset: 1 });
    expect(compiled.attachments).toHaveLength(4);
    expect(compiled.compiledPrompt).toContain("股权转让协议[图5]");
    expect(compiled.compiledPrompt).toContain("林秀兰[图3]围裙");
    expect(
      compiled.occurrences
        .filter((item) => item.referenceId === "林秀兰-1")
        .every((item) => item.slot === 3)
    ).toBe(true);
    expect(compiled.attachments.map((item) => item.id)).toEqual(
      refs.slice(0, 4).map((item) => item.id)
    );
    expect(() =>
      compileVideoBoardPrompt(prompt, refs, { slotOffset: -1 })
    ).toThrow();
    expect(() =>
      compileVideoBoardPrompt(prompt, refs, { slotOffset: 0.5 })
    ).toThrow();
  });

  it("deduplicates repeated media while preserving distinct views of one asset", () => {
    const side = image("林秀兰", 2, "side");
    const same = { ...refs[1], id: "same", alias: "@林秀兰-3" };
    const compiled = compileVideoBoardPrompt("@林秀兰-1 @林秀兰-2 @林秀兰-3", [
      refs[1],
      side,
      same,
    ]);
    expect(compiled.attachments).toHaveLength(2);
    expect(compiled.compiledPrompt).toBe("[图1] [图2] [图1]");
  });
  it("freezes view purposes into the submitted prompt without rewriting the source", () => {
    const front = { ...refs[1], purpose: "正脸特写" };
    const back = { ...image("林秀兰", 2, "back"), purpose: "背面全身" };
    const source = "@林秀兰-2转身；@林秀兰-1停下。";
    const result = compileVideoBoardPrompt(source, [front, back], {
      startImageReferenceId: back.id,
    });
    expect(result.sourcePrompt).toBe(source);
    expect(result.compiledPrompt).toBe("[图1]转身；[图2]停下。");
    expect(result.submissionPrompt).toContain(
      '[图1] 角色参考："林秀兰"；用途："背面全身"'
    );
    expect(result.submissionPrompt).toContain(
      '[图2] 角色参考："林秀兰"；用途："正脸特写"'
    );
    expect(result.referenceManifest).toEqual([
      expect.objectContaining({
        slot: 1,
        mediaId: "back",
        purpose: "背面全身",
        inputRole: "first-frame",
      }),
      expect.objectContaining({
        slot: 2,
        mediaId: "林秀兰",
        purpose: "正脸特写",
        inputRole: "reference",
      }),
    ]);
  });
  it("keeps separate uses of the same image and reserves predecessor slots", () => {
    const face = { ...refs[1], purpose: "脸部身份" };
    const clothing = {
      ...refs[1],
      id: "clothing",
      alias: "@服装-1",
      purpose: "服装",
    };
    const result = compileVideoBoardPrompt(
      "@林秀兰-1 @服装-1",
      [face, clothing],
      { slotOffset: 1 }
    );
    expect(result.attachments).toHaveLength(2);
    expect(result.referenceManifest.map((r) => r.slot)).toEqual([2, 3]);
    expect(result.submissionPrompt).toContain("[图1] 为前卡视频的实际尾帧");
    expect(result.submissionPrompt).toContain('用途："脸部身份"');
    expect(result.submissionPrompt).toContain('用途："服装"');
  });
  it("keeps unknown text visible and reports it for generation admission", () => {
    const result = compileVideoBoardPrompt("@未知-2动作；@林秀兰-1", [refs[1]]);
    expect(result.compiledPrompt).toBe("@未知-2动作；[图1]");
    expect(result.unresolved).toHaveLength(1);
  });
  it("rejects duplicate aliases and invalid start-image targets", () => {
    expect(() =>
      compileVideoBoardPrompt(prompt, [
        refs[1],
        { ...image("林秀兰", 1, "other"), id: "other" },
      ])
    ).toThrow();
    expect(() =>
      compileVideoBoardPrompt(prompt, refs, {
        startImageReferenceId: "missing",
      })
    ).toThrow();
    expect(() =>
      compileVideoBoardPrompt(prompt, refs, {
        startImageReferenceId: "voice-lin",
      })
    ).toThrow();
  });
  it("allocates stable aliases and reuses selected media and voice", () => {
    const candidate = { ...refs[1] };
    expect(allocateVideoBoardReference(refs, candidate)).toEqual(refs[1]);
    expect(
      allocateVideoBoardReference(refs, {
        ...candidate,
        mediaId: "side",
        contentHash: "side-hash",
      }).alias
    ).toBe("@林秀兰-2");
    const voice = allocateVideoBoardReference([], {
      type: "voice",
      name: "林秀兰",
      voiceId: "voice-lin",
      provider: "volcano",
    });
    expect(voice.alias).toBe("@使用林秀兰的声音");
    expect(
      allocateVideoBoardReference([voice], {
        type: "voice",
        name: "林秀兰",
        voiceId: "other",
        provider: "volcano",
      }).alias
    ).toBe("@使用林秀兰的声音-2");
  });
  it("replaces only one of five mentions and survives reparse", () => {
    const changed = replaceVideoBoardMention(
      prompt,
      refs,
      prompt.indexOf("@林秀兰-1围裙"),
      image("林秀兰", 1, "side")
    );
    expect(changed.prompt).toContain("@林秀兰-2围裙");
    const parsed = parseVideoBoardMentions(changed.prompt, changed.references);
    expect(
      parsed.occurrences.filter((item) => item.referenceId === refs[1].id)
    ).toHaveLength(4);
    expect(parsed.unresolved).toEqual([]);
    expect(
      compileVideoBoardPrompt(changed.prompt, changed.references).attachments
    ).toHaveLength(5);
    expect(changed.prompt.replace("@林秀兰-2围裙", "@林秀兰-1围裙")).toBe(
      prompt
    );
  });
  it("replaces all occurrences atomically and preserves stable aliases", () => {
    const changed = replaceVideoBoardMention(
      prompt,
      refs,
      prompt.indexOf("@林秀兰-1"),
      image("林秀兰", 7, "side"),
      true
    );
    expect(changed.prompt).toBe(prompt);
    expect(
      changed.references.find((item) => item.id === refs[1].id)
    ).toMatchObject({ alias: "@林秀兰-1", mediaId: "side" });
    expect(
      parseVideoBoardMentions(
        changed.prompt,
        changed.references
      ).occurrences.filter((item) => item.referenceId === refs[1].id)
    ).toHaveLength(5);
  });
  it("resolves one or all pasted unknown aliases by explicit choice", () => {
    const source = "@股权转让协议-2。@股权转让协议-2";
    const one = replaceVideoBoardMention(source, [], 0, refs[3]);
    expect(one.prompt).toBe("@股权转让协议-1。@股权转让协议-2");
    expect(
      parseVideoBoardMentions(one.prompt, one.references).unresolved
    ).toHaveLength(1);
    const all = replaceVideoBoardMention(source, [], 0, refs[3], true);
    expect(all.prompt).toBe(source);
    expect(
      parseVideoBoardMentions(all.prompt, all.references).unresolved
    ).toEqual([]);
  });
  it("does not bind another pasted alias when replacing only one unresolved occurrence", () => {
    const changed = replaceVideoBoardMention(
      "@林秀兰-1；@林秀兰-2",
      [],
      "@林秀兰-1；".length,
      refs[1]
    );
    expect(changed.prompt).toBe("@林秀兰-1；@林秀兰-2");
    expect(
      parseVideoBoardMentions(changed.prompt, changed.references).unresolved
    ).toHaveLength(1);
  });
  it("does not truncate a numbered voice alias into an existing base voice alias", () => {
    const parsed = parseVideoBoardMentions("@使用林秀兰的声音-2的声音", [
      refs[4],
    ]);
    expect(parsed.unresolved[0].alias).toBe("@使用林秀兰的声音-2");
  });
  it("validates shape and refuses replacement away from marker", () => {
    expect(VideoBoardReferenceZ.parse(refs[0])).toEqual(refs[0]);
    expect(() =>
      VideoBoardReferenceZ.parse({ ...refs[0], alias: "missing-at" })
    ).toThrow();
    expect(() => replaceVideoBoardMention(prompt, refs, 0, refs[0])).toThrow();
  });
});

it("Muse 逐镜 @ 使用真实附件槽位，去重、起画重排、前驱偏移与旧任务互不影响", () => {
  const alt = image("林秀兰", 2, "林秀兰");
  const images = [refs[0], refs[1], alt, refs[4]];
  const source = "本镜资产：@林秀兰-2 @云川市酒店宴会厅-1\n@使用林秀兰的声音";
  const compilerVersion = "video-board-muse-v4" as const;
  const front = compileVideoBoardPrompt(source, images, {
    compilerVersion,
    startImageReferenceId: refs[1].id,
  });
  expect(front.attachments).toEqual([refs[1], refs[0]]);
  expect(front.compiledPrompt.trim()).toBe("本镜资产：@Image1 @Image2");
  const offset = compileVideoBoardPrompt(source, images, {
    compilerVersion,
    slotOffset: 1,
  });
  expect(offset.submissionPrompt).toContain("本镜资产：@Image3 @Image2");
  expect(offset.submissionPrompt).not.toContain("@Audio");
  for (const version of [
    "video-board-mentions-v2",
    "video-board-mentions-v3",
  ] as const) {
    expect(
      compileVideoBoardPrompt(source, images, {
        compilerVersion: version,
      }).compiledPrompt.trim()
    ).toBe("本镜资产：[图2] [图1]");
  }
});
