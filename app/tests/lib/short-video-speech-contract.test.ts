import { describe, expect, it } from "vitest";
import { ScriptZ } from "@/lib/short-video/contracts";
import { script } from "../fixtures/short-video";

const voiced = () => ({
  ...script,
  characters: [
    { ...script.characters[0], voice: { voiceId: "nova", speed: 0.9 } },
  ],
  shots: [
    {
      ...script.shots[0],
      dialogue: "开饭了",
      subtitle: "开饭了",
      speakerKey: "capybara",
      speechStartSec: 0.5,
      sfxOffsetSec: 2,
    },
  ],
});
describe("短视频角色与声音时间契约", () => {
  it("保留明确角色声线与镜内时点，旧脚本不增加默认字段", () => {
    expect(ScriptZ.parse(voiced())).toEqual(voiced());
    expect(ScriptZ.parse(script)).toEqual(script);
  });
  it.each([
    { speakerKey: "missing" },
    { dialogue: "", speakerKey: "capybara" },
    { narration: "旁白", speakerKey: "capybara" },
    { speechStartSec: -1 },
    { speechStartSec: 15 },
    { sfxOffsetSec: 15 },
    { sfxOffsetSec: -0.1 },
  ])("拒绝不存在或歧义的说话人与镜外时点 %j", (patch) => {
    const s = voiced();
    Object.assign(s.shots[0], patch);
    expect(ScriptZ.safeParse(s).success).toBe(false);
  });
  it("画外对白可引用既有角色，不要求说话人必须出镜", () => {
    const s = voiced();
    s.shots[0].characterKeys = [];
    expect(ScriptZ.safeParse(s).success).toBe(true);
  });
  it.each([
    { voiceId: "unknown" },
    { voiceId: "nova", speed: 0.1 },
    { voiceId: "nova", speed: 2 },
  ])("拒绝未支持音色或抢读速度 %j", (voice) => {
    expect(
      ScriptZ.safeParse({
        ...voiced(),
        characters: [{ ...script.characters[0], voice }],
      }).success
    ).toBe(false);
  });
});
