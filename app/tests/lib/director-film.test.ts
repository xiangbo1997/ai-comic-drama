import { describe, expect, it } from "vitest";
import {
  filmOpening,
  filmSampleTimes,
  openingValues,
  parseFilmReview,
} from "@/lib/director-film";
import { normalizeGenerationParams } from "@/lib/generation-params-normalize";
import { buildAigcMetadata } from "@/lib/ai-disclosure";
import { directorOpeningEvents } from "@/services/video-synthesis/ass/director-opening";
import { assessEncodedMedia } from "@/lib/export-verification";

const author = {
  title: "分界",
  licenseNo: "京剧审字〔2026〕第32号",
  programNo: "A-45",
};
describe("导演成片", () => {
  it("发布版须有剧名和节目编号，许可证号和批准文件编号有就填", () => {
    expect(filmOpening.safeParse(author).success).toBe(true);
    expect(
      filmOpening.safeParse({ title: "分界", programNo: "A-45" }).success
    ).toBe(true);
    expect(
      filmOpening.safeParse({ ...author, licenseNo: "", approvalNo: "沪 58" })
        .success
    ).toBe(true);
    for (const invalid of [
      { title: " " },
      { programNo: "" },
      { programNo: "{\\an8}" },
      { licenseNo: "x".repeat(65) },
      { programNo: "待填写" },
    ]) {
      expect(filmOpening.safeParse({ ...author, ...invalid }).success).toBe(
        false
      );
    }
  });
  it("普通视频只要剧名，片头不出现编号，AI 生成提示保留", () => {
    const saved = normalizeGenerationParams({
      titleCards: { credentials: { edition: "plain" } },
    });
    const opening = filmOpening.parse(openingValues("分界", saved));
    expect(opening.edition).toBe("plain");
    const events = directorOpeningEvents(opening, 1080, 1920, 10).join("\n");
    expect(events).toContain("AI 生成");
    expect(events).not.toContain("编号");
  });
  it("送审版没有编号也能导出，旧作品不带版本时片头指纹不变", () => {
    expect(
      filmOpening.safeParse({ title: "分界", edition: "review" }).success
    ).toBe(true);
    expect(
      filmOpening.safeParse({ title: "", edition: "review" }).success
    ).toBe(false);
    const params = { titleCards: { credentials: { programNo: "A-45" } } };
    expect(openingValues("分界", params)).not.toHaveProperty("edition");
    const saved = normalizeGenerationParams({
      titleCards: { credentials: { edition: "review" } },
    });
    expect(openingValues("分界", saved)).toMatchObject({ edition: "review" });
    const events = directorOpeningEvents(
      filmOpening.parse(openingValues("分界", saved)),
      1080,
      1920,
      10
    ).join("\n");
    expect(events).toContain("AI 生成");
    expect(events).not.toContain("编号");
  });
  it("每集片头叠加作者编号与 AI 生成提示，独立于对白样式和底图", () => {
    const events = directorOpeningEvents(author, 1080, 1920, 10);
    expect(events.join("\n")).toContain("节目编号：A-45");
    expect(events.join("\n")).toContain("许可证号：京剧审字");
    expect(events.join("\n")).toContain("分界");
    expect(events[0]).toContain("AI 生成");
    expect(events[0]).toContain("0:00:03.00");
    expect(Number(events[0].match(/\\fs(\d+)/u)?.[1])).toBeGreaterThanOrEqual(
      54
    );
    expect(() => directorOpeningEvents(author, 480, 854, 1.99)).toThrow(/2 秒/);
  });
  it("成片只允许真实采样时间，无法判定不通过，模型不能自己决定是否交付", () => {
    const times = filmSampleTimes(180);
    expect(times[0]).toBe(0);
    expect(times.at(-1)).toBe(179800);
    expect(times.length).toBeLessThanOrEqual(16);
    const raw = {
      story: "儿媳收回手",
      weakest: "最后的停顿稍长",
      clear: true,
      pace: true,
      atMs: times[1],
    };
    expect(parseFilmReview(JSON.stringify(raw), times).status).toBe("passed");
    expect(
      parseFilmReview(JSON.stringify({ ...raw, pace: false }), times).status
    ).toBe("failed");
    for (const patch of [
      { pace: null },
      { atMs: -1 },
      { atMs: 9 },
      { story: "" },
      { pass: true },
    ])
      expect(
        parseFilmReview(JSON.stringify({ ...raw, ...patch }), times).status
      ).toBe("uncertain");
  });
  it("导演交付须回读文件里的 AIGC 字段和实际时长", () => {
    const check = (tags: Record<string, string>, duration: number) =>
      assessEncodedMedia(
        {
          contentHash: "x",
          size: 100,
          decode: "passed",
          probe: {
            format: { tags, duration },
            streams: [
              {
                codec_type: "video",
                width: 480,
                height: 854,
                avg_frame_rate: "24",
              },
            ],
          },
        },
        { width: 480, height: 854, requireAudio: false, directorOpening: true }
      );
    expect(check({}, 4).technicalStatus).toBe("failed");
    // 旧格式不符合国标附录 E，不能当成已标识。
    expect(check({ AIGC: "AI generated" }, 3).technicalStatus).toBe("failed");
    const AIGC = JSON.stringify(buildAigcMetadata("测试", "task-1"));
    expect(check({ AIGC }, 1).technicalStatus).toBe("failed");
    expect(check({ AIGC }, 3).technicalStatus).toBe("passed");
  });
});
