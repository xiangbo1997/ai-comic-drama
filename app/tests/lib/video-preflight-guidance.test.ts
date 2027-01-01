import { describe, expect, it } from "vitest";
import {
  directorRepairQuestion,
  videoPreflightGuidance,
} from "@/lib/video-preflight-guidance";

describe("videoPreflightGuidance", () => {
  it("summarizes every blocker on the first shot and gives the next action", () => {
    const text = videoPreflightGuidance(1, {
      blockers: [
        {
          code: "CONTINUITY_INVALID",
          message:
            "第1集 妈，你的退休金呢？ · 1 · 1-1/S1：1-1/S1 · 连戏待确认 · 入镜 · 王秀兰 需补视线",
          shotId: "card-1",
          action: "核对本镜与前镜的连戏依据并保存",
        },
        {
          code: "MODEL_INPUT_INVALID",
          message:
            "第1集 妈，你的退休金呢？ · 1 · 1-1/S1：1-1/S1 · 请补充焦距、景别、构图及机位。",
          shotId: "card-1",
          action: "核对镜头设置和模型限制",
        },
        {
          code: "CONTINUITY_INVALID",
          message:
            "第1集 妈，你的退休金呢？ · 2 · 1-1/S2：1-1/S2 · 连戏待确认 · 入镜 · 王建国 需补视线",
          shotId: "card-2",
          action: "核对本镜与前镜的连戏依据并保存",
        },
      ],
      summary: {
        shots: 9,
        ready: 0,
        completed: 0,
        unknown: 0,
        stale: 0,
        estimatedCredits: null,
      },
    });

    expect(text).toContain("第 1 集尚未提交");
    expect(text).toContain("先处理 1-1/S1");
    expect(text).toContain("王秀兰 需补视线、请补充焦距、景别、构图及机位");
    expect(text).toContain("其余 1 个镜头");
    expect(text).toContain("导演修复候选");
    expect(text).not.toContain("打开本集视频画板");
    expect(text).toContain("不会提交视频或扣费");
    expect(text).not.toContain("王建国 需补视线");
  });

  it("does not invent a blocker when the preflight has no details", () => {
    const text = videoPreflightGuidance(1, {
      blockers: [],
      summary: {
        shots: 9,
        ready: 9,
        completed: 0,
        unknown: 0,
        stale: 0,
        estimatedCredits: 90,
      },
    });

    expect(text).toBe("第 1 集可以提交 9 镜视频，等待费用确认。");
  });

  it("写法提醒最多列三条，不改变能否提交的说法", () => {
    const text = videoPreflightGuidance(1, {
      blockers: [],
      summary: {
        shots: 1,
        ready: 1,
        completed: 0,
        unknown: 0,
        stale: 0,
        estimatedCredits: 10,
      },
      cards: [
        { title: "开场", wordingNotes: ["一", "二", "三", "四"] },
      ] as never,
    });
    expect(text).toContain("可以提交 1 镜视频");
    expect(text).toContain("有 4 条写法提醒，不影响提交");
    expect(text).toContain("开场：三");
    expect(text).not.toContain("开场：四");
  });

  it("offers a scoped director repair candidate for a repairable blocker", () => {
    const question = directorRepairQuestion(1, {
      blockers: [
        {
          code: "CONTINUITY_INVALID",
          shotId: "1-1/S1",
          message: "第1集 · 1 · 1-1/S1：连戏待确认 · 入镜 · 王秀兰 需补视线",
        },
      ],
    });
    expect(question?.options[0]).toMatchObject({
      label: "让创作 Agent 生成导演修复候选",
      revision: {
        episode: 1,
        sceneIds: ["1-1"],
        pilot: true,
        repair: "director_continuity",
      },
    });
  });

  it("does not offer a repair candidate for task-state blockers", () => {
    expect(
      directorRepairQuestion(1, {
        blockers: [
          {
            code: "UNKNOWN_TASK",
            shotId: "1-1/S1",
            message: "原视频任务回执未知",
          },
        ],
      })
    ).toBeUndefined();
  });
});
it("画板卡编号和原镜号分离时按原镜定位道具移动阻断", () => {
  const q = directorRepairQuestion(1, {
    blockers: [
      {
        code: "CONTINUITY_INVALID",
        shotId: "card-a",
        message:
          "第1集 · 1 · 1-2/S6：1-2/S6 · 缴费单 的持有或位置变化没有关联动作",
        action: "核对",
      },
    ],
  });
  expect(q?.options[0]).toMatchObject({ revision: { sceneIds: ["1-2"] } });
});
it("固定服装无法唯一核实时直接提示具体人物，不要求逐镜跳转", () => {
  const text = videoPreflightGuidance(1, {
    blockers: [
      {
        code: "REFERENCE_INVALID",
        shotId: "card",
        message: "1-1/S1：孙丽 未绑定固定服装参考图",
      },
    ],
    summary: {
      shots: 8,
      ready: 7,
      completed: 0,
      unknown: 0,
      stale: 0,
      estimatedCredits: null,
    },
  });
  expect(text).toContain("孙丽");
  expect(text).toContain("对话");
  expect(text).not.toMatch(/打开.*画板|依次显示/);
});
