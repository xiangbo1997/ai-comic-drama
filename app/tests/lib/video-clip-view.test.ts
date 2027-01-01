import { expect, it } from "vitest";
import {
  clipShotTexts,
  clipShotViews,
  editClipShot,
} from "@/lib/video-clip-view";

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

it("只改一个镜头的画面和台词，给模型的说明和别的镜头原样保留", () => {
  const prompt = [
    "全片统一真人实拍。",
    "",
    "镜头 1（0–4秒）",
    "她把钥匙插进锁孔。",
    "保留与可见动作匹配的环境声",
    "",
    "镜头 2（4–8秒）",
    "承接上一动作：拧不动。",
    "她退后一步。",
    "沈桂兰：锁怎么换了？",
  ].join("\n");
  expect(clipShotTexts(prompt)).toEqual([
    "她把钥匙插进锁孔。",
    "她退后一步。\n沈桂兰：锁怎么换了？",
  ]);
  const next = editClipShot(prompt, 1, "她抬头。\n沈桂兰：谁换的锁？");
  expect(next).toBe(
    prompt.replace(
      "她退后一步。\n沈桂兰：锁怎么换了？",
      "她抬头。\n沈桂兰：谁换的锁？"
    )
  );
  expect(editClipShot(prompt, 5, "多出来的镜头")).toBe(prompt);
  // 清空后还能再写回去。
  expect(clipShotTexts(editClipShot(prompt, 0, ""))[0]).toBe("");
  expect(
    clipShotTexts(editClipShot(editClipShot(prompt, 0, ""), 0, "她推门。"))
  ).toEqual(["她推门。", "她退后一步。\n沈桂兰：锁怎么换了？"]);
});
