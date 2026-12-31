import { beforeEach, describe, expect, it, vi } from "vitest";
import { volcengineTTS } from "@/services/ai/providers/tts/volcengine";
import { elevenlabsTTS } from "@/services/ai/providers/tts/elevenlabs";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const config = {
  apiKey: "key",
  baseUrl: "",
  model: "",
  extraConfig: { appId: "app", accessToken: "token" },
} as never;

describe("角色没有音色或音色已停用时", () => {
  it.each([
    ["default", "zh_female_shuangkuaisisi_moon_bigtts"],
    ["zh_male_chunhou_moon_bigtts", "zh_male_jieshuoxiaoming_moon_bigtts"],
    ["zh_female_popo_mars_bigtts", "zh_female_popo_mars_bigtts"],
  ])("火山收到有效编号：%s", async (voiceId, sent) => {
    fetchMock.mockResolvedValue({
      json: async () => ({ code: 3000, data: "YWJj" }),
    });
    await volcengineTTS.synthesizeSpeech({ text: "你好", voiceId }, config);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).audio.voice_type).toBe(
      sent
    );
  });

  it.each(["default", "zh_female_popo_mars_bigtts"])(
    "ElevenLabs 不接收 %s，改用默认声音",
    async (voiceId) => {
      fetchMock.mockResolvedValue({
        ok: true,
        arrayBuffer: async () => new ArrayBuffer(1),
      });
      await elevenlabsTTS.synthesizeSpeech({ text: "你好", voiceId }, config);
      expect(fetchMock.mock.calls[0][0]).not.toContain(voiceId);
    }
  );
});
