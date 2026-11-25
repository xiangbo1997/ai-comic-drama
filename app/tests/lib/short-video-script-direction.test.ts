import { describe, expect, it } from "vitest";
import {
  buildScriptDirection,
  validateDirectedScript,
  type DirectedScriptInput,
} from "@/lib/short-video/script-direction";
function directed(): DirectedScriptInput {
  const beats = [
    "hook",
    "setup",
    "escalation",
    "escalation",
    "setup",
    "escalation",
    "reversal",
    "payoff",
  ];
  return {
    targetDurationSec: 24,
    ending: "顾客点炒饭却买到演出票，回到开场空盘形成回环",
    characters: [{ name: "阿鼓" }],
    trendContext: {
      topicTitle: "来一份DJ炒饭",
      sourceUrl: "https://www.douyin.com/search/dj",
      evidenceKind: "PUBLIC_BOARD",
      observedAt: "2026-11-25T13:37:40.000Z",
      adaptation: "把后厨打碟变成米粒售票，原创剧情",
    },
    shots: beats.map((beat, index) => ({
      durationSec: [2, 3, 3, 3, 3, 3, 4, 3][index],
      beat,
      shotSize: ["detail", "medium", "closeup", "wide"][index % 4],
      motion: index % 2 ? "zoomOut" : "zoomIn",
      impact: index === 6 ? "shake" : null,
      visualState: `关键帧${index}：猫与锅的可见状态`,
      dialogue: index === 0 ? "饭呢？" : "这单不对。",
      narration: "",
      subtitle: "DJ炒饭",
    })),
  };
}
function invalid(script: DirectedScriptInput) {
  expect(() => validateDirectedScript(script, "motion")).toThrowError(
    expect.objectContaining({ code: "SCRIPT_DIRECTION_INVALID", status: 422 })
  );
}
describe("新动态漫脚本导演约束", () => {
  it("通过八镜多景别脚本，非动态漫不改变旧脚本解析", () => {
    expect(() => validateDirectedScript(directed(), "motion")).not.toThrow();
    expect(() => validateDirectedScript({ shots: [] })).not.toThrow();
    expect(() => validateDirectedScript({ shots: [] }, "video")).not.toThrow();
  });
  it("拒绝三张长图、首镜慢铺垫和时长错配", () => {
    const short = directed();
    short.shots = short.shots.slice(0, 3);
    invalid(short);
    const opening = directed();
    opening.shots[0].durationSec = 3;
    opening.shots[1].durationSec = 2;
    invalid(opening);
    const wrong = directed();
    wrong.targetDurationSec = 25;
    invalid(wrong);
    const long = directed();
    long.shots[2].durationSec = 5;
    long.shots[3].durationSec = 1;
    invalid(long);
  });
  it("拒绝缺少递进、结尾反转、关键帧和景别变化", () => {
    const build = directed();
    build.shots = build.shots.map((s) => ({
      ...s,
      beat: s.beat === "escalation" ? "setup" : s.beat,
    }));
    invalid(build);
    const ending = directed();
    ending.shots[7].beat = "setup";
    invalid(ending);
    const blank = directed();
    blank.shots[4].visualState = " ";
    invalid(blank);
    const sizes = directed();
    sizes.shots = sizes.shots.map((s) => ({ ...s, shotSize: "medium" }));
    invalid(sizes);
  });
  it("拒绝重复推近、非法重音和满屏震动", () => {
    const motion = directed();
    motion.shots = motion.shots.map((s) => ({ ...s, motion: "zoomIn" }));
    invalid(motion);
    const impact = directed();
    impact.shots[2].impact = "glitch";
    invalid(impact);
    const excessive = directed();
    excessive.shots = excessive.shots.map((s) => ({
      ...s,
      impact: "shake",
    }));
    invalid(excessive);
  });
  it("拒绝超速台词、读出角色名和过长字幕", () => {
    const speech = directed();
    speech.shots[0].dialogue = "这是一段根本不可能在两秒之内自然读完的对白";
    invalid(speech);
    const prefix = directed();
    prefix.shots[1].dialogue = "阿鼓：饭呢？";
    invalid(prefix);
    const sub = directed();
    sub.shots[2].subtitle = "字".repeat(25);
    invalid(sub);
  });
  it("热点必须有结构化证据；常青原创明确不冒充热点", () => {
    const missing = directed();
    delete missing.trendContext;
    invalid(missing);
    const noURL = directed();
    noURL.trendContext!.sourceUrl = null;
    invalid(noURL);
    const time = directed();
    time.trendContext!.observedAt = "not-a-date";
    invalid(time);
    const unsafe = directed();
    unsafe.trendContext!.sourceUrl = "javascript:alert(1)";
    invalid(unsafe);
    const evergreen = directed();
    evergreen.trendContext = {
      topicTitle: "原创小剧场",
      evidenceKind: "EVERGREEN",
      observedAt: null,
      sourceUrl: null,
      adaptation: "无最新热点证据的原创剧情",
    };
    expect(() => validateDirectedScript(evergreen, "motion")).not.toThrow();
  });
  it("导演示例只保留字段节拍，不预设具体题材，并指导人物目标与口播留白", () => {
    const system = buildScriptDirection("motion");
    for (const token of [
      "8—10镜",
      "22—30秒",
      "文字后期添加",
      "不能制造人物连续运动",
      '"visualState"',
      '"trendContext"',
    ])
      expect(system).toContain(token);
    expect(system).toContain("主角目标");
    expect(system).toContain("身份反转");
    expect(system).toContain("6—10");
    expect(system).toContain("至少2镜无口播");
    expect(system).not.toContain("DJ炒饭");
    expect(system).not.toContain("米粒");
    expect(system).not.toContain("阿鼓");
    expect(buildScriptDirection()).toContain("JSON");
  });
});
