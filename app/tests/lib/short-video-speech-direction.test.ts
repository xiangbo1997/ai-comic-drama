import { describe, expect, it } from "vitest";
import type { SvScript } from "@/lib/short-video/contracts";
import { resolveShotSpeech } from "@/lib/short-video/speech-direction";

function fixture() {
  const characters: SvScript["characters"] = [
    {
      key: "mother",
      name: "妈妈",
      appearance: "绿围裙橘猫",
      voice: { voiceId: "nova", speed: 0.9 },
    },
    {
      key: "son",
      name: "儿子",
      appearance: "橙卫衣黑猫",
      voice: { voiceId: "echo", speed: 1.1 },
    },
  ];
  const shot: SvScript["shots"][number] = {
    key: "s1",
    durationSec: 3,
    description: "妈妈把耳机放在台上",
    imagePrompt: "漫画关键帧",
    videoPrompt: "静态关键帧推拉",
    dialogue: "来，接个班。",
    narration: "",
    subtitle: "来，接个班。",
    characterKeys: ["mother", "son"],
    speakerKey: "mother",
  };
  const script: SvScript = {
    schemaVersion: 1,
    title: "吃饭接班",
    hook: "饭还没吃就接班",
    premise: "儿子等饭变替班",
    targetDurationSec: 15,
    aspectRatio: "9:16",
    characters,
    shots: [shot],
    ending: "接了班",
    suggestedCaption: "饭还没吃",
    hashtags: [],
  };
  return { script, shot };
}

function rejected(operation: () => unknown, code: string) {
  expect(operation).toThrowError(
    expect.objectContaining({ status: 422, code })
  );
}

describe("短视频角色配音解析", () => {
  it("明确说话人时母子使用不同声线和表演语速", () => {
    const { script, shot } = fixture();
    expect(resolveShotSpeech(script, shot, "openai")).toEqual({
      text: "来，接个班。",
      voiceId: "nova",
      speed: 0.9,
    });
    expect(
      resolveShotSpeech(script, { ...shot, speakerKey: "son" }, "openai")
    ).toEqual({ text: "来，接个班。", voiceId: "echo", speed: 1.1 });
  });

  it("无speaker的旧脚本保持对白和旁白合并顺序，不猜测单角色身份", () => {
    const { script, shot } = fixture();
    const legacy = { ...shot, speakerKey: undefined };
    expect(
      resolveShotSpeech(
        script,
        { ...legacy, narration: "妈妈还没做饭。", characterKeys: ["mother"] },
        "volcengine"
      )
    ).toEqual({ text: "来，接个班。\n妈妈还没做饭。" });
    expect(
      resolveShotSpeech(
        script,
        { ...legacy, characterKeys: ["mother"] },
        "openai"
      )
    ).toEqual({ text: "来，接个班。" });
  });

  it("旁白和空镜不继承在场角色音色", () => {
    const { script, shot } = fixture();
    expect(
      resolveShotSpeech(
        script,
        {
          ...shot,
          speakerKey: undefined,
          dialogue: "",
          narration: "儿子愣住了。",
        },
        "openai"
      )
    ).toEqual({ text: "儿子愣住了。" });
    expect(
      resolveShotSpeech(
        script,
        { ...shot, speakerKey: undefined, dialogue: "", narration: "" },
        "openai"
      )
    ).toEqual({ text: "" });
  });

  it("非OpenAI未设声线沿用配置，显式声线未设语速时不覆盖默认", () => {
    const { script, shot } = fixture();
    script.characters[0] = { key: "mother", name: "妈妈", appearance: "橘猫" };
    expect(resolveShotSpeech(script, shot, "grok")).toEqual({
      text: shot.dialogue,
    });
    script.characters[0] = {
      ...script.characters[0],
      voice: { voiceId: "shimmer" },
    };
    expect(resolveShotSpeech(script, shot, "openai")).toEqual({
      text: shot.dialogue,
      voiceId: "shimmer",
    });
  });

  it("OpenAI未设声线时按明确角色稳定分配，不从外观猜测性别", () => {
    const { script, shot } = fixture();
    script.characters = script.characters.map(({ key, name, appearance }) => ({
      key,
      name,
      appearance,
    }));
    expect(resolveShotSpeech(script, shot, "openai")).toEqual({
      text: shot.dialogue,
      voiceId: "nova",
    });
    expect(
      resolveShotSpeech(script, { ...shot, speakerKey: "son" }, "openai")
    ).toEqual({ text: shot.dialogue, voiceId: "onyx" });
    expect(
      resolveShotSpeech(
        script,
        { ...shot, key: "s2", dialogue: "饭呢？" },
        "openai"
      )
    ).toEqual({ text: "饭呢？", voiceId: "nova" });
    expect(
      resolveShotSpeech(script, { ...shot, speakerKey: undefined }, "openai")
    ).toEqual({ text: shot.dialogue });
  });

  it("未知说话人、旁白冒用角色声线和混合说话人均被拒绝", () => {
    const { script, shot } = fixture();
    for (const invalid of [
      { ...shot, speakerKey: "missing" },
      { ...shot, dialogue: "", narration: "儿子端起碗。" },
      { ...shot, narration: "儿子端起碗。" },
    ]) {
      rejected(
        () => resolveShotSpeech(script, invalid, "openai"),
        "SCRIPT_SPEAKER_INVALID"
      );
    }
  });

  it("OpenAI角色声线不跨厂商发送或静默退成同一种默认声音", () => {
    const { script, shot } = fixture();
    for (const protocol of [
      "grok",
      "volcengine",
      "elevenlabs",
      "gpt-sovits",
      "",
    ]) {
      rejected(
        () => resolveShotSpeech(script, shot, protocol),
        "TTS_VOICE_UNSUPPORTED"
      );
    }
  });

  it("只接受六种已支持内置音色和有限语速，防御未校验的持久输入", () => {
    const { script, shot } = fixture();
    for (const voiceId of [
      "alloy",
      "echo",
      "fable",
      "onyx",
      "nova",
      "shimmer",
    ] as const) {
      script.characters[0].voice = { voiceId };
      expect(resolveShotSpeech(script, shot, "openai").voiceId).toBe(voiceId);
    }
    for (const voiceId of [
      "default",
      "zh_female_shuangkuaisisi_moon_bigtts",
      "unknown",
    ]) {
      script.characters[0].voice = { voiceId } as unknown as NonNullable<
        SvScript["characters"][number]["voice"]
      >;
      rejected(
        () => resolveShotSpeech(script, shot, "openai"),
        "TTS_VOICE_UNSUPPORTED"
      );
    }
    for (const speed of [0.69, 1.31, NaN, Infinity]) {
      script.characters[0].voice = { voiceId: "nova", speed };
      rejected(
        () => resolveShotSpeech(script, shot, "openai"),
        "TTS_VOICE_UNSUPPORTED"
      );
    }
    for (const speed of [0.7, 1.3]) {
      script.characters[0].voice = { voiceId: "nova", speed };
      expect(resolveShotSpeech(script, shot, "openai").speed).toBe(speed);
    }
  });
});
