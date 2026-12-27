import { it, expect } from "vitest";
import { createDirectorRequest } from "@/lib/director";
import {
  parseDirectorDecision,
  directorRole,
} from "@/services/creation-director-decision";
import { ChoiceReplyZ, revisionOption } from "@/lib/creation-choices";
import { randomUUID } from "node:crypto";
const fields = {
  intent: "storyboard_revision",
  episode: 1,
  sceneIds: ["1-1"],
  pilot: true,
  deliverable: "storyboard_with_muse_execution",
  preserveDirectorLayer: true,
  mediaExecution: false,
  confidence: 0.99,
};
const read = (extra = {}) =>
  parseDirectorDecision(
    JSON.stringify({ ...fields, ...extra }),
    "前面那场换成执行稿"
  );
it("试点只识别一集，禁止扩大范围、触发媒体或夹带报价", () => {
  const d = read();
  expect(d).toMatchObject(fields);
  if ("confidence" in d)
    expect(directorRole(d)).toMatchObject({
      stage: "storyboard",
      mode: "mutate",
    });
  for (const extra of [
    { episodeCount: 2 },
    { sceneIds: [] },
    { sceneIds: ["2-1"] },
    { mediaExecution: true },
    { preserveDirectorLayer: false },
    { scope: "all" },
    { confidence: 0.5 },
  ])
    expect(read(extra).intent).not.toBe("storyboard_revision");
  expect(
    createDirectorRequest({
      content: "第1集先核对分镜",
      requestId: "one",
      scope: { type: "project", id: "one" },
    }).ambiguity
  ).toEqual([]);
});
it("可以读取完整代码围栏，损坏的回复不可执行", () => {
  expect(
    parseDirectorDecision("```json\n" + JSON.stringify(fields) + "\n```", "")
      .intent
  ).toBe("storyboard_revision");
  expect(
    parseDirectorDecision('{"intent":"storyboard_revision"', "").intent
  ).toBe("unavailable");
});

it("识别视频预检触发的导演字段修复候选", () => {
  const d = parseDirectorDecision(
    JSON.stringify({
      intent: "storyboard_revision",
      episode: 1,
      sceneIds: ["1-1"],
      pilot: true,
      repair: "director_continuity",
      confidence: 0.99,
    }),
    "让创作 Agent 修复当前镜头的视线和机位"
  );
  expect(d).toMatchObject({
    intent: "storyboard_revision",
    repair: "director_continuity",
    episode: 1,
    sceneIds: ["1-1"],
  });
});
it("仅原始问题上的标识和下标同时一致才恢复动作", () => {
  const optionId = randomUUID(),
    turnId = randomUUID();
  const option = {
    label: "试点",
    optionId,
    revision: {
      episode: 1,
      sceneIds: ["1-1"],
      pilot: true,
      deliverable: "storyboard_with_muse_execution" as const,
    },
  };
  const q = [{ question: "范围", options: [option, "暂缓"] }];
  const reply = ChoiceReplyZ.parse({ turnId, answers: [0], optionId });
  expect(revisionOption(q, reply)).toEqual(option);
  for (const other of [
    { optionId: randomUUID() },
    { answers: [1] },
    { answers: ["试点"] },
    { optionId: undefined },
  ])
    expect(revisionOption(q, { ...reply, ...other })).toBeUndefined();
  expect(ChoiceReplyZ.safeParse({ ...reply, action: "adopt" }).success).toBe(
    false
  );
});

it("从旧选择卡恢复明确的场次试点，不再次依赖总导演模型", async () => {
  const { enrichRevisionQuestions, revisionSelection } =
    await import("@/lib/creation-choices");
  const turnId = randomUUID();
  const questions = [
    {
      question: "本轮先处理范围怎么定？",
      options: [
        {
          label: "先做1-1九镜试点",
          description:
            "按上一轮要求先验证导演分镜到Muse提示词的转换，再决定是否推广",
          recommended: true,
        },
        "直接处理全部77镜",
      ],
    },
  ];
  expect(revisionSelection(questions, { turnId, answers: [0] })).toMatchObject({
    revision: {
      episode: 1,
      sceneIds: ["1-1"],
      pilot: true,
      deliverable: "storyboard_with_muse_execution",
    },
  });
  expect(
    enrichRevisionQuestions(questions, turnId)[0].options[0]
  ).toMatchObject({
    revision: {
      episode: 1,
      sceneIds: ["1-1"],
      pilot: true,
    },
  });
});

it("不把否定或缺少场号的选项升级为分镜执行", async () => {
  const { revisionSelection } = await import("@/lib/creation-choices");
  const turnId = randomUUID();
  expect(
    revisionSelection(
      [{ question: "范围", options: ["暂不做试点", "先讨论方案"] }],
      { turnId, answers: [0] }
    )
  ).toBeUndefined();
  expect(
    revisionSelection(
      [{ question: "范围", options: ["先做试点", "全部处理"] }],
      { turnId, answers: [0] }
    )
  ).toBeUndefined();
});
