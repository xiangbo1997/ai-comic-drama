import { describe, expect, it } from "vitest";
import {
  jimengCollectRequest,
  jimengImportRequest,
} from "@/lib/jimeng-import-request";

describe("识别对话里的即梦导入", () => {
  it.each([
    ["导入即梦", {}],
    ["一键导入到即梦画布", {}],
    ["请帮我把这集导入即梦。", {}],
    ["把第2集导入即梦", { episode: 2 }],
    ["把第十二集的剧本、资产和分镜导入即梦画布吧", { episode: 12 }],
    ["导入第三集到即梦", { episode: 3 }],
  ])("%s", (message, expected) => {
    expect(jimengImportRequest(message)).toEqual(expected);
  });

  it.each([
    "怎么导入即梦",
    "能导入即梦吗？",
    "先不要导入即梦",
    "写完剧本再导入即梦",
    "导入即梦失败了",
    "导入剧本",
    "即梦画布",
  ])("不当作导入：%s", (message) => {
    expect(jimengImportRequest(message)).toBeUndefined();
  });
});

describe("识别取回即梦视频", () => {
  it.each([
    ["取回即梦视频", {}],
    ["把即梦的视频取回来", {}],
    ["下载第2集即梦的视频", { episode: 2 }],
    ["把第三集即梦里生成好的视频取回来吧。", { episode: 3 }],
  ])("%s", (message, expected) => {
    expect(jimengCollectRequest(message)).toEqual(expected);
    expect(jimengImportRequest(message)).toBeUndefined();
  });

  it.each([
    "即梦的视频",
    "怎么取回即梦视频",
    "先别取回即梦视频",
    "取回视频",
    "取回即梦视频失败了",
  ])("不当作取回：%s", (message) => {
    expect(jimengCollectRequest(message)).toBeUndefined();
  });
});
