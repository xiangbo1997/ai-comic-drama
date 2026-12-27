import { describe, expect, it } from "vitest";
import {
  reviewVideoBoardContinuity,
  type ContinuityReview,
} from "@/lib/video-board-continuity";
import type { VideoBoardCard } from "@/lib/video-board";
import type { TimedDirectionState } from "@/lib/timed-storyboard-direction";
import {
  generationBindingSchema,
  validateGenerationBindings,
} from "@/lib/video-generation-contract";
import {
  multiSpeakerTaskIssue,
  splitDialogueTasks,
} from "@/lib/dialogue-contract";
import { videoBoardInputCheck } from "@/lib/video-board-generation";
import { storyboardReplanSchema } from "@/lib/timed-storyboard-direction";

const cast = [
  { id: "wxl", name: "王秀兰", aliases: ["妈"] },
  { id: "wjg", name: "王建国", aliases: ["儿子"] },
  { id: "sl", name: "孙丽", aliases: ["嫂子"] },
];

function state(): TimedDirectionState {
  return {
    locationId: "ward",
    continuityGroupId: "morning",
    light: "窗光",
    background: "病房",
    characters: [
      {
        name: "王秀兰",
        characterId: "wxl",
        anchorId: "bed",
        position: "床左",
        screenSide: "left",
        costumeId: "wxl-costume-1",
        pose: "站立",
        facing: "右",
        gaze: "王建国",
      },
      {
        name: "王建国",
        characterId: "wjg",
        anchorId: "door",
        position: "门右",
        screenSide: "right",
        costumeId: "wjg-costume-1",
        pose: "站立",
        facing: "左",
        gaze: "王秀兰",
      },
    ],
    props: [
      {
        name: "缴费单",
        instanceId: "bill-1",
        position: "王秀兰手中",
        holder: "王秀兰",
        hand: "right",
        state: "展开",
      },
    ],
  };
}

function card(overrides: Record<string, unknown> = {}): VideoBoardCard {
  const before = state();
  const after = structuredClone(before);
  return {
    id: "card-1",
    title: "病房",
    prompt: "王秀兰和王建国对话",
    duration: 6,
    aspectRatio: "9:16",
    references: [],
    sourceSceneIds: [],
    shotSources: [
      {
        episodeId: "1",
        sceneId: "1-1",
        segmentId: "1-1-a",
        shotId: "shot-1",
        startMs: 0,
        endMs: 6000,
      },
    ],
    direction: {
      shots: [
        {
          axis: "A",
          stateBefore: before,
          stateAfter: after,
          continuityPlan: {
            version: 1,
            cast,
            visible: ["王秀兰", "王建国"],
            props: ["缴费单"],
            speaker: "王秀兰",
            speakerId: "wxl",
            dialogue: "这张单子你拿好。",
            action: "王秀兰把缴费单递给王建国。",
          },
          cues: {
            audio: {
              delivery: "onscreen",
              ambient: "室内",
              sfx: "无",
              music: "无",
            },
          },
          ...overrides,
        },
      ],
    },
  };
}

function review(value: VideoBoardCard): ContinuityReview {
  return reviewVideoBoardContinuity([value])[0]!;
}

describe("P0 交接契约反例", () => {
  it("多人对白逐句保留 speaker、原署名和时间窗，缺 speaker_id 不能降级成静默", () => {
    const value = card({
      continuityPlan: {
        version: 1,
        cast,
        visible: ["王秀兰", "王建国"],
        props: ["缴费单"],
        dialogueLines: [
          {
            id: "line-1",
            sourceLine: 21,
            originalLabel: "妈",
            text: "这张单子你拿好。",
            speakerId: "wxl",
            delivery: "onscreen",
            lipSync: true,
            listenerIds: ["wjg"],
            startMs: 500,
            endMs: 2200,
          },
          {
            id: "line-2",
            sourceLine: 22,
            originalLabel: "王建国",
            text: "我知道了。",
            delivery: "onscreen",
            lipSync: true,
            listenerIds: ["wxl"],
            startMs: 2500,
            endMs: 3600,
          },
        ],
      },
    });
    expect(review(value).status).toBe("PENDING");
    expect(
      review(value).issues.some((item) => item.field.includes("speaker"))
    ).toBe(true);
    const merged = structuredClone(value);
    const plan = merged.direction!.shots[0]!.continuityPlan!;
    plan.dialogueLines![1]!.speakerId = "wxl";
    expect(review(merged).status).toBe("FAIL");
  });

  it("重复对白行 ID 和越过镜长的时间窗必须失败", () => {
    const value = card({
      continuityPlan: {
        version: 1,
        cast,
        visible: ["王秀兰", "王建国"],
        props: ["缴费单"],
        dialogueLines: [
          {
            id: "line-1",
            sourceLine: 21,
            originalLabel: "妈",
            text: "这张单子你拿好。",
            speakerId: "wxl",
            delivery: "onscreen",
            lipSync: true,
            listenerIds: ["wjg"],
            startMs: 500,
            endMs: 2200,
          },
          {
            id: "line-1",
            sourceLine: 22,
            originalLabel: "王建国",
            text: "我知道了。",
            speakerId: "wjg",
            delivery: "onscreen",
            lipSync: true,
            listenerIds: ["wxl"],
            startMs: 5500,
            endMs: 7000,
          },
        ],
      },
    });
    expect(review(value).status).toBe("FAIL");
  });

  it("身份参考和同场服装参考必须分别登记，缺少一侧待核", () => {
    const value = card({
      continuityPlan: {
        version: 1,
        cast,
        visible: ["王秀兰", "王建国"],
        props: ["缴费单"],
        characterReferences: [
          {
            characterId: "wxl",
            identityReferenceIds: ["wxl-front", "wxl-side"],
            costumeReferenceIds: ["wxl-costume-1"],
            costumeId: "wxl-costume-1",
            appearanceState: "灰色针织衫，头发盘起",
          },
          {
            characterId: "wjg",
            identityReferenceIds: ["wjg-front"],
            costumeReferenceIds: [],
            costumeId: "wjg-costume-1",
            appearanceState: "深色外套",
          },
        ],
      },
    });
    expect(review(value).status).toBe("PENDING");
    expect(
      review(value).issues.some((item) => item.field === "costumeReferenceIds")
    ).toBe(true);
  });

  it("shot、task、candidate 独立，支持一任务多镜头和一镜多任务", () => {
    expect(
      generationBindingSchema.safeParse({
        shotIds: ["shot-1", "shot-2"],
        taskId: "task-1",
        candidateId: "candidate-1",
      }).success
    ).toBe(true);
    expect(
      validateGenerationBindings([
        { shotIds: ["shot-1"], taskId: "task-1", candidateId: "candidate-1" },
        { shotIds: ["shot-1"], taskId: "task-2", candidateId: "candidate-2" },
      ])
    ).toEqual([]);
    expect(
      validateGenerationBindings([
        {
          shotIds: ["shot-1"],
          taskId: "candidate-1",
          candidateId: "candidate-1",
        },
      ])[0]
    ).toMatchObject({ status: "FAIL", field: "taskId" });
  });

  it("Muse 多人轮流对白必须拆成多个任务，单人对白可保留一个任务", () => {
    const lines = [
      {
        id: "l1",
        sourceLine: 1,
        originalLabel: "妈",
        text: "你先坐。",
        speakerId: "wxl",
        delivery: "onscreen" as const,
        lipSync: true,
        listenerIds: ["wjg"],
        startMs: 0,
        endMs: 600,
      },
      {
        id: "l2",
        sourceLine: 2,
        originalLabel: "王建国",
        text: "我不坐。",
        speakerId: "wjg",
        delivery: "onscreen" as const,
        lipSync: true,
        listenerIds: ["wxl"],
        startMs: 700,
        endMs: 1300,
      },
    ];
    expect(multiSpeakerTaskIssue(lines, "muse2api")).toContain(
      "拆成多个生成任务"
    );
    expect(splitDialogueTasks(lines, "muse2api")).toHaveLength(2);
    expect(splitDialogueTasks([lines[0]!], "muse2api")).toHaveLength(1);
    const value = card({
      continuityPlan: {
        version: 1,
        cast,
        visible: ["王秀兰", "王建国"],
        props: ["缴费单"],
        dialogueLines: lines,
      },
    });
    expect(
      videoBoardInputCheck(
        value,
        { attachments: [] },
        { protocol: "muse2api", model: "muse-test" }
      ).issue
    ).toContain("拆成多个生成任务");
  });

  it("导演分镜输出可以携带逐句对白，而不是在 apply 时合并成一个 speaker", () => {
    const result = storyboardReplanSchema.safeParse({
      scenes: [
        {
          id: "1-1",
          anchor: "病房",
          opening: "王秀兰在床边",
          axis: "床到门",
          initial: state(),
          rationale: "先建立关系",
          segments: [
            {
              shots: [
                {
                  units: ["u1", "u2"],
                  durationMs: 6000,
                  size: "中景",
                  camera: "固定",
                  visual: "母子对话",
                  sound: "室内底声",
                  dialogueLines: [
                    {
                      id: "line-1",
                      sourceLine: 1,
                      originalLabel: "妈",
                      text: "你先坐。",
                      speakerId: "wxl",
                      delivery: "onscreen",
                      lipSync: true,
                      listenerIds: ["wjg"],
                      startMs: 500,
                      endMs: 1200,
                    },
                  ],
                  direction: {
                    intent: "表现母子距离",
                    focus: "两人",
                    framingReason: "交代站位",
                    cameraPosition: "床侧",
                    axisSide: "A",
                    performance: "王秀兰抬手",
                    cut: "说完切反应",
                    role: "speaker",
                    characters: [
                      { name: "王秀兰", framing: "左侧" },
                      { name: "王建国", framing: "右侧" },
                    ],
                    props: ["缴费单"],
                    performanceMs: 1000,
                    pauseMs: 100,
                  },
                  layers: [],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.success).toBe(true);
    expect(JSON.stringify(result.data)).toContain("line-1");
  });
});
