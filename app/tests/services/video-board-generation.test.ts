import { describe, expect, it } from "vitest";
import {
  videoBoardGenerationIssue,
  videoBoardFailureStatus,
} from "@/lib/video-board-generation";

describe("画板通道准入和未知任务", () => {
  it("即梦按当前九图门禁并拦固定首帧与超时长", () => {
    const input = {
      protocol: "jimeng-cli",
      model: "seedance2.0_fast_vision",
      duration: 15,
      images: 9,
      hasStart: false,
    };
    expect(videoBoardGenerationIssue(input)).toBeNull();
    expect(videoBoardGenerationIssue({ ...input, hasStart: true })).toContain(
      "不收开场画面"
    );
    expect(videoBoardGenerationIssue({ ...input, duration: 16 })).toContain(
      "4–15"
    );
    expect(
      videoBoardGenerationIssue({
        ...input,
        model: "Seedance_2.5_flash",
        duration: 30,
        images: 10,
      })
    ).toContain("最多发 9 张");
    expect(
      videoBoardGenerationIssue({ ...input, promptLength: 5001 })
    ).toContain("5000字");
  });
  it("多图不能被单首帧模型静默丢弃", () => {
    expect(
      videoBoardGenerationIssue({
        protocol: "async-video",
        model: "seedance",
        duration: 8,
        images: 2,
        hasStart: true,
      })
    ).toContain("一次只收一张图");
  });
  it("Muse 的起画图计入10图上限", () => {
    expect(
      videoBoardGenerationIssue({
        protocol: "muse2api",
        model: "muse-video",
        duration: 8,
        images: 10,
        hasStart: true,
      })
    ).toBeNull();
    expect(
      videoBoardGenerationIssue({
        protocol: "muse2api",
        model: "muse-video",
        duration: 8,
        images: 11,
        hasStart: true,
      })
    ).toContain("10");
  });
  it("未取得任务ID和任务超时保留未知，不允许直接重新下单", () => {
    expect(videoBoardFailureStatus("Muse 视频创建结果需核对", false)).toBe(
      "UNKNOWN"
    );
    expect(videoBoardFailureStatus("网络超时", true)).toBe("UNKNOWN");
    expect(videoBoardFailureStatus("HTTP 403", true)).toBe("UNKNOWN");
    expect(videoBoardFailureStatus("无法读取文件", true)).toBe("UNKNOWN");
    expect(videoBoardFailureStatus("HTTP 402", false)).toBe("FAILED");
    expect(videoBoardFailureStatus("Muse 视频任务已结束（failed）", true)).toBe(
      "FAILED"
    );
  });
});
