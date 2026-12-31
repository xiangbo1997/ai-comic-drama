import { describe, expect, it, vi } from "vitest";
import { listAutoFix, STAGE_STOPS, storyboardStop } from "@/lib/stage-stop";
import {
  asksForStoryboard,
  goalsEnabled,
  nextGoalStep,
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
    vi.stubEnv("DIRECTOR_RUNTIME", "1");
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
