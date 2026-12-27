import { describe, expect, it } from "vitest";
import {
  compileMuseV2,
  type MuseV2Input,
  type MuseV2Shot,
} from "@/lib/muse-v2-compiler";

function shot(overrides: Partial<MuseV2Shot> = {}): MuseV2Shot {
  return {
    shotId: "1-1/S1",
    sceneId: "1-1",
    directorDurationMs: 4150,
    stateBefore: {
      kind: "director_expected",
      boundary: "start",
      state: {
        locationId: "hospital-room",
        continuityGroupId: "morning",
        characters: [
          {
            id: "wxl",
            name: "王秀兰",
            screen: "left",
            gazeTarget: "wjg",
            leftHand: "pointing",
            rightHand: "bill",
          },
          {
            id: "wjg",
            name: "王建国",
            screen: "right",
            gazeTarget: "wxl",
            leftHand: "phone",
            rightHand: "empty",
          },
        ],
        props: [
          {
            instanceId: "bill-1",
            name: "缴费单",
            holderId: "wxl",
            hand: "right",
            state: "展开",
          },
        ],
      },
    },
    stateAfter: {
      kind: "director_expected",
      boundary: "end",
      state: {
        locationId: "hospital-room",
        continuityGroupId: "morning",
        characters: [
          {
            id: "wxl",
            name: "王秀兰",
            screen: "left",
            gazeTarget: "wjg",
            leftHand: "empty",
            rightHand: "bill",
          },
          {
            id: "wjg",
            name: "王建国",
            screen: "right",
            gazeTarget: "wxl",
            leftHand: "phone",
            rightHand: "empty",
          },
        ],
        props: [
          {
            instanceId: "bill-1",
            name: "缴费单",
            holderId: "wxl",
            hand: "right",
            state: "展开",
          },
        ],
      },
    },
    visible: ["王秀兰", "王建国"],
    actions: [
      {
        id: "a1",
        actorId: "wxl",
        text: "王秀兰把缴费单递向王建国",
        durationMs: 800,
      },
    ],
    dialogue: [
      {
        id: "line-1",
        sourceLine: 21,
        speakerId: "wxl",
        speakerName: "王秀兰",
        text: "哥，妈手术费三万，你去交吧。",
        delivery: "onscreen",
        lipSync: true,
        startMs: 0,
        endMs: 3285,
      },
    ],
    scriptDialogue: [
      {
        id: "line-1",
        sourceLine: 21,
        speakerId: "wxl",
        speakerName: "王秀兰",
        text: "哥，妈手术费三万，你去交吧。",
        delivery: "onscreen",
        lipSync: true,
        startMs: 0,
        endMs: 3285,
      },
    ],
    directorDialogue: [
      {
        id: "line-1",
        sourceLine: 21,
        speakerId: "wxl",
        speakerName: "王秀兰",
        text: "哥，妈手术费三万，你去交吧。",
        delivery: "onscreen",
        lipSync: true,
        startMs: 0,
        endMs: 3285,
      },
    ],
    environment: {
      location: "县城医院普通病房",
      time: "日",
      keyLight: "左侧窗光",
      ambientSound: "病房底声",
    },
    camera: {
      size: "四人中景",
      position: "床尾平视",
      composition: "四人同框",
      movement: "缓慢前推",
    },
    sound: { ambient: "病房底声", sfx: "纸张轻响", music: "无" },
    ...overrides,
  };
}

function input(overrides: Partial<MuseV2Input> = {}): MuseV2Input {
  return {
    source: {
      cardId: "card-1",
      episodeId: "ep-1",
      sceneId: "1-1",
      revisionId: "rev-1",
      sourceHash: "a".repeat(64),
    },
    environment: {
      location: "县城医院普通病房",
      time: "日",
      keyLight: "左侧窗光",
      ambientSound: "病房底声",
    },
    assets: [
      {
        id: "room",
        name: "县城医院普通病房",
        kind: "location",
        purpose: "space",
        requirement: "required",
        assetId: "loc-1",
        mediaId: "media-room",
        contentHash: "b".repeat(64),
      },
      {
        id: "wxl",
        name: "王秀兰",
        kind: "character",
        purpose: "identity",
        requirement: "required",
        assetId: "wxl",
        mediaId: "media-wxl",
        contentHash: "c".repeat(64),
      },
      {
        id: "bill",
        name: "缴费单",
        kind: "prop",
        purpose: "prop",
        requirement: "required",
        assetId: "bill-asset",
        mediaId: "media-bill",
        contentHash: "d".repeat(64),
      },
    ],
    shots: [shot()],
    channel: { minSeconds: 1, maxSeconds: 60 },
    ...overrides,
  };
}

describe("Muse V2 compiler", () => {
  it("keeps director states and separates three duration values", () => {
    const result = compileMuseV2(input());
    const task = result.tasks[0]!;
    expect(task.initialState.boundary).toBe("start");
    expect(task.endingState.boundary).toBe("end");
    expect(task.directorDuration).toBe(4150);
    expect(task.generationDuration).toBeGreaterThanOrEqual(4150);
    expect(task.editDuration).toBe(4150);
    expect(task.actualState).toBeNull();
  });

  it("compiles five layers and omits internal placeholders", () => {
    const result = compileMuseV2(input());
    const prompt = result.tasks[0]!.prompt;
    expect(prompt).toContain("县城医院普通病房");
    expect(prompt).toContain("王秀兰");
    expect(prompt).toContain("王秀兰画内对白");
    expect(prompt).toContain("哥，妈手术费三万，你去交吧。");
    expect(prompt).not.toMatch(
      /主图待核|焦距待补|人物待确认|参考图待上传|assetId|mediaId|数据库/u
    );
  });

  it("blocks a required asset without a real media reference", () => {
    const result = compileMuseV2(
      input({
        assets: input().assets!.map((asset) =>
          asset.id === "wxl" ? { ...asset, mediaId: undefined } : asset
        ),
      })
    );
    expect(result.tasks[0]!.status).toBe("PENDING");
    expect(result.missingAssets.some((asset) => asset.assetId === "wxl")).toBe(
      true
    );
    expect(
      result.tasks[0]!.references.some(
        (reference) => reference.assetId === "wxl"
      )
    ).toBe(false);
  });

  it("blocks each visible character when the fixed costume reference is missing", () => {
    const assets = [
      ...input().assets!,
      {
        id: "wxl-costume",
        name: "王秀兰固定服装",
        kind: "character" as const,
        purpose: "costume" as const,
        requirement: "required" as const,
        assetId: "wxl",
        mediaId: "media-wxl-costume",
        contentHash: "d".repeat(64),
      },
    ].map((asset) =>
      asset.id === "wxl-costume" ? { ...asset, mediaId: undefined } : asset
    );
    const result = compileMuseV2(
      input({
        assets,
      })
    );
    expect(
      result.missingAssets.some(
        (asset) => asset.assetId === "wxl" && asset.severity === "blocking"
      )
    ).toBe(true);
    expect(
      result.tasks[0]!.checks.find(
        (check) => check.field === "costume_reference"
      )?.status
    ).toBe("PENDING");
    expect(result.formalEligible).toBe(false);
  });

  it("allows text-only and recommended missing assets without blocking", () => {
    const assets = input().assets!.map((asset) =>
      asset.id === "bill"
        ? { ...asset, requirement: "text_only" as const, mediaId: undefined }
        : asset
    );
    assets.push({
      id: "cup",
      name: "水杯",
      kind: "prop",
      purpose: "prop",
      requirement: "recommended" as const,
      assetId: "cup-asset",
    });
    const result = compileMuseV2(input({ assets }));
    expect(result.tasks[0]!.status).not.toBe("FAIL");
    expect(
      result.missingAssets.find((asset) => asset.assetId === "cup-asset")
        ?.severity
    ).toBe("recommended");
    expect(result.tasks[0]!.prompt).toContain("缴费单");
  });

  it("fails when script, director, and Muse dialogue differ", () => {
    const changed = shot({
      directorDialogue: [
        { ...shot().directorDialogue![0]!, text: "哥，手术费三万。" },
      ],
    });
    const result = compileMuseV2(input({ shots: [changed] }));
    expect(result.tasks[0]!.status).toBe("FAIL");
    expect(
      result.tasks[0]!.checks.find((check) => check.field === "dialogue_exact")
        ?.status
    ).toBe("FAIL");
  });

  it("deduplicates repeated action clauses and chooses prop mode", () => {
    const value = shot({
      actions: [
        {
          id: "a1",
          actorId: "wxl",
          text: "王秀兰把缴费单递向王建国",
          durationMs: 500,
        },
        {
          id: "a2",
          actorId: "wxl",
          text: "把缴费单递向王建国",
          durationMs: 500,
        },
      ],
    });
    const result = compileMuseV2(input({ shots: [value] }));
    expect(result.tasks[0]!.mode).toBe("D");
    expect(result.tasks[0]!.prompt.match(/递向王建国/gu)?.length).toBe(1);
  });

  it("keeps shot id when complexity requires split preview tasks", () => {
    const value = shot({
      shotId: "1-1/S3",
      directorDurationMs: 1500,
      actions: [
        {
          id: "a1",
          actorId: "sl",
          text: "孙丽抵住缴费单上沿",
          durationMs: 800,
        },
        {
          id: "a2",
          actorId: "sl",
          text: "孙丽把缴费单推回王秀兰胸前",
          durationMs: 900,
        },
      ],
      dialogue: [],
    });
    const result = compileMuseV2(
      input({ shots: [value], channel: { minSeconds: 1, maxSeconds: 1 } })
    );
    expect(result.tasks.length).toBeGreaterThan(1);
    expect(result.tasks.every((task) => task.shotIds.includes("1-1/S3"))).toBe(
      true
    );
    expect(result.tasks.every((task) => task.status !== "PASS")).toBe(true);
  });
});

it("accepts the director state screenSide anchor used by imported episode boards", () => {
  const result = compileMuseV2(
    input({
      shots: [
        {
          ...shot(),
          stateBefore: {
            kind: "director_expected",
            boundary: "start",
            state: {
              characters: [
                {
                  name: "甲",
                  position: "床沿",
                  screenSide: "left",
                  gaze: "乙",
                },
              ],
            },
          },
          stateAfter: {
            kind: "director_expected",
            boundary: "end",
            state: {
              characters: [
                {
                  name: "甲",
                  position: "床沿",
                  screenSide: "left",
                  gaze: "乙",
                },
              ],
            },
          },
          visible: ["甲"],
        },
      ],
    })
  );
  expect(
    result.checks.find((check) => check.field === "position_conflict")?.status
  ).toBe("PASS");
});
