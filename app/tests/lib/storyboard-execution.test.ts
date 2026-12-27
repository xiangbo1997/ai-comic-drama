import { describe, expect, it } from "vitest";
import { compileScene } from "@/lib/storyboard-execution";
import type { EpisodeIdentity } from "@/lib/episode-identity";
import type { TimedScene } from "@/lib/timed-storyboard";

const cast: EpisodeIdentity[] = [
  { id: "sun-li-id", name: "孙丽", aliases: ["嫂子"] },
  { id: "wang-id", name: "王建国", aliases: [] },
];
const scene = (speaker = "嫂子"): TimedScene => ({
  id: "1-1",
  location: "县城医院普通病房",
  characters: ["孙丽", "王建国"],
  props: ["住院缴费通知单"],
  anchor: "病床靠窗，床尾一侧拍摄。",
  opening: "孙丽站在王建国身旁。",
  segments: [
    {
      id: "1-1/G1",
      startMs: 0,
      endMs: 6000,
      shots: [
        {
          id: "1-1/S4",
          startMs: 0,
          endMs: 6000,
          visual: "孙丽面对王秀兰。",
          action: "孙丽保持站位并说话。",
          shotSize: "中景",
          camera: "床尾平视",
          lighting: "病房日光",
          speaker,
          dialogue: "这钱不能从妈这里出。",
          stateBefore: {
            continuityVersion: 2,
            continuityGroupId: "hospital",
            characters: [
              {
                name: "孙丽",
                position: "王建国身旁",
                facing: "王秀兰",
                gaze: "王秀兰",
                pose: "站立",
                screenSide: "right",
              },
            ],
            props: [],
            light: "日光",
            background: "病房",
          },
          stateAfter: {
            continuityVersion: 2,
            continuityGroupId: "hospital",
            characters: [
              {
                name: "孙丽",
                position: "王建国身旁",
                facing: "王秀兰",
                gaze: "王秀兰",
                pose: "站立",
                screenSide: "right",
              },
            ],
            props: [],
            light: "日光",
            background: "病房",
          },
          direction: {
            intent: "拒绝承担费用",
            focus: "孙丽",
            framingReason: "突出孙丽的拒绝",
            cameraPosition: "床尾",
            axisSide: "A",
            performance: "孙丽保持站位并说话。",
            cut: "说完后切王秀兰反应。",
            role: "speaker",
            characters: [{ name: "孙丽", framing: "右侧中景" }],
            props: [],
            performanceMs: 1000,
            pauseMs: 200,
            speechRate: 4,
            audio: {
              delivery: "offscreen",
              ambient: "病房底声",
              sfx: "衣袖摩擦声",
              music: "无",
              speechStartMs: 500,
              speechEndMs: 3500,
            },
          },
        },
      ],
    },
  ],
});

describe("Muse 故事板执行稿转换", () => {
  it("按人物档案别名绑定真实说话人并输出五层提示词", () => {
    const [row] = compileScene(scene(), {
      cast,
      references: [
        {
          assetId: "sun-asset",
          name: "孙丽",
          kind: "character",
          mediaId: "sun-media",
          look: "深色针织衫",
        },
        { assetId: "hospital", name: "县城医院普通病房", kind: "location" },
      ],
    });
    expect(row.speakerId).toBe("sun-li-id");
    expect(row.delivery).toBe("onscreen");
    expect(row.layers).toHaveLength(5);
    expect(row.prompt).toContain("孙丽");
    expect(row.prompt).toContain("这钱不能从妈这里出。");
    expect(row.references.map((reference) => reference.mediaId)).toContain(
      "sun-media"
    );
    expect(row.notes).toContain("县城医院普通病房未绑定可用主图");
  });

  it("不把画外声误标成画内口型", () => {
    const [row] = compileScene(scene("电话里的嫂子"), {
      cast,
      references: [],
    });
    expect(row.delivery).toBe("offscreen");
    expect(row.prompt).toContain("画外声");
    expect(row.prompt).toContain("画内人物闭口");
  });
});
