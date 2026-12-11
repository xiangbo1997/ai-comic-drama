import { describe, expect, it } from "vitest";
import { assertVideoBoardOptimization } from "@/lib/video-board-optimize";
describe("提示词优化事实校验", () => {
  it("允许增加描述", () =>
    expect(() =>
      assertVideoBoardOptimization(
        "镜头一：人物@林秀兰-1，O西0.8米。",
        "镜头一：人物@林秀兰-1，O西0.8米。补充：保持轴线。"
      )
    ).not.toThrow());
  it("拒绝改变引用", () =>
    expect(() =>
      assertVideoBoardOptimization("人物@林秀兰-1，", "人物@林秀兰-2，")
    ).toThrow("引用"));
  it("拒绝改变台词与数值", () => {
    expect(() =>
      assertVideoBoardOptimization("台词（甲）：我不签。", "台词（甲）：我签。")
    ).toThrow("台词");
    expect(() => assertVideoBoardOptimization("O西0.8米", "O西0.6米")).toThrow(
      "数值"
    );
  });
  it("保留牌匾", () =>
    expect(() =>
      assertVideoBoardOptimization(
        "北为“陈记第三十家店庆功宴”",
        "北为“陈记庆功宴”"
      )
    ).toThrow("引文"));
});

it("保护空间方向、台词归属与正文内冒号", () => {
  expect(() =>
    assertVideoBoardOptimization("空间锚点：O西0.6米", "空间锚点：O东0.6米")
  ).toThrow();
  expect(() =>
    assertVideoBoardOptimization(
      "台词（甲）：时间12:30到了。",
      "台词（乙）：时间12:30到了。"
    )
  ).toThrow();
  expect(() =>
    assertVideoBoardOptimization(
      "台词（甲）：前文12:30到了。",
      "台词（甲）：后文12:30到了。"
    )
  ).toThrow();
});
it("只对原镜头行追加摄影建议，所有原行不改不换序", () => {
  expect(() =>
    assertVideoBoardOptimization(
      "场景：酒店\n镜头一：近景，推。",
      "场景：酒店\n镜头一：近景，推。补充：保持轴线。"
    )
  ).not.toThrow();
  expect(() =>
    assertVideoBoardOptimization("北2.0米\n南8.0米", "北8.0米\n南2.0米")
  ).toThrow();
});
