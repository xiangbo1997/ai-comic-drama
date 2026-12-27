import { compilePilotExecution } from "@/lib/muse-v2-execution";
import { compileVideoBoardPrompt } from "@/lib/video-board-references";
import { describe, expect, it } from "vitest";
import { compileMuseV2Card } from "@/lib/muse-v2-card-adapter";
import type { VideoBoardCard } from "@/lib/video-board";

function card(): VideoBoardCard {
  return {
    id: "card-1",
    title: "1-1",
    prompt: "导演稿",
    duration: 5,
    aspectRatio: "9:16",
    references: [
      {
        id: "room-ref",
        type: "image",
        alias: "@病房",
        name: "县城医院普通病房",
        kind: "location",
        assetId: "location-1",
        mediaId: "media-room",
        contentHash: "a".repeat(64),
      },
      {
        id: "person-ref",
        type: "image",
        alias: "@王秀兰",
        name: "王秀兰",
        kind: "character",
        assetId: "wxl",
        mediaId: "media-wxl",
        contentHash: "b".repeat(64),
        purpose: "身份参考",
      },
    ],
    sourceSceneIds: ["scene-1"],
    shotSources: [
      {
        episodeId: "episode-1",
        sceneId: "scene-1",
        segmentId: "segment-1",
        shotId: "1-1/S1",
        startMs: 0,
        endMs: 5000,
        revisionId: "revision-1",
        sourceBasis: "c".repeat(64),
      },
    ],
    direction: {
      shots: [
        {
          seconds: 5,
          size: "中景",
          position: "床尾平视",
          axis: "A",
          composition: "四人同框",
          movement: "固定",
          performance: "王秀兰把缴费单递向王建国",
          stateBefore: {
            locationId: "location-1",
            continuityGroupId: "group-1",
            background: "病房",
            light: "窗光",
            characters: [
              {
                name: "王秀兰",
                characterId: "wxl",
                position: "床沿",
                screenSide: "left",
                facing: "右",
                gaze: "王建国",
                pose: "站立",
              },
            ],
            props: [],
          },
          stateAfter: {
            locationId: "location-1",
            continuityGroupId: "group-1",
            background: "病房",
            light: "窗光",
            characters: [
              {
                name: "王秀兰",
                characterId: "wxl",
                position: "床沿",
                screenSide: "left",
                facing: "右",
                gaze: "王建国",
                pose: "站立",
              },
            ],
            props: [],
          },
          continuityPlan: {
            version: 1,
            cast: [{ id: "wxl", name: "王秀兰", aliases: [] }],
            visible: ["王秀兰"],
            props: [],
            action: "王秀兰把缴费单递向王建国",
          },
        },
      ],
    },
  } as VideoBoardCard;
}

describe("Muse V2 VideoBoard adapter", () => {
  it("projects a card without changing the director prompt", () => {
    const value = card();
    const result = compileMuseV2Card(value, { preview: true });
    expect(result?.compilerVersion).toBe("video-board-muse-v2");
    expect(result?.tasks[0]?.shotIds).toEqual(["1-1/S1"]);
    expect(result?.tasks[0]?.directorDuration).toBe(5000);
    expect(result?.submissionAuthorized).toBe(false);
    expect(value.prompt).toBe("导演稿");
  });

  it("does not treat an asset id without media as a usable reference", () => {
    const value = card();
    value.references[1] = { ...value.references[1]!, mediaId: undefined };
    const result = compileMuseV2Card(value, { preview: true });
    expect(result?.formalEligible).toBe(false);
    expect(result?.missingAssets.some((asset) => asset.assetId === "wxl")).toBe(
      true
    );
  });

  it("requires a separate fixed-costume reference for every visible character", () => {
    const result = compileMuseV2Card(card(), { preview: true });
    expect(
      result?.tasks[0]?.checks.find(
        (check) => check.field === "costume_reference"
      )?.status
    ).toBe("PENDING");
    expect(
      result?.missingAssets.some(
        (asset) =>
          asset.assetId === "wxl:costume" || asset.name.includes("固定服装参考")
      )
    ).toBe(true);
    expect(result?.formalEligible).toBe(false);
  });
});

it("只自动复用已核对的同人四栏图，保留素材和原稿", () => {
  const value = card();
  value.shotSources![0].sceneId = "1-1";
  value.shotSources![0].episodeId = "1";
  Object.assign(value.references[1], {
    purpose: "主参考",
    revisionId: "rev",
    variantId: "var",
  });
  const shot = value.direction!.shots[0];
  shot.referenceIds = ["person-ref", "room-ref"];
  const options = { verifiedSheetMediaIds: new Set(["media-wxl"]) };
  const original = structuredClone(value);
  const result = compileMuseV2Card(value, options)!;
  expect(
    result.tasks[0].references
      .filter((r) => r.mediaId === "media-wxl")
      .map((r) => r.purpose)
  ).toEqual(["identity", "costume"]);
  expect(value).toEqual(original);
  expect(result.submissionAuthorized).toBe(false);
  expect(compileMuseV2Card(value, options)).toEqual(result);
  shot.continuityPlan!.characterReferences = [
    { characterId: "wxl", costumeReferenceIds: ["special"] },
  ];
  expect(compileMuseV2Card(value, options)?.formalEligible).toBe(false);
});
it("画板对白不能自行证明与原稿一致，核对时阻断改字、漏句和声源变化", () => {
  const value = card();
  const shot = value.direction!.shots[0];
  Object.assign(shot.continuityPlan!, {
    dialogue: "原句。",
    speakerId: "wxl",
    speaker: "王秀兰",
    sourceLine: 6,
  });
  const line = {
    id: "a",
    speakerId: "wxl",
    speakerName: "王秀兰",
    text: "原句。",
    sourceLine: 6,
    delivery: "onscreen" as const,
    lipSync: true,
  };
  const check = (options: Parameters<typeof compileMuseV2Card>[1]) =>
    compileMuseV2Card(value, options)?.checks.find(
      (c) => c.field === "dialogue_exact"
    )?.status;
  expect(check({})).toBe("PENDING");
  const options = { scriptDialogueByShot: { "1-1/S1": [line] } };
  expect(check(options)).toBe("PASS");
  for (const delta of [
    { text: "改词。" },
    { speakerId: "different" },
    { delivery: "offscreen" as const },
    { sourceLine: 9 },
  ]) {
    expect(
      check({ scriptDialogueByShot: { "1-1/S1": [{ ...line, ...delta }] } })
    ).toBe("FAIL");
  }
  shot.continuityPlan!.dialogue = undefined;
  expect(check(options)).toBe("FAIL");
});
it("用角色 ID 对齐亲属称谓，不让说话人同时闭口", () => {
  const value = card();
  const shot = value.direction!.shots[0];
  Object.assign(shot.continuityPlan!, {
    speakerId: "sun",
    speaker: "嫂子",
    dialogue: "你先垫。",
    sourceLine: 9,
    cast: [{ id: "sun", name: "孙丽", aliases: ["嫂子"] }],
    visible: ["孙丽", "王建国", "王秀兰"],
  });
  const prompt = compileMuseV2Card(value)?.tasks[0].prompt;
  expect(prompt).toContain("孙丽画内对白，口型同步");
  expect(prompt).toContain("王建国、王秀兰闭口");
  expect(prompt).not.toMatch(
    /孙丽、王建国、王秀兰闭口|画面left|画面right|right手/u
  );
});

it("S4 核价与执行沿用同一附件和时长，证据缺失不输出执行稿", () => {
  const value = card();
  Object.assign(value.shotSources![0], {
    episodeId: "1",
    sceneId: "1-1",
    shotId: "1-1/S4",
  });
  Object.assign(value.references[1], { revisionId: "rev", variantId: "var" });
  value.direction!.shots[0].referenceIds = ["person-ref", "room-ref"];
  const compiled = compileVideoBoardPrompt("@病房 @王秀兰", value.references, {
    compilerVersion: "video-board-muse-v6",
  });
  compiled.submissionPrompt = compiled.compiledPrompt + "\n保持自然光。";
  const before = structuredClone(value);
  const evidence = {
    scriptDialogueByShot: { "1-1/S4": [] },
    sheetMediaIds: ["media-wxl"],
  };
  const execution = compilePilotExecution(value, compiled, evidence);
  expect(execution.result?.formalEligible).toBe(true);
  expect(execution.result?.tasks[0]).toMatchObject({
    directorDuration: 5000,
    generationDuration: 5800,
    editDuration: 5000,
    actualState: null,
  });
  expect(execution.seconds).toBe(6);
  expect(execution.submissionPrompt?.match(/@Image\d+/gu)).toEqual([
    "@Image1",
    "@Image2",
  ]);
  expect(execution.submissionPrompt).toContain("保持自然光。");
  expect(value).toEqual(before);
  expect(compilePilotExecution(value, compiled, evidence)).toEqual(execution);
  const missing = compilePilotExecution(value, compiled, {
    ...evidence,
    sheetMediaIds: [],
  });
  expect(missing.result?.formalEligible).toBe(false);
  expect(missing.submissionPrompt).toBeUndefined();
});
