import { describe, expect, it } from "vitest";
import {
  buildTimedEpisode,
  parseTraditionalScript,
  timedDefaults,
} from "@/lib/timed-storyboard";
import {
  buildJimengAssetPrompts,
  JIMENG_ASSET_STYLE,
} from "@/lib/assets/jimeng-prompts";
import {
  readRecognitionReport,
  readRecognitionDecisions,
  readRecognitionResult,
  storyboardEvidence,
  readStateResult,
} from "@/lib/assets/storyboard-analysis";

const evidence = [
  {
    key: "1/1-1/S15",
    episodeId: "1",
    sceneId: "1-1",
    shotId: "S15",
    text: "吴敏摊开服务费用接班表。",
  },
];

describe("分镜资产识别合同", () => {
  it("识别同行人物和道具字段", () => {
    const episode = parseTraditionalScript(
      "第1集\n1-1 周家\n人物：吴敏（下午）。道具：接班表、笔。\n△吴敏摊开表。"
    ).episodes[0];
    expect(episode.scenes[0].characters).toEqual(["吴敏（下午）"]);
    expect(episode.scenes[0].props).toEqual(["接班表", "笔"]);
  });

  it("剔除模型伪造镜头与原文，确定类型对应画幅", () => {
    const candidate = {
      kind: "prop",
      name: "服务费用接班表",
      priority: "P0",
      method: "image",
      reason: "需要辨认同一表格",
      description: "接班表",
      appearances: [{ shot: "1/1-1/S15", quote: "吴敏摊开服务费用接班表" }],
    };
    const result = readRecognitionResult(
      JSON.stringify({
        assets: [
          candidate,
          {
            ...candidate,
            name: "假词",
            appearances: [{ shot: "missing", quote: "不存在" }],
          },
        ],
      }),
      evidence
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      name: candidate.name,
      aspectRatio: "1:1",
      priority: "P0",
    });
  });

  it("用独立镜号和对应的逐字引文核对保留项，不能靠 P0、重复引文或台词强行入选", () => {
    const shot = evidence[0].key;
    const next = "1/1-1/S16";
    const refs = [
      {
        ...evidence[0],
        text: "场次道具：镜子、火柴\n吴敏放下手帕，拿起皮箱，特写铜锁，台灯照亮床头。\n对白：吴敏：火柴在哪？",
      },
      {
        ...evidence[0],
        key: next,
        shotId: "S16",
        text: "皮箱落地，台灯熄灭。",
      },
    ];
    const prop = (name: string, quote = name, id = shot) => ({
      name,
      kind: "prop",
      priority: "P0",
      method: "image",
      reason: "模型认为重要",
      description: "",
      appearances: [{ shot: id, quote }],
    });
    const raw = JSON.stringify({
      assets: [
        { ...prop("手帕"), method: "describe" },
        { ...prop("手帕", "放下手帕"), method: "describe" },
        prop("铜锁"),
        prop("皮箱"),
        prop("皮箱", "皮箱落地", next),
        {
          ...prop("台灯"),
          method: "describe",
          priority: "P2",
          appearances: [
            { shot, quote: "台灯" },
            { shot: next, quote: "台灯" },
          ],
        },
        prop("镜子"),
        prop("火柴"),
        prop("手镯", "吴敏放下手帕"),
        prop("花盆", "花盆", "无效镜头"),
      ],
    });
    const report = readRecognitionReport(raw, refs);
    expect(readRecognitionResult(raw, refs)).toEqual(report.assets);
    expect(readRecognitionDecisions(raw, refs)).toEqual(report.decisions);
    expect(report.assets.map(({ name }) => name)).toEqual(["铜锁", "皮箱"]);
    expect(report.assets[1].appearances.map(({ shot }) => shot)).toEqual([
      shot,
      next,
    ]);
    expect(report.decisions).toMatchObject([
      { name: "手帕", occurrences: 1, selected: false },
      { name: "铜锁", occurrences: 1, selected: true },
      { name: "皮箱", occurrences: 2, selected: true },
      { name: "台灯", occurrences: 2, selected: false, score: 0 },
    ]);
  });

  it("只给屏显文字的实际载体建档，镜头中的普通背景不能借用焦点或文字", () => {
    const shot = evidence[0].key;
    const refs = [
      {
        ...evidence[0],
        text: "台历没有特写，纸杯放在桌上，手机显示「通过」。特写钥匙。",
      },
    ];
    const raw = JSON.stringify({
      assets: ["纸杯", "手机", "台历", "车钥匙"].map((name) => ({
        name,
        kind: "prop",
        priority: "P1",
        method: ["手机", "车钥匙"].includes(name) ? "image" : "describe",
        reason: "文字",
        description: "",
        displayText: "通过",
        aliases: name === "车钥匙" ? ["钥匙"] : [],
        appearances: [{ shot, quote: name === "车钥匙" ? "钥匙" : name }],
      })),
    });
    const report = readRecognitionReport(raw, refs);
    expect(report.assets).toMatchObject([
      { name: "手机", displayText: "通过" },
      { name: "车钥匙", displayText: undefined },
    ]);
    expect(
      report.decisions
        .filter(({ selected }) => !selected)
        .map(({ name }) => name)
    ).toEqual(["纸杯", "台历"]);
  });

  it("保留屏显金额中的标点，屏幕里写到的道具不算实际入镜", () => {
    const shot = evidence[0].key;
    const displayText = "钥匙赔偿 8,500 元";
    const refs = [{ ...evidence[0], text: `手机屏显「${displayText}」。` }];
    const raw = JSON.stringify({
      assets: ["手机", "钥匙"].map((name) => ({
        name,
        kind: "prop",
        priority: "P0",
        method: "image",
        reason: "显示",
        description: "",
        displayText,
        appearances: [{ shot, quote: name }],
      })),
    });
    const report = readRecognitionReport(raw, refs);
    expect(report.assets).toMatchObject([{ name: "手机", displayText }]);
    expect(report.decisions).toMatchObject([{ name: "手机", selected: true }]);
  });

  it("把导演景别绑定到焦点，不让场次清单和画外对白伪造镜头", () => {
    const board = buildTimedEpisode(
      parseTraditionalScript(
        "第1集\n1-1 周家\n人物：吴敏。道具：时钟、旧扇、木盒。\n△吴敏放下旧扇，手指抚过木盒。"
      ).episodes[0],
      timedDefaults,
      undefined,
      { fitDuration: false }
    );
    const first = board.scenes[0].segments[0].shots[0];
    first.shotSize = "特写";
    first.direction = {
      focus: "木盒",
      characters: [{ name: "吴敏", framing: "偏右" }],
      props: ["木盒", "旧扇"],
    } as typeof first.direction;
    first.dialogue = "时钟呢？";
    first.speaker = "旁白";
    const refs = storyboardEvidence([board]);
    const raw = JSON.stringify({
      assets: ["时钟", "旧扇", "木盒"].map((name) => ({
        name,
        kind: "prop",
        priority: "P0",
        method: name === "木盒" ? "image" : "describe",
        reason: "模型判断",
        description: "",
        appearances: [{ shot: refs[0].key, quote: name }],
      })),
    });
    const report = readRecognitionReport(raw, refs);
    expect(report.assets.map(({ name }) => name)).toEqual(["木盒"]);
    expect(report.decisions.map(({ name }) => name)).toEqual(["旧扇", "木盒"]);
  });

  it("状态绑定使用已确认的资产 ID 和存在的镜头", () => {
    const state = {
      assetId: "table",
      shot: "1/1-1/S15",
      quote: "摊开服务费用接班表",
      start: "收起",
      end: "空表",
    };
    expect(
      readStateResult(
        JSON.stringify({ states: [state, { ...state, assetId: "alien" }] }),
        evidence,
        ["table"]
      )
    ).toEqual([state]);
  });

  it("独立输出有引文的各套服装、神兽及群像，略过无依据的扩展", () => {
    const shot = evidence[0].key;
    const line =
      "吴敏先穿灰呢外套，随后换红丝绸礼服。苍龙落地，药族女医相继走入。羽族使团站在门内。";
    const candidate = {
      kind: "character",
      name: "吴敏",
      description: "灰呢外套和红丝绸礼服",
      priority: "P0",
      method: "image",
      reason: "入镜",
      appearances: [{ shot, quote: "吴敏先穿灰呢外套" }],
    };
    const special = (name: string, kind: string, quote: string) => ({
      ...candidate,
      name,
      appearances: [{ shot, quote: name }],
      jimeng: { subject: { kind, shot, quote } },
    });
    const recognized = readRecognitionResult(
      JSON.stringify({
        assets: [
          {
            ...candidate,
            jimeng: {
              identity: "长眉，窄下颌",
              outfits: [
                {
                  name: "日常",
                  description: "灰呢外套",
                  shot,
                  quote: "穿灰呢外套",
                },
                {
                  name: "礼服",
                  description: "红丝绸礼服",
                  shot,
                  quote: "换红丝绸礼服",
                },
                { name: "制服", description: "军装", shot, quote: "穿制服" },
              ],
            },
          },
          special("苍龙", "creature", "苍龙落地"),
          special("药族女医", "same-clan", "药族女医相继走入"),
          special("羽族使团", "other-clan", "羽族使团站在门内"),
          special("幽兽", "creature", "幽兽爬出"),
        ],
      }),
      [{ ...evidence[0], text: line }]
    );
    const prompts = buildJimengAssetPrompts(recognized);
    expect(prompts.map(({ title }) => title)).toEqual([
      "吴敏 · 日常 · 9:16",
      "吴敏 · 礼服 · 9:16",
      "苍龙 · 神兽",
      "药族女医 · 同族群像",
      "羽族使团 · 异族群像",
    ]);
    expect(prompts[0].text).toContain("长眉，窄下颌");
    expect(prompts[0].text).toContain("九头身");
    expect(prompts[0].text).not.toContain("红丝绸礼服");
    expect(prompts[1].text).toContain("长眉，窄下颌");
    expect(
      prompts.every(({ text }) => text.startsWith(JIMENG_ASSET_STYLE))
    ).toBe(true);
  });

  it("为基础场景和每个道具分别排版，保留画面文字", () => {
    const [scene, prop] = buildJimengAssetPrompts([
      { kind: "location", name: "巷口", description: "青砖夹道" },
      {
        kind: "prop",
        name: "门牌",
        description: "铜制",
        displayText: "甲字三号",
      },
    ]);
    expect(scene.text).toMatch(
      /正面视图[\s\S]*侧面视图[\s\S]*背面视图[\s\S]*45 度透视视图/
    );
    expect(scene.text).toMatch(
      /右下方为俯视布局图[\s\S]*左下方为场景细节研究区/
    );
    expect(prop.text).toContain(
      "16:9 横图，同一件道具的正面、侧面、背面三视图"
    );
    expect(prop.text).toContain("甲字三号");
  });
});
