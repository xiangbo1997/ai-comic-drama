import { describe, expect, it } from "vitest";
import {
  formatStoryboardPrompt,
  storyboardProductionSegmentShots,
  storyboardSegmentShots,
  storyboardVideoSlots,
} from "@/lib/storyboard-prompt-preview";
import { formatStoryboardSegmentVideo } from "@/lib/storyboard-segment-video";
import type { ProjectStoryboardShot } from "@/lib/video-storyboard";

const shot: ProjectStoryboardShot = {
  sceneId: "1",
  key: "1",
  episodeTitle: "交接表",
  shotId: "镜 1",
  sourceEpisodeId: "E1",
  sourceSceneId: "场 1",
  segmentId: "段 1",
  source: { scope: "standalone:one", version: 3, episodeId: "E1" },
  startMs: 15000,
  endMs: 18000,
  location: "收发室",
  characters: [],
  props: [],
  action: "",
  selectedIds: [],
  unavailableIds: [],
};

describe("分镜提示词预览", () => {
  it("按源分镜版、集、场和段分组，旧项目缺少来源时保留单镜", () => {
    const second = { ...shot, sceneId: "2" };
    const another = { ...shot, sceneId: "3", sourceSceneId: "场 2" };
    const revised = {
      ...shot,
      sceneId: "4",
      source: { ...shot.source!, version: 4 },
    };
    expect(
      storyboardSegmentShots(shot, [shot, second, another, revised])
    ).toEqual([shot, second]);
    const legacy = { ...shot, source: undefined };
    expect(
      storyboardSegmentShots(legacy, [legacy, { ...legacy, sceneId: "5" }])
    ).toEqual([legacy]);
  });

  it("为相邻的单镜旧分段稳定配对，保留已有多镜分段和不同场景", () => {
    const second = {
      ...shot,
      sceneId: "2",
      segmentId: "段 2",
      startMs: 18000,
      endMs: 21000,
    };
    const third = {
      ...second,
      sceneId: "3",
      segmentId: "段 3",
      startMs: 21000,
      endMs: 24000,
    };
    const nextScene = {
      ...third,
      sceneId: "4",
      segmentId: "段 4",
      sourceSceneId: "场 2",
      startMs: 24000,
    };
    const shots = [third, nextScene, second, shot];
    expect(storyboardProductionSegmentShots(shot, shots)).toEqual([
      shot,
      second,
    ]);
    expect(storyboardProductionSegmentShots(second, shots)).toEqual([
      shot,
      second,
    ]);
    expect(storyboardProductionSegmentShots(third, shots)).toEqual([third]);
    const authored = { ...second, segmentId: shot.segmentId };
    expect(
      storyboardProductionSegmentShots(third, [shot, authored, third])
    ).toEqual([third]);
  });

  it("整段提交保留时间、连戏和拍摄对象，标记电话声音在画外", () => {
    const prompt = formatStoryboardSegmentVideo({
      aspect: "9:16",
      duration: 8,
      location: "后厨",
      characters: ["秀兰", "秀兰"],
      props: ["盆"],
      references: [
        { slot: "[图1]", name: "秀兰", purpose: "角色参考", version: "hash" },
      ],
      states: [{ shotId: "2", changes: ["盆从门边放到桌上"] }],
      shots: [
        {
          id: "1",
          startMs: 15000,
          endMs: 19000,
          visual: "秀兰看向门框",
          continuity: "盆始终在画面左侧",
        },
        {
          id: "2",
          startMs: 19000,
          endMs: 23000,
          visual: "秀兰听电话",
          speaker: "小周（电话）",
          dialogue: "我马上回来",
        },
      ],
    });
    expect(prompt).toContain("镜头1（0–4秒）");
    expect(prompt).toContain("镜头2（4–8秒）");
    expect(prompt).toContain("[图1] 角色参考 秀兰");
    expect(prompt).toContain("盆始终在画面左侧");
    expect(prompt).toContain("盆从门边放到桌上");
    expect(prompt).toContain("小周（电话）是画外声，不生成说话人入画");
    expect(prompt).not.toContain("我马上回来");
  });

  it("输出三段及段内时钟，在原生模式中只写一次原文对白", () => {
    const first = {
      id: "镜 1",
      startMs: 15000,
      endMs: 18000,
      visual: "许宁低声说：「少了一页。」",
      dialogue: "少了一页。",
      speaker: "许宁",
      sound: "纸边轻响",
    };
    const text = formatStoryboardPrompt({
      originMs: 15000,
      shots: [
        first,
        { id: "镜 2", startMs: 18000, endMs: 22000, visual: "她看向门口" },
      ],
      references: ["无参考图"],
      soundMode: "native",
    });
    expect(text.split("\n\n").map((section) => section.split("\n")[0])).toEqual(
      ["【参考】", "【叙事】", "【约束】"]
    );
    expect(text).toContain("0–3秒");
    expect(text).toContain("3–7秒");
    expect(text).toContain("纸边轻响");
    expect(text.match(/少了一页。/g)).toHaveLength(1);
  });

  it("默认交给后期配音，复制时去掉媒体地址", () => {
    const text = formatStoryboardPrompt({
      originMs: 0,
      shots: [
        {
          id: "镜 1",
          startMs: 0,
          endMs: 1250,
          visual: "许宁指向交接表 /api/asset-media/private.png",
          dialogue: "少了一页。",
          sound: "纸边轻响",
        },
      ],
      references: ["交接表 https://storage.example/file?Signature=private"],
    });
    expect(text).toContain("0–1.25秒");
    expect(text).not.toMatch(/少了一页|纸边轻响|\/api\/asset-media|Signature/);
  });

  it("保留顺序，Muse 起画图占首槽，单首帧通道只展示起画图", () => {
    const references = [
      { name: "许宁", kind: "character" as const, version: "v1" },
    ];
    const first = { name: "上一镜尾帧", version: "r2" };
    expect(
      storyboardVideoSlots("muse2api", first, references).map(
        ({ slot, name }) => [slot, name]
      )
    ).toEqual([
      ["[图1]", "上一镜尾帧"],
      ["[图2]", "许宁"],
    ]);
    expect(storyboardVideoSlots("muse2api", null, references)[0].slot).toBe(
      "[图1]"
    );
    expect(
      storyboardVideoSlots("flow2api", first, references).map(
        ({ name }) => name
      )
    ).toEqual(["上一镜尾帧"]);
  });
});
