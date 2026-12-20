import { describe, expect, it } from "vitest";
import { videoBoardInputCheck } from "@/lib/video-board-generation";
import {
  compileVideoBoardPrompt,
  type VideoBoardReference,
} from "@/lib/video-board-references";

const refs = Array.from(
  { length: 10 },
  (_, index): VideoBoardReference => ({
    id: String(index),
    type: "image",
    name: "灯塔",
    alias: "@灯塔-" + (index + 1),
    mediaId: "tower-" + index,
  })
);
const muse = { protocol: "muse2api", model: "muse-video" };
const compile = (count: number) =>
  compileVideoBoardPrompt("灯塔亮起。", refs.slice(0, count));

describe("画板编译后图片数校验", () => {
  it.each([
    muse,
    { protocol: "minimax2api", model: "minimax-h3" },
    { protocol: "jimeng-cli", model: "seedance2.0_fast_vision" },
    { protocol: "jimeng-cli", model: "Seedance_2.5_flash" },
  ])("画板限制九张，模型不能放宽上限 $model", (config) => {
    expect(
      videoBoardInputCheck({ duration: 8 }, compile(9), config)
    ).toMatchObject({ images: 9, limit: 9, issue: null });
    expect(
      videoBoardInputCheck({ duration: 8 }, compile(10), config).issue
    ).toContain("移除 1 张");
  });

  it("起画图在附件中只算一次，重复图片和音色不另占槽，前卡尾帧另占一张", () => {
    const card = { duration: 8, startImageReferenceId: "1" };
    const attached = [
      ...refs.slice(0, 9),
      { ...refs[0], id: "repeat", alias: "@灯塔-11" },
      {
        id: "voice",
        type: "voice" as const,
        name: "声",
        alias: "@使用船长的声音",
        voiceId: "voice-id",
      },
    ];
    const compiled = compileVideoBoardPrompt("灯塔亮起。", attached, card);
    expect(videoBoardInputCheck(card, compiled, muse)).toMatchObject({
      images: 9,
      limit: 9,
      issue: null,
    });
    expect(
      videoBoardInputCheck(
        { duration: 8, predecessorCardId: "prior" },
        compiled,
        muse
      )
    ).toMatchObject({
      images: 10,
      limit: 9,
      issue: expect.stringContaining("最多提交 9 张"),
    });
    expect(
      videoBoardInputCheck(
        { ...card, predecessorCardId: "prior" },
        compiled,
        muse
      ).issue
    ).toContain("只能选一个");
    expect(attached).toHaveLength(11);
  });

  it("兼顾仅首帧通道、仅普通参考图通道以及各模型时长", () => {
    const start = { duration: 6, startImageReferenceId: "0" };
    for (const config of [
      { protocol: "minimax2api", model: "minimax-h3-max" },
      { protocol: "minimax2api", model: "minimax-hailuo-2-3" },
      { protocol: "flow2api", model: "veo" },
    ]) {
      expect(videoBoardInputCheck(start, compile(1), config)).toMatchObject({
        limit: 1,
        issue: null,
      });
      expect(videoBoardInputCheck(start, compile(2), config).issue).toContain(
        "单张起画图"
      );
    }
    expect(
      videoBoardInputCheck(start, compile(1), {
        protocol: "jimeng-cli",
        model: "Seedance_2.5_flash",
      }).issue
    ).toContain("只接收普通参考图");
    expect(
      videoBoardInputCheck({ duration: 31 }, compile(1), muse).issue
    ).toContain("4–30 秒");
  });
});
