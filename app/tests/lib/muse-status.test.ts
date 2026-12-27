import { describe, expect, it } from "vitest";
import {
  parseDirectorDecision,
  productionIntent,
} from "@/services/creation-director-decision";
import { museStatusChoice, revisionSelection } from "@/lib/creation-choices";
import {
  describePerformance,
  matchingPreview,
} from "@/services/creation-muse-status";
import type { CreationReceipt } from "@/lib/creation-conversation";

const ref = (name: string, purpose: string) => ({
  name,
  purpose,
  mediaId: name,
  purposes: purpose === "identity" ? ["identity", "costume"] : [purpose],
});
const plan = {
  version: "muse-v2.1",
  submissionAuthorized: false,
  segments: [[1, 2], [3, 4], [5, 6], [7, 8], [9]].map((ids, i) => ({
    seconds: [7, 8, 6, 9, 5][i],
    shots: ids.map((id) => ({ shotId: "1-1/S" + id })),
    references: [ref("王秀兰", "identity"), ref("病房", "space")],
  })),
  directorMs: 25909,
  generationMs: 35000,
  editMs: 29082,
  missingProps: [{ name: "通知单", required: true }],
} as unknown as NonNullable<CreationReceipt["musePerformance"]>;
const original: CreationReceipt = {
  text: "旧消息",
  episodeBoard: {
    episode: 1,
    revisionId: "v6",
    projectId: "board",
    sceneIds: ["1-1"],
  },
  musePerformance: plan,
};
describe("Muse 查询和执行分离", () => {
  it("按选择卡保存的查询目的读取，不用标签推断改稿", () => {
    const questions = [
      {
        question: "看哪一步？",
        options: [
          {
            label: "1-1 试点的效果",
            query: "muse_performance_status" as const,
          },
          "剧本",
        ],
      },
    ];
    const selection = { turnId: "turn", answers: [0] };
    expect(museStatusChoice(questions, selection)).toBe(true);
    expect(revisionSelection(questions, selection)).toBeUndefined();
    expect(museStatusChoice(questions, { ...selection, answers: [1] })).toBe(
      false
    );
    expect(
      museStatusChoice(questions, { ...selection, answers: ["1-1 试点的效果"] })
    ).toBe(false);
  });
  it("查询只读，不把查询提示词、素材、进度转为生成或核价", () => {
    for (const message of [
      "刚才那个到底分了几段？",
      "原稿动过吗，图都挂上没？",
      "别重排，我只看上次的。",
    ]) {
      const d = parseDirectorDecision(
        '{"intent":"muse_performance_status","episode":1,"confidence":0.97}',
        message
      );
      expect(d.intent).toBe("muse_performance_status");
      if ("confidence" in d) expect(productionIntent(d)).toBeUndefined();
    }
    expect(
      parseDirectorDecision(
        '{"intent":"muse_performance_status","episode":2,"confidence":0.95}',
        "第二集呢"
      ).intent
    ).toBe("clarify");
  });
  it("回执按版本、画板和逐镜内容核对，过期、错集、报价均不可当作当前预览", () => {
    expect(matchingPreview(original, structuredClone(original))).toBe(true);
    for (const change of [
      { revisionId: "v7" },
      { projectId: "other" },
      { episode: 2 },
      { sceneIds: ["1-2"] },
    ]) {
      expect(
        matchingPreview(original, {
          ...original,
          episodeBoard: { ...original.episodeBoard!, ...change },
        })
      ).toBe(false);
    }
    const copy = structuredClone(original);
    copy.musePerformance!.segments[0].seconds = 12;
    expect(matchingPreview(copy, original)).toBe(false);
    expect(
      matchingPreview(original, {
        ...original,
        pending: { command: "video", budget: 30 },
      })
    ).toBe(false);
  });
  it("读出已保存的分组、已核实和缺失素材，不把整集或候选图当成已完成", () => {
    const text = describePerformance(plan, 6);
    for (const word of [
      "1-1",
      "九镜",
      "5 段",
      "S3",
      "8 秒",
      "35 秒",
      "王秀兰",
      "病房",
      "通知单",
      "未关联",
      "v6",
    ])
      expect(text).toContain(word);
    expect(text).not.toContain("77 镜");
  });
});
it("旧选项只有查看试点的范围，没有委托另存，不能转成改稿", () => {
  for (const label of [
    "查看 1-1 试点结果",
    "1-1 的 Muse 试点是否完成",
    "只看 1-1 分段",
    "暂时不做 1-1 试点",
  ]) {
    expect(
      revisionSelection(
        [{ question: "试点范围", options: [label, "继续讨论"] }],
        { turnId: "old", answers: [0] }
      )
    ).toBeUndefined();
  }
});
it("不把身份照、无图、选择未核对的候选或过期权限当成已关联", () => {
  const p = structuredClone(plan);
  for (const s of p.segments) s.references[0].purposes = ["identity"];
  expect(describePerformance(p, 6)).not.toContain(
    "已关联人物身份与服装图 王秀兰"
  );
  expect(
    matchingPreview(original, { ...original, musePerformance: undefined })
  ).toBe(false);
  expect(
    matchingPreview(
      { ...original, pending: { command: "video", budget: 15 } },
      original
    )
  ).toBe(false);
});
