import { describe, expect, it } from "vitest";
import {
  compileMuseTaskPrompt,
  museTaskCards,
  planMuseGeneration,
} from "@/lib/muse-task-planner";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import type { VideoBoardCard } from "@/lib/video-board";

const base = {
  id: "card-1",
  title: "病房对白",
  duration: 10,
  references: [
    {
      id: "person",
      type: "image" as const,
      alias: "@王秀兰",
      name: "王秀兰",
      kind: "character" as const,
    },
    {
      id: "room",
      type: "image" as const,
      alias: "@病房",
      name: "病房",
      kind: "location" as const,
    },
  ],
  prompt: "旧导演稿不应直接成为新的逐镜执行说明",
  sourceSceneIds: [],
  direction: {
    shots: [
      {
        seconds: 4,
        size: "中景",
        lens: "50mm",
        position: "病床右侧平视",
        composition: "双人侧面",
        referenceIds: ["person", "room"],
        continuityPlan: {
          version: 1 as const,
          cast: [{ id: "c1", name: "王秀兰", aliases: ["秀兰"] }],
          visible: ["王秀兰"],
          props: [],
          speakerId: "c1",
          dialogueLines: [
            {
              id: "line-1",
              sourceLine: 1,
              originalLabel: "王秀兰",
              text: "妈，我回来了。",
              speakerId: "c1",
              delivery: "onscreen" as const,
              lipSync: true,
              listenerIds: [],
              startMs: 0,
              endMs: 3000,
            },
          ],
          action: "抬眼，停住",
        },
      },
    ],
  },
} as unknown as VideoBoardCard;

describe("Muse 逐镜任务编排", () => {
  it("简单镜头进入连续模式并保留逐镜可执行字段", () => {
    const plan = planMuseGeneration(base);
    expect(plan?.mode).toBe("multi-shot-continuous");
    expect(plan?.tasks[0].shotIndexes).toEqual([0]);
    expect(compileMuseTaskPrompt(base, plan!.tasks[0])).toContain("王秀兰");
    expect(compileMuseTaskPrompt(base, plan!.tasks[0])).toContain(
      "妈，我回来了。"
    );
  });

  it("多人对白触发单镜模式，卡片编译使用 v6 而不是长导演说明", () => {
    const firstShot = base.direction!.shots[0]!;
    const firstLine = firstShot.continuityPlan!.dialogueLines![0]!;
    const card = {
      ...base,
      id: "card-2",
      direction: {
        shots: [
          firstShot,
          {
            ...firstShot,
            continuityPlan: {
              ...firstShot.continuityPlan,
              visible: ["王秀兰", "刘桂芬", "王建国"],
              cast: [
                { id: "c1", name: "王秀兰", aliases: [] },
                { id: "c2", name: "刘桂芬", aliases: [] },
                { id: "c3", name: "王建国", aliases: [] },
              ],
              dialogueLines: [
                firstLine,
                {
                  ...firstLine,
                  id: "line-2",
                  speakerId: "c2",
                  originalLabel: "刘桂芬",
                  text: "你怎么回来了？",
                },
              ],
            },
          },
        ],
      },
      shotSources: [
        {
          episodeId: "episode-1",
          sceneId: "scene-1",
          segmentId: "segment-1",
          shotId: "shot-1",
          startMs: 0,
          endMs: 4000,
        },
        {
          episodeId: "episode-1",
          sceneId: "scene-1",
          segmentId: "segment-1",
          shotId: "shot-2",
          startMs: 4000,
          endMs: 8000,
        },
      ],
    } as unknown as VideoBoardCard;
    const plan = planMuseGeneration(card);
    expect(plan?.mode).toBe("single-shot");
    expect(() =>
      compileVideoBoardCardPrompt({ ...card, generationPlan: plan }, "muse2api")
    ).toThrow("复杂镜头需先按方案拆为独立生成卡");
    const independent = museTaskCards({ ...card, generationPlan: plan })[1]!;
    const compiled = compileVideoBoardCardPrompt(independent, "muse2api");
    expect(compiled.compilerVersion).toBe("video-board-muse-v6");
    expect(compiled.submissionPrompt).toContain("单镜头独立生成");
    expect(compiled.submissionPrompt).toContain("你怎么回来了？");
    expect(compiled.submissionPrompt).not.toContain(
      "旧导演稿不应直接成为新的逐镜执行说明"
    );
    const legacyPrefix = {
      ...independent,
      prompt: independent.references[0]!.alias + independent.prompt,
    };
    expect(() =>
      compileVideoBoardCardPrompt(legacyPrefix, "muse2api")
    ).not.toThrow();
    expect(() =>
      compileVideoBoardCardPrompt(
        { ...legacyPrefix, prompt: "@未绑定" + independent.prompt },
        "muse2api"
      )
    ).toThrow("导演状态或参考图已变化");
  });
});

it("新卡将镜内开口时间折算到片段时钟，旧卡按原提示词复算", () => {
  const next = structuredClone(base);
  const shot = next.direction!.shots[0];
  const line = shot.continuityPlan!.dialogueLines![0];
  line.startMs = 600;
  line.endMs = 2159;
  next.shotSources = [
    {
      episodeId: "1",
      sceneId: "1-1",
      segmentId: "1",
      shotId: "1-1/S1",
      startMs: 16000,
      endMs: 20000,
    },
  ];
  const [card] = museTaskCards(next);
  expect(
    compileVideoBoardCardPrompt(card, "muse2api").submissionPrompt
  ).toContain("片内 0.6–2.159 秒");
  const task = card.generationPlan!.tasks[0];
  const legacy = structuredClone(card);
  Reflect.deleteProperty(legacy.generationPlan!, "speechTiming");
  Reflect.deleteProperty(legacy.generationPlan!, "promptVersion");
  legacy.prompt = compileMuseTaskPrompt(legacy, task);
  expect(
    compileVideoBoardCardPrompt(legacy, "muse2api").submissionPrompt
  ).not.toContain("片内 0.6");
  const multiple = { ...card, direction: { shots: [shot, shot] } };
  expect(
    compileMuseTaskPrompt(multiple, {
      ...task,
      shotIndexes: [0, 1],
      shotIds: ["a", "b"],
    })
  ).toContain("片内 4.6–6.159 秒");
  expect(() =>
    compileVideoBoardCardPrompt({ ...card, prompt: legacy.prompt }, "muse2api")
  ).toThrow("导演状态");
});
