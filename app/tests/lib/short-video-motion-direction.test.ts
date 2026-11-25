import { describe, expect, it } from "vitest";
import {
  buildMotionSceneDirection,
  MOTION_COMIC_SUBTITLE_STYLE,
} from "@/lib/short-video/motion-direction";

describe("图片动态漫导演指令", () => {
  it("竖屏字幕使用1080高度基准，手机观看可读并保留安全区", () => {
    expect(MOTION_COMIC_SUBTITLE_STYLE.fontSize).toBeGreaterThanOrEqual(40);
    expect(MOTION_COMIC_SUBTITLE_STYLE.defaultY).toBeLessThanOrEqual(0.76);
    expect(MOTION_COMIC_SUBTITLE_STYLE.bold).toBe(true);
    expect(MOTION_COMIC_SUBTITLE_STYLE.animation).toBe("pop");
  });
  it("老脚本缺少导演字段也有推拉和平移节奏，不会全部轻推", () => {
    const directions = Array.from({ length: 8 }, (_, index) =>
      buildMotionSceneDirection({}, index, 8)
    );
    expect(new Set(directions.map((d) => d.motion)).size).toBe(4);
    expect(directions[0].motion).not.toBe(directions[1].motion);
    expect(directions.every((d) => d.impact === null)).toBe(true);
  });

  it("已确认的镜头意图优先，空冲击表示明确关闭", () => {
    const shot = Object.freeze({
      shotSize: "wide",
      beat: "reversal",
      motion: "panRight",
      impact: null,
    });
    expect(buildMotionSceneDirection(shot, 4, 8)).toEqual({
      cameraMovement: "pan_right",
      motion: "panRight",
      impact: null,
    });
  });

  it("特写用拉远揭示，全景用横移探索，普通镜头保留反应节拍", () => {
    expect(
      buildMotionSceneDirection({ shotSize: "closeup" }, 2, 8).motion
    ).toBe("zoomOut");
    expect(buildMotionSceneDirection({ shotSize: "wide" }, 2, 8).motion).toBe(
      "panLeft"
    );
    expect(buildMotionSceneDirection({ shotSize: "detail" }, 2, 8).motion).toBe(
      "zoomIn"
    );
  });

  it("反转仅一记震屏，结尾包袱镜尾定格，普通铺垫不滥加冲击", () => {
    expect(buildMotionSceneDirection({ beat: "reversal" }, 5, 8).impact).toBe(
      "shake"
    );
    expect(buildMotionSceneDirection({ beat: "payoff" }, 7, 8).impact).toBe(
      "freeze"
    );
    expect(
      buildMotionSceneDirection({ beat: "payoff" }, 3, 8).impact
    ).toBeNull();
    expect(
      buildMotionSceneDirection({ beat: "setup" }, 2, 8).impact
    ).toBeNull();
    expect(
      buildMotionSceneDirection({ beat: "reversal" }, 0, 1).impact
    ).toBeNull();
  });

  it("只接受共享渲染器白名单，脏数据安全回退，不发明图内动画", () => {
    const direction = buildMotionSceneDirection(
      { motion: "orbit", impact: "explosion", shotSize: "bad" },
      1,
      8
    );
    expect(direction).toEqual({
      cameraMovement: "pan_left",
      motion: "panLeft",
      impact: null,
    });
    expect(
      buildMotionSceneDirection({ motion: null, impact: "flash" }, 0, 8)
    ).toEqual({ cameraMovement: "static", motion: null, impact: "flash" });
  });

  it("异常索引、镜数和旧镜头输入都保持确定值且不修改输入", () => {
    const shot = Object.freeze({ beat: "payoff" });
    const result = buildMotionSceneDirection(shot, Number.NaN, Number.NaN);
    expect(result).toEqual(buildMotionSceneDirection(shot, -3, 0));
    expect(result.impact).toBeNull();
    expect(buildMotionSceneDirection({}, 999, 8).motion).toBeDefined();
  });
});
