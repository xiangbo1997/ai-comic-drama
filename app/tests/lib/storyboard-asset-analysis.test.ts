import { describe, expect, it } from "vitest";
import { parseTraditionalScript } from "@/lib/timed-storyboard";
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
});
