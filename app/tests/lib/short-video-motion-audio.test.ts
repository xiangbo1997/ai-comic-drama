import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  buildMotionAudioOptions,
  trustedMotionAudioAssetPathname,
} from "@/lib/short-video/motion-audio";
import { BGM_TRACKS } from "@/lib/bgm-library";
import { SFX_LIBRARY } from "@/lib/sfx-library";

describe("图片动态漫的克制音效与可信配乐", () => {
  it("使用现有CC0律动曲低音量满片铺底并对白压低，禁用自动转场音效", () => {
    const options = buildMotionAudioOptions([{ sceneId: "s1", beat: "hook" }]);
    const track = BGM_TRACKS.find(
      (t) => t.id === options.backgroundMusic.trackId
    )!;
    expect(track.category).toBe("upbeat");
    expect(track.credit).toContain("CC0");
    expect(track.duration).toBeGreaterThanOrEqual(30);
    expect(options.backgroundMusic).toMatchObject({
      enabled: true,
      volume: 0.13,
      loop: true,
      ducking: true,
    });
    expect(options.autoTransitionSfx).toBe(false);
    expect(options.autoBgmSegments).toBe(false);
    expect(options.sfx).toEqual([]);
  });

  it("多个反转只选择第一处，最后包袱一记鼓点，八镜最多两个低音量点", () => {
    const options = buildMotionAudioOptions([
      { sceneId: "s1", beat: "hook" },
      { sceneId: "s2", beat: "setup" },
      { sceneId: "s3", beat: "escalation" },
      { sceneId: "s4", beat: "reversal" },
      { sceneId: "s5", beat: "reversal" },
      { sceneId: "s6", beat: "payoff" },
      { sceneId: "s7", beat: "escalation" },
      { sceneId: "s8", beat: "payoff" },
    ]);
    expect(options.sfx.map((s) => [s.sceneId, s.sfxId])).toEqual([
      ["s4", "comedy-boing"],
      ["s8", "comedy-rimshot"],
    ]);
    expect(
      options.sfx.every(
        (s) => s.volume! <= 0.3 && s.offsetSec === 0 && s.mode === "oneshot"
      )
    ).toBe(true);
  });

  it("旧脚本没有节拍标记时不猜反转、不按索引滥加音效", () => {
    expect(
      buildMotionAudioOptions(
        Array.from({ length: 8 }, (_, i) => ({ sceneId: `s${i}` }))
      ).sfx
    ).toEqual([]);
    expect(
      buildMotionAudioOptions([{ sceneId: "s1", beat: "reversal" }]).sfx
    ).toEqual([]);
    expect(
      buildMotionAudioOptions([{ sceneId: "s1", beat: "payoff" }]).sfx
    ).toHaveLength(1);
  });

  it("明确包袱时点优先于镜首，越界时点拒绝", () => {
    const options = buildMotionAudioOptions([
      { sceneId: "s1", beat: "reversal", duration: 3, sfxOffsetSec: 1.2 },
      { sceneId: "s2", beat: "payoff", duration: 3, sfxOffsetSec: 2.1 },
    ]);
    expect(options.sfx.map((s) => s.offsetSec)).toEqual([1.2, 2.1]);
    for (const sfxOffsetSec of [-1, 3, NaN, Infinity]) {
      expect(() =>
        buildMotionAudioOptions([
          { sceneId: "s1", beat: "payoff", duration: 3, sfxOffsetSec },
        ])
      ).toThrow();
    }
  });

  it("空片不启用配乐，返回值独立，不污染下一个作品", () => {
    expect(buildMotionAudioOptions([]).backgroundMusic.enabled).toBe(false);
    const a = buildMotionAudioOptions([{ sceneId: "s1", beat: "payoff" }]);
    a.backgroundMusic.volume = 1;
    a.sfx.push({ sceneId: "bad", sfxId: "bad", offsetSec: 0 });
    const b = buildMotionAudioOptions([{ sceneId: "s1", beat: "payoff" }]);
    expect(b.backgroundMusic.volume).toBe(0.13);
    expect(b.sfx).toHaveLength(1);
  });

  it("固定允许路径对应已存在的库资产，不接受模型传入的任意音频", () => {
    const options = buildMotionAudioOptions([
      { sceneId: "s1", beat: "reversal" },
      { sceneId: "s2", beat: "payoff" },
    ]);
    const sources = [
      options.backgroundMusic.url,
      ...options.sfx.map(
        (s) => SFX_LIBRARY.find((item) => item.id === s.sfxId)!.file
      ),
    ];
    for (const source of sources) {
      expect(trustedMotionAudioAssetPathname(source)).toBe(source);
      expect(existsSync(path.join(process.cwd(), "public", source))).toBe(true);
    }
    for (const bad of [
      "https://evil.test" + sources[0],
      "https://comic.example" + sources[0],
      sources[0] + "?x=1",
      sources[0] + "#fragment",
      sources[0].replace("/upbeat/", "/upbeat/../upbeat/"),
      sources[0].replace("/upbeat/", "/%75pbeat/"),
      sources[0].replaceAll("/", "\\"),
      "/bgm/upbeat/unknown.mp3",
      "/etc/passwd",
      "/bgm/epic/monster.mp3",
      "",
    ])
      expect(trustedMotionAudioAssetPathname(bad)).toBeNull();
  });
});
