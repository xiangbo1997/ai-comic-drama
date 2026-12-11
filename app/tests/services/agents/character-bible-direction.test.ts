import { expect, it, vi } from "vitest";
import { chatCompletion } from "@/services/ai";
import { CharacterBibleAgent } from "@/services/agents/character-bible-agent";
import type {
  CharacterBibleInput,
  WorkflowContext,
} from "@/services/agents/types";

vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));

it("实际角色圣经生成保留语言指纹与人物目标，供分镜细化使用", async () => {
  const speechFingerprint = { register: "市井口语", verbalTic: "先吃饭" };
  const dramaticFunction = { want: "保住家传小店", action: "核对每日损耗" };
  const entry = {
    name: "林秀兰",
    description: "五十二岁的老店经营者",
    canonicalPrompt: "a woman in a grey coat",
    appearance: Object.fromEntries(
      [
        "gender",
        "age",
        "hairStyle",
        "hairColor",
        "faceShape",
        "eyeColor",
        "bodyType",
        "skinTone",
        "height",
        "clothing",
        "accessories",
      ].map((key) => [key, "unknown"])
    ),
    voiceProfile: { gender: "female", age: "52", tone: "warm" },
    appearances: [1],
    speechFingerprint,
    dramaticFunction,
  };
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({ characters: [entry] })
  );
  const result = await new CharacterBibleAgent().run(
    {
      script: {
        characters: [{ name: entry.name, description: entry.description }],
        scenes: [],
      },
    } as unknown as CharacterBibleInput,
    { config: {}, emit: vi.fn() } as unknown as WorkflowContext
  );
  expect(result.data?.characters[0].speechFingerprint).toEqual(
    speechFingerprint
  );
  expect(result.data?.characters[0].dramaticFunction).toEqual(dramaticFunction);
});
