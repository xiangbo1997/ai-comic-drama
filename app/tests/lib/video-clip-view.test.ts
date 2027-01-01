import { expect, it } from "vitest";
import { clipShotViews } from "@/lib/video-clip-view";

it("把给模型的文字整理成逐镜画面和台词，去掉技术说明", () => {
  expect(
    clipShotViews(
      [
        "全片统一真人实拍。",
        "",
        "镜头 1（0–4秒）",
        "沈桂兰把钥匙插进锁孔，拧不动。",
        "中景 / 按动作取景，固定机位",
        "保留与可见动作匹配的环境声与动作声",
        "",
        "镜头 2（4–8秒）",
        "以沈桂兰为说话主体。竖屏，保留主体与字幕安全区。",
        "承接上一动作：拧不动。",
        "沈桂兰（压低声音）：锁怎么换了？",
      ].join("\n")
    )
  ).toEqual([
    {
      title: "镜头 1，0–4秒",
      lines: ["沈桂兰把钥匙插进锁孔，拧不动。", "中景，固定机位"],
      dialogue: [],
    },
    {
      title: "镜头 2，4–8秒",
      lines: [],
      dialogue: [{ speaker: "沈桂兰（压低声音）", text: "锁怎么换了？" }],
    },
  ]);
  expect(clipShotViews("一个人走在街上。")).toEqual([]);
});
