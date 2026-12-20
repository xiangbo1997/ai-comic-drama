import { describe, expect, it } from "vitest";
import {
  compileVideoCompositionManifest,
  videoCompositionManifestSchema,
  type VideoCompositionManifestInput,
} from "@/lib/video-composition-manifest";

const baseInput = (): VideoCompositionManifestInput => ({
  projectId: "project-1",
  episodeId: "episode-1",
  mode: "episode-drama",
  manifestRevision: 3,
  sources: {
    scriptRevisionId: "script-r3",
    storyboardRevisionId: "storyboard-r2",
    videoBoardVersion: 4,
    timelineVersion: 7,
  },
  canvas: {
    aspectRatio: "9:16",
    fps: 30,
    width: 720,
    height: 1280,
  },
  cards: [
    {
      id: "card-1",
      title: "开场",
      prompt: "婆婆走进客厅",
      duration: 8,
      aspectRatio: "9:16",
      videoConfigId: "video-config-1",
      references: [
        {
          id: "ref-1",
          alias: "@婆婆",
          name: "婆婆",
          type: "image",
          mediaId: "media-1",
          contentHash: "a".repeat(64),
        },
      ],
      sourceSceneIds: ["scene-1"],
      version: 2,
    },
  ],
  scenes: [
    {
      id: "scene-1",
      order: 1,
      duration: 8,
      dialogue: "你回来了。",
      narration: null,
      videoUrl: "/api/asset-renders/video-1/content",
      videoStatus: "COMPLETED",
    },
  ],
  timeline: {
    version: 7,
    clips: [
      {
        sceneId: "scene-1",
        sourceOrder: 1,
        sourceVersion: "result-1",
        videoUrl: "/api/asset-renders/video-1/content",
        imageUrl: null,
        audioUrl: "/api/asset-renders/audio-1/content",
        sourceDurationMs: 8_000,
        startMs: 0,
        endMs: 8_000,
        speed: 1,
        dialogue: "你回来了。",
        narration: null,
        hasEmbeddedAudio: false,
      },
    ],
  },
});

describe("video composition manifest", () => {
  it("compiles a deterministic manifest from board cards and edit timeline", () => {
    const first = compileVideoCompositionManifest(baseInput());
    const second = compileVideoCompositionManifest(baseInput());

    expect(first).toEqual(second);
    expect(first.manifestHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.shots).toHaveLength(1);
    expect(first.shots[0]).toMatchObject({
      shotId: "card-1",
      sceneIds: ["scene-1"],
      plannedDurationMs: 8_000,
      status: "ready",
    });
    expect(first.tracks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "visual",
          clips: [
            expect.objectContaining({
              sourceId: "scene-1",
              sourceVersion: "result-1",
            }),
          ],
        }),
      ])
    );
    expect(first.tracks.map((t) => t.kind)).toEqual([
      "visual",
      "caption",
      "dialogue",
    ]);
    expect(first.status).toBe("ready");
    expect(videoCompositionManifestSchema.parse(first)).toEqual(first);
  });

  it("marks incomplete cards as blocking and keeps the input version in the receipt", () => {
    const input = baseInput();
    input.cards![0] = {
      ...input.cards![0],
      prompt: "",
      videoConfigId: undefined,
      references: [],
    };
    const manifest = compileVideoCompositionManifest(input);

    expect(manifest.status).toBe("blocked");
    expect(manifest.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "missing_prompt",
          shotId: "card-1",
          blocking: true,
        }),
        expect.objectContaining({
          code: "missing_model",
          shotId: "card-1",
          blocking: true,
        }),
        expect.objectContaining({
          code: "missing_reference",
          shotId: "card-1",
          blocking: true,
        }),
      ])
    );
    expect(manifest.sources).toMatchObject({
      scriptRevisionId: "script-r3",
      storyboardRevisionId: "storyboard-r2",
      videoBoardVersion: 4,
      timelineVersion: 7,
    });
  });

  it("marks changed timeline versions stale when an expected version is supplied", () => {
    const input = baseInput();
    input.expected = { timelineVersion: 6 };

    const manifest = compileVideoCompositionManifest(input);

    expect(manifest.status).toBe("stale");
    expect(manifest.blockers).toContainEqual(
      expect.objectContaining({
        code: "timeline_version_changed",
        blocking: true,
      })
    );
  });

  it("does not treat an intentionally silent clip as a missing audio blocker", () => {
    const input = baseInput();
    input.timeline!.clips[0] = {
      ...input.timeline!.clips[0],
      audioUrl: null,
      hasEmbeddedAudio: false,
      dialogue: null,
      narration: null,
    };

    const manifest = compileVideoCompositionManifest(input);

    expect(manifest.blockers.some(({ code }) => code === "missing_audio")).toBe(
      false
    );
  });
});

it("把素材入点与成片位置分开，按卡片 ID 识别无分镜来源的已采用片段", () => {
  const input = baseInput();
  const first = input.timeline!.clips[0];
  first.startMs = 2000;
  first.speed = 2;
  first.outgoingTransition = {
    nextSceneId: "card:b",
    transition: { type: "fade", duration: 0.5 },
  };
  input.cards![0].sourceSceneIds = [];
  input.timeline!.clips.push({
    ...first,
    sceneId: "card:b",
    cardId: "card-1",
    resultId: "b",
    startMs: 0,
    speechStartMs: 200,
  });
  input.settings = {
    subtitleOverrides: [{ sceneId: "card:b", text: "回家吧。" }],
    sfx: [{ sceneId: "card:b", sfxId: "whoosh-fast", offsetSec: 0.7 }],
  };
  const result = compileVideoCompositionManifest(input);
  expect(result.shots[0].actualDurationMs).toBe(4000);
  expect(result.tracks[0].clips[0]).toMatchObject({
    inMs: 2000,
    startMs: 0,
    durationMs: 3000,
  });
  expect(result.tracks[0].clips[1].startMs).toBe(2500);
  expect(
    result.tracks.find((t) => t.kind === "caption")?.clips[1]
  ).toMatchObject({ startMs: 2700, dialogue: "回家吧。" });
  expect(result.audioCues).toContainEqual(
    expect.objectContaining({ kind: "sfx", fromMs: 3200 })
  );
  expect(
    compileVideoCompositionManifest({ ...input, settings: {} }).manifestHash
  ).not.toBe(result.manifestHash);
});

it("保留外部依赖问题并允许画板默认模型", () => {
  const input = baseInput();
  input.cards![0].videoConfigId = undefined;
  input.defaultModelId = "model";
  input.blockers = [
    { code: "stale_dependency", shotId: "card-1", message: "待重新采用" },
  ];
  const result = compileVideoCompositionManifest(input);
  expect(result.status).toBe("stale");
  expect(result.shots[0].status).toBe("stale");
  expect(result.shots[0].blockerCodes).toEqual(["stale_dependency"]);
});
