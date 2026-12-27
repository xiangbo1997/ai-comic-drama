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
