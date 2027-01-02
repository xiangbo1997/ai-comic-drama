import { describe, expect, it } from "vitest";
import { checkEdit, editHomeHref, editPageHref } from "@/lib/edit-page";
import { clipFrameUrl, findClipFrame } from "@/lib/clip-frame";
import { filmName } from "@/lib/video-workspaces";
import type { VideoEditClip } from "@/lib/video-edit";

const clip = (more?: Partial<VideoEditClip>): VideoEditClip => ({
  sceneId: "a",
  sourceOrder: 1,
  sourceVersion: "v1",
  videoUrl: "/a.mp4",
  imageUrl: null,
  audioUrl: null,
  sourceDurationMs: 5_000,
  startMs: 0,
  endMs: 5_000,
  speed: 1,
  dialogue: "锁怎么换了？",
  narration: null,
  hasEmbeddedAudio: true,
  ...more,
});

describe("导出前的检查", () => {
  it("没有问题就什么也不说", () => {
    expect(checkEdit({ clips: [clip(), clip({ dialogue: null })] })).toEqual(
      []
    );
  });
  it("文件打不开才拦住，其余只提醒，并说清是第几段", () => {
    const checks = checkEdit({
      clips: [
        clip(),
        clip({ sceneId: "b" }),
        clip({ hasEmbeddedAudio: false }),
        clip({ endMs: 400, dialogue: null }),
      ],
      missing: ["b"],
    });
    expect(checks.map(({ clip, stop }) => [clip, stop])).toEqual([
      [2, true],
      [3, undefined],
      [4, undefined],
    ]);
  });
  it("字幕看不完会提醒，放慢、清空或关掉字幕就不提醒", () => {
    const long = clip({ subtitleText: "这一句台词特别长".repeat(8) });
    const count = (item: VideoEditClip, subtitles = true) =>
      checkEdit({ clips: [item], subtitles }).length;
    expect(count(long)).toBe(1);
    expect(count({ ...long, speed: 2 })).toBe(1);
    expect(count({ ...long, subtitleText: "" })).toBe(0);
    expect(count(long, false)).toBe(0);
  });
});

it("剪辑页的地址带着作品、集数和片段", () => {
  expect(editPageHref("p")).toBe("/video-edit/p");
  expect(editPageHref("p", { clip: 2, tool: "upload" })).toBe(
    "/video-edit/p?clip=2&tool=upload"
  );
  expect(editHomeHref({ work: "w", episode: 3 })).toBe(
    "/video-edit?work=w&episode=3"
  );
});

it("取画面避开掐掉的部分", () => {
  const item = clip({ startMs: 1_000, endMs: 4_000 });
  const at = (where: "first" | "last" | number) =>
    findClipFrame(clipFrameUrl(item, where)!, [item])?.atMs;
  expect(at("first")).toBe(1_300);
  expect(at("last")).toBe(3_700);
  expect(at(200)).toBe(1_000);
  expect(at(9_000)).toBe(3_999);
  expect(findClipFrame("clip-frame:10:gone", [item])).toBeUndefined();
  expect(findClipFrame("/a.png", [item])).toBeUndefined();
});

it("片头只写作品名和集数，不带制作用的后缀", () => {
  expect(filmName("随便一个名字")).toEqual({ title: "随便一个名字" });
});
