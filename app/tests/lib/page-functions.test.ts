import { describe, expect, it } from "vitest";
import { canEmphasize } from "@/lib/subtitle-segments";
import {
  buildTimedEpisode,
  parseTraditionalScript,
  timedDefaults,
  timedOptionsSchema,
} from "@/lib/timed-storyboard";
import { episodeRange } from "@/services/storyboard/work-settings";

describe("整部只定一次的设置", () => {
  it("方形画幅能拆分镜", () => {
    const options = timedOptionsSchema.parse({
      ...timedDefaults,
      aspect: "1:1",
    });
    const {
      episodes: [episode],
    } = parseTraditionalScript(
      "第一集\n1-1 内 夜 店里\n人物：林秀兰\n△林秀兰接过文件。"
    );
    expect(buildTimedEpisode(episode, options).options?.aspect).toBe("1:1");
  });

  it("每集时长有范围就照范围，没有就按目标上下一成", () => {
    const spec = {
      medium: "short_drama",
      episodeCount: 3,
      targetEpisodeSeconds: 60,
    } as Parameters<typeof episodeRange>[0];
    expect(episodeRange(spec)).toEqual({ minSec: 54, maxSec: 66 });
    expect(
      episodeRange({ ...spec, secondsRange: { min: 70, max: 90 } })
    ).toEqual({ minSec: 70, maxSec: 90 });
  });

  it("有台词或自己写的字幕才能做花字", () => {
    expect(canEmphasize({ dialogue: "锁怎么换了？" })).toBe(true);
    expect(canEmphasize({ dialogue: null, subtitleText: "三年后" })).toBe(true);
    expect(canEmphasize({ dialogue: null })).toBe(false);
    expect(canEmphasize({ dialogue: "有", subtitleText: "" })).toBe(false);
  });
});
