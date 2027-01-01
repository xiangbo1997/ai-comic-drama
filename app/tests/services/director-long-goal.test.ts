import { describe, expect, it, vi } from "vitest";
import { listAutoFix, STAGE_STOPS, storyboardStop } from "@/lib/stage-stop";
import {
  approvalMessage,
  matchesQuote,
  readApproval,
  declineSpending,
  readPlainAnswer,
} from "@/lib/goal-approval";
import {
  asksForFilm,
  asksForStoryboard,
  goalsEnabled,
  nextGoalStep,
  onlyEpisode,
  type GoalFacts,
} from "@/services/director/goal";

const now = 1_000_000;
const facts = (over: Partial<GoalFacts> = {}): GoalFacts => ({
  scriptReady: true,
  busy: false,
  episodes: [
    { episode: 1, revisionId: "r1", board: false },
    { episode: 2, revisionId: "r2", board: false },
  ],
  ...over,
});
const done = (list?: "ready" | "failed" | "processing") =>
  facts({
    episodes: [1, 2].map((episode) => ({
      episode,
      revisionId: "r" + episode,
      board: true,
      list,
    })),
  });

describe("跨阶段目标按产物决定下一步", () => {
  it("剧本没通过终审或有任务在途时只等待", () => {
    expect(nextGoalStep({}, facts({ scriptReady: false }), now).kind).toBe(
      "wait"
    );
    expect(nextGoalStep({}, facts({ busy: true }), now).kind).toBe("wait");
    expect(nextGoalStep({}, facts({ episodes: [] }), now).kind).toBe("wait");
  });
  it("F-23 按集号补缺的分镜，已有的跳过", () => {
    expect(nextGoalStep({}, facts(), now)).toMatchObject({
      kind: "storyboard",
      episode: 1,
    });
    const partly = facts();
    partly.episodes[0].board = true;
    expect(nextGoalStep({}, partly, now)).toMatchObject({
      kind: "storyboard",
      episode: 2,
    });
  });
  it("F-24 租约内不重复；过期后有产物就继续，没有就停下，换稿按新稿判断", () => {
    const step = { episode: 1, revisionId: "r1", token: "t", until: now + 1 };
    expect(nextGoalStep({ step }, facts(), now).kind).toBe("wait");
    const expired = { ...step, until: now - 1 };
    expect(nextGoalStep({ step: expired }, facts(), now)).toEqual({
      kind: "unknown",
      episode: 1,
    });
    const saved = facts();
    saved.episodes[0].board = true;
    expect(nextGoalStep({ step: expired }, saved, now)).toMatchObject({
      kind: "storyboard",
      episode: 2,
    });
    expect(
      nextGoalStep({ step: { ...expired, revisionId: "old" } }, facts(), now)
        .kind
    ).toBe("storyboard");
  });
  it("分镜齐了再等清单，清单失败或超时也要交结果", () => {
    expect(nextGoalStep({}, done(), now).kind).toBe("lists");
    const goal = { listsSince: now - 1000 };
    expect(nextGoalStep(goal, done("processing"), now).kind).toBe("wait");
    expect(nextGoalStep(goal, done("ready"), now).kind).toBe("finish");
    expect(nextGoalStep(goal, done("failed"), now).kind).toBe("finish");
    expect(
      nextGoalStep({ listsSince: now - 601_000 }, done("processing"), now).kind
    ).toBe("finish");
  });
  it("F-22 只有作者原话提到分镜才算交代，开关可停用", () => {
    expect(asksForStoryboard("写完接着拆分镜")).toBe(true);
    expect(asksForStoryboard("写完这一集")).toBe(false);
    expect(goalsEnabled()).toBe(true);
    vi.stubEnv("DIRECTOR_GOALS", "0");
    expect(goalsEnabled()).toBe(false);
    vi.unstubAllEnvs();
  });
  it("F-28 F-29 F-32 只有确定已返回、内容不能用时才自动修", () => {
    const fix = (outcome?: string) =>
      STAGE_STOPS[storyboardStop({ outcome }, "")].autoFix;
    expect(fix("rejected")).toBe(true);
    expect(fix("truncated")).toBe(true);
    expect(fix("unknown")).toBe(false);
    expect(fix(undefined)).toBe(false);
    expect(
      storyboardStop(undefined, "请在设置里启用对话模型，再生成本集分镜。")
    ).toBe("storyboard_config");
    expect(storyboardStop(undefined, "其他")).toBe("storyboard_failed");
    expect(listAutoFix("文字模型的答复格式无法读取。请重新判断本集。")).toBe(
      true
    );
    expect(listAutoFix("文字模型响应超时。请重新判断本集。")).toBe(false);
    expect(
      listAutoFix("主文字模型响应超时，备用文字模型的答复格式无法读取。")
    ).toBe(false);
  });
});

describe("F-35 批准花费只认完整原话", () => {
  const quote = {
    scope: "r1:all",
    episode: 1,
    stage: "all" as const,
    amounts: [126, 63],
  };
  const answer = (message: string) => {
    const approval = readApproval(message);
    return !!approval && matchesQuote(quote, approval);
  };
  it("两个报价金额都能批，集数、金额、阶段不符都不算", () => {
    expect(answer(approvalMessage(1, "all", 126))).toBe(true);
    expect(answer(approvalMessage(1, "all", 63))).toBe(true);
    expect(answer(approvalMessage(1, "all", 200))).toBe(false);
    const stage = { ...quote, stage: "images" as const };
    for (const [episode, ok] of [
      [1, true],
      [2, false],
    ] as const)
      expect(
        matchesQuote(
          stage,
          readApproval(approvalMessage(episode, "images", 126))!
        )
      ).toBe(ok);
    expect(answer(approvalMessage(1, "images", 126))).toBe(false);
    expect(readApproval("同意")).toBeUndefined();
    expect(
      readApproval(approvalMessage(1, "all", 126) + "，另外把结局改掉")
    ).toBeUndefined();
  });
  it("F-46 F-50 作者直接打字的同意和不同意按固定规则认", () => {
    for (const text of [
      "同意",
      "我同意。",
      "同意自动扣积分",
      "好的，同意自动扣积分，一路做到成片",
      "可以，同意",
    ])
      expect(readPlainAnswer(text), text).toEqual({ kind: "yes", weak: false });
    expect(readPlainAnswer("同意，上限 300 积分")).toEqual({
      kind: "yes",
      weak: false,
      limit: 300,
    });
    for (const text of ["可以", "好的", "没问题", "开始吧"])
      expect(readPlainAnswer(text), text).toEqual({ kind: "yes", weak: true });
    for (const text of ["不同意", "先不扣积分", declineSpending])
      expect(readPlainAnswer(text), text).toEqual({ kind: "no" });
    for (const text of [
      "同意改结局",
      "可以先看看剧本吗",
      "上限 300 积分",
      "同意，上限 0 积分",
      "成片要多久",
      "",
    ])
      expect(readPlainAnswer(text), text).toBeUndefined();
  });
  it("拍成片要作者自己说出来，点名一集时只做那一集", () => {
    expect(asksForFilm("把这一集拍出来")).toBe(true);
    expect(asksForFilm("写完剧本就行")).toBe(false);
    expect(onlyEpisode("把第 3 集拍出来", 3)).toBe(3);
    expect(onlyEpisode("一路做到成片", 3)).toBeUndefined();
    expect(onlyEpisode("第1集到第5集都拍出来", 1)).toBeUndefined();
  });
  it("自己的出图和拍摄任务在途时不会卡住，剧本改动仍先等待", () => {
    const goal = { through: "film" as const, listsSince: now };
    const busy = { ...done("ready"), busy: true };
    expect(nextGoalStep(goal, busy, now).kind).toBe("finish");
    expect(nextGoalStep({ listsSince: now }, busy, now).kind).toBe("wait");
    expect(nextGoalStep(goal, { ...busy, scriptReady: false }, now).kind).toBe(
      "wait"
    );
  });
});
