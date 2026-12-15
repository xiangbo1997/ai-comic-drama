import { describe, expect, it } from "vitest";
import {
  extractStoryboardAssets,
  extractTextStoryboardAssets,
  requestedAssetRatios,
  storyboardAssetRatio,
  storyboardCandidateDefinition,
  type StoryboardAssetCandidate,
} from "@/lib/assets/storyboard-intake";
import {
  buildTimedEpisode,
  parseTraditionalScript,
  timedDefaults,
  type TimedEpisode,
} from "@/lib/timed-storyboard";

const appointmentMessage = "体检预约成功：周五上午九点";

function expectCareSceneAssets(assets: StoryboardAssetCandidate[]) {
  expect(assets.filter(({ kind }) => kind === "character")).toEqual([
    expect.objectContaining({
      name: "林秀兰",
      voiceId: expect.any(String),
      voiceDirection: "平静",
    }),
  ]);
  const props = assets.filter(({ kind }) => kind === "prop");
  expect(
    props.map(({ name, aspectRatio }) => [name, aspectRatio]).sort()
  ).toEqual(
    [
      ["体检预约单", "1:1"],
      ["照护记录及副本", "1:1"],
      ["手机", "1:1"],
      ["钥匙", "1:1"],
    ].sort()
  );
  const phone = props.find(({ name }) => name === "手机");
  expect(phone?.displayText).toBe(appointmentMessage);
  expect(props.find(({ name }) => name === "钥匙")?.occurrences).toHaveLength(
    2
  );
}

describe("storyboard asset intake", () => {
  it("distinguishes vertically framed vehicles from handheld prop references", () => {
    expect(storyboardAssetRatio("character", "林秀兰")).toBe("9:16");
    expect(storyboardAssetRatio("location", "酒店")).toBe("9:16");
    expect(storyboardAssetRatio("prop", "红色跑车")).toBe("9:16");
    expect(storyboardAssetRatio("prop", "红色跑车模型")).toBe("1:1");
    expect(storyboardAssetRatio("prop", "跑车车钥匙")).toBe("1:1");
    expect(
      requestedAssetRatios("prop", "跑车", { imageAspectRatio: "4:3" }, true)
    ).toEqual(["4:3"]);
    expect(requestedAssetRatios("location", "老宅", {}, false)[0]).toBe("16:9");
  });

  it("combines repeated assets between chapters and sets a voice for dialogue roles", () => {
    const board: TimedEpisode = {
      episodeId: "1",
      title: "第一集",
      durationMs: 1000,
      options: timedDefaults,
      warnings: [],
      scenes: [
        {
          id: "1-1",
          location: "酒店",
          characters: ["林秀兰"],
          props: ["跑车", "签字笔"],
          anchor: "宴会厅门口",
          opening: "",
          segments: [
            {
              id: "s1",
              startMs: 0,
              endMs: 1000,
              shots: [
                {
                  id: "a1",
                  startMs: 0,
                  endMs: 1000,
                  visual: "林秀兰拿出签字笔。",
                  shotSize: "",
                  camera: "",
                  lighting: "",
                  speaker: "林秀兰（平静）",
                  dialogue: "我不签。",
                },
                {
                  id: "a2",
                  startMs: 0,
                  endMs: 1000,
                  visual: "",
                  shotSize: "",
                  camera: "",
                  lighting: "",
                  speaker: "旁白",
                  dialogue: "现场安静下来。",
                },
              ],
            },
          ],
        },
      ],
    };
    const assets = extractStoryboardAssets([
      board,
      { ...board, episodeId: "2", title: "第二集" },
    ]);
    expect(assets).toHaveLength(4);
    expect(assets.find(({ name }) => name === "签字笔")).toMatchObject({
      aspectRatio: "1:1",
      occurrences: ["第一集 · 1-1", "第二集 · 1-1"],
    });
    const role = assets.find(({ name }) => name === "林秀兰")!;
    expect(role.voiceDirection).toBe("平静");
    expect(storyboardCandidateDefinition(role)).toMatchObject({
      voiceId: expect.any(String),
      voiceProvider: "volcano",
    });
  });

  it("reads exported text and shot drafts with inline asset mentions", () => {
    const text = [
      "第一集 · 15s",
      "1-1  酒店",
      "人物 林秀兰",
      "道具 签字笔",
      "林秀兰：我不签",
      "第二集",
      "分镜01：总时长：15s",
      "场景：酒店@酒店-1",
      "人物：林秀兰@林秀兰-1",
      "道具：签字笔@签字笔-1，红色跑车，跑车车钥匙",
      "△特写：红色跑车和跑车车钥匙。",
      "台词（林秀兰的声音：平静）：再等等。",
    ].join("\n");
    const assets = extractTextStoryboardAssets(text);
    expect(assets.map(({ name, aspectRatio }) => [name, aspectRatio])).toEqual([
      ["酒店", "9:16"],
      ["林秀兰", "9:16"],
      ["签字笔", "1:1"],
      ["红色跑车", "9:16"],
      ["跑车车钥匙", "1:1"],
    ]);
    expect(assets.find(({ name }) => name === "林秀兰")?.voiceDirection).toBe(
      "平静"
    );
  });

  it("keeps explicitly bound props and their text even when the shot uses a generic description", () => {
    const [episode] = parseTraditionalScript(
      "第一集\n1-1 面馆\n道具：纸杯、白黑小票机、神秘小票\n△一张白纸往前顶。"
    ).episodes;
    const board = buildTimedEpisode(episode, timedDefaults);
    const [shot] = board.scenes[0].segments[0].shots;
    shot.direction = {
      intent: "建立异常",
      focus: "纸口",
      framingReason: "看清出纸",
      cameraPosition: "柜台外侧",
      axisSide: "neutral",
      performance: "白纸顶出",
      cut: "切许禾反应",
      role: "detail",
      characters: [],
      props: ["白黑小票机", "神秘小票"],
      performanceMs: 1000,
      pauseMs: 0,
    };
    shot.evidenceLayers = [
      {
        prop: "神秘小票",
        assetId: "receipt-slip",
        sourceLine: 4,
        text: "把店还给我",
        x: 0.25,
        y: 0.25,
        width: 0.5,
        height: 0.15,
        startMs: 0,
        endMs: 1000,
      },
    ];
    const props = extractStoryboardAssets([board]).filter(
      ({ kind }) => kind === "prop"
    );
    expect(props.map(({ name }) => name)).toEqual(["白黑小票机", "神秘小票"]);
    expect(props[0].description).toContain("一张白纸往前顶。");
    expect(props[1].displayText).toBe("把店还给我");
  });

  it("keeps action-only phone displays and reclassifies paperwork in text imports", () => {
    const text = [
      "第一集",
      "1-1 诊室",
      "人物：林秀兰、体检预约单、照护记录及副本",
      "道具：纸杯、钥匙",
      "△窗台上放着一个纸杯。",
      `△林秀兰亮出手机，屏幕显示「${appointmentMessage}」。`,
      "台词（林秀兰的声音：平静）：我们先核对照护记录。",
      "1-2 等候室",
      "人物：林秀兰",
      "道具：钥匙",
      "△林秀兰走进等候室。",
    ].join("\n");
    expectCareSceneAssets(extractTextStoryboardAssets(text));
  });

  it("recovers a phone display stored as a speaker in existing timed boards", () => {
    const text = [
      "第一集",
      "1-1 诊室",
      "人物：林秀兰、体检预约单、照护记录及副本",
      "道具：体检预约单、纸杯、钥匙",
      "△窗台上放着一个纸杯。",
      `手机屏幕：${appointmentMessage}`,
      "林秀兰（平静）：我们先核对照护记录。",
      "1-2 等候室",
      "人物：林秀兰",
      "道具：钥匙",
      "△林秀兰走进等候室。",
    ].join("\n");
    const [episode] = parseTraditionalScript(text).episodes;
    const board = buildTimedEpisode(episode, timedDefaults);
    expectCareSceneAssets(extractStoryboardAssets([board]));
  });
  it("preserves punctuation in a phone insert and does not use another screen", () => {
    const assets = extractTextStoryboardAssets(
      [
        "场景：客厅",
        "道具：手机、纸杯",
        "△手机放在桌上，电视屏幕显示「中奖名单」。",
        "△秀兰亮出手机，屏幕显示「体检预约；请带齐证件！」。",
      ].join("\n")
    );
    expect(assets.find(({ name }) => name === "手机")).toMatchObject({
      displayText: "体检预约；请带齐证件！",
    });
    expect(assets.some(({ name }) => name === "纸杯")).toBe(false);
  });
});
