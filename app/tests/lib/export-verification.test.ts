import { describe, expect, it } from "vitest";
import {
  assessEncodedMedia,
  type EncodedMediaObservation,
} from "@/lib/export-verification";

const observation = (): EncodedMediaObservation => ({
  contentHash: "a".repeat(64),
  size: 1000,
  probe: {
    format: { duration: "2" },
    streams: [
      { codec_type: "video", width: 480, height: 480, avg_frame_rate: "30/1" },
      { codec_type: "audio" },
    ],
  },
  decode: "passed",
});
const expected = { width: 480, height: 480, requireAudio: true };
describe("实际编码文件技术检查不会冒充视听审核", () => {
  it("记录实际尺寸时长fps与内容hash，独立视听仍待审", () => {
    const report = assessEncodedMedia(observation(), expected);
    expect(report.technicalStatus).toBe("passed");
    expect(report.deliveryStatus).toBe("needs_review");
    expect(report.observed).toMatchObject({
      durationSec: 2,
      width: 480,
      fps: 30,
    });
    expect(report.unverified).toEqual(
      expect.arrayContaining([
        "visual_content",
        "full_listening",
        "subtitle_content",
        "cover",
      ])
    );
  });
  it.each([
    {
      probe: {
        format: { duration: "2" },
        streams: [
          {
            codec_type: "video",
            width: 480,
            height: 480,
            avg_frame_rate: "30/1",
          },
        ],
      },
    },
    { probe: { format: { duration: "NaN" }, streams: [] } },
    { decode: "failed" as const },
    { size: 0 },
  ])("确定的缺音轨/损坏/解码失败阻止技术通过：%j", (change) => {
    expect(
      assessEncodedMedia({ ...observation(), ...change }, expected)
        .technicalStatus
    ).toBe("failed");
  });
  it("主动静音导出不强求音轨；工具无法确认时保留unknown", () => {
    const silent = observation();
    silent.probe!.streams.pop();
    expect(
      assessEncodedMedia(silent, { ...expected, requireAudio: false })
        .technicalStatus
    ).toBe("passed");
    expect(
      assessEncodedMedia(
        { ...silent, probe: null, decode: "unknown" },
        expected
      ).technicalStatus
    ).toBe("unknown");
  });
  it("尺寸和帧率异常都可定位；无音轨不等于完整听审通过", () => {
    const wrong = observation();
    wrong.probe!.streams[0].width = 720;
    expect(
      assessEncodedMedia(wrong, expected).checks.find(
        (c) => c.key === "dimensions"
      )?.status
    ).toBe("failed");
    wrong.probe!.streams[0].avg_frame_rate = "0/0";
    expect(
      assessEncodedMedia(wrong, expected).checks.find(
        (c) => c.key === "frame_rate"
      )?.status
    ).toBe("failed");
  });
});
