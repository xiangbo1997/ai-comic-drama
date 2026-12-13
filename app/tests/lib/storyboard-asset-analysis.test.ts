import { describe, expect, it } from "vitest";
import { parseTraditionalScript } from "@/lib/timed-storyboard";
import {
  buildJimengAssetPrompts,
  JIMENG_ASSET_STYLE,
} from "@/lib/assets/jimeng-prompts";
import {
  readRecognitionResult,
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
