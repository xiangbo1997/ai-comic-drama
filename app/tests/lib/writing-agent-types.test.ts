import { describe, expect, it } from "vitest";
import {
  askedWritingAgent,
  briefWritingAgent,
  COMEDY_WRITING_AGENT as COMEDY,
  WECHAT_FAMILY_WRITING_AGENT as FAMILY,
  WRITING_AGENT_PROFILES,
  withAskedWritingAgent,
} from "@/lib/screenplay/writing-agents";
import { buildDramaScriptUserPrompt } from "@/lib/prompts/agent-prompts/drama-script";

describe("从作者的话里认类型", () => {
  it.each([
    ["写个喜剧", COMEDY],
    ["帮我写个好笑的短剧", COMEDY],
    ["写个家庭伦理短剧", FAMILY],
    ["来个婆媳短剧", FAMILY],
    ["家庭伦理轻喜剧", FAMILY],
    ["做个视频号短剧。给中老年人看。女频的", FAMILY],
    ["写个悬疑短剧", "general"],
    ["写个甜宠短剧", "general"],
    ["写个爱情喜剧短剧", "general"],
    ["写个 3 集短剧", undefined],
    ["主角重生后发现丈夫逆袭剧本写好了", undefined],
  ])("%s", (text, id) => expect(askedWritingAgent(text)).toBe(id));

  it.each([
    ["视频号中老年女频家庭伦理\n改成搞笑反转短剧", COMEDY],
    ["写个搞笑短剧\n换成家庭伦理的", FAMILY],
    ["把家庭伦理短剧改成搞笑短剧", COMEDY],
    ["写个搞笑反转短剧\n改成悬疑短剧", "general"],
    ["写个搞笑反转短剧\n不要搞笑了，认真一点", "general"],
    ["写个家庭伦理短剧\n第二集加一点喜剧效果", FAMILY],
    ["写个搞笑短剧\n结尾再快一点", COMEDY],
    ["写个搞笑短剧，猫教AI拍霸总剧\n霸总的逆袭剧情再夸张些", COMEDY],
  ])("以最后说的为准：%s", (text, id) =>
    expect(askedWritingAgent(text)).toBe(id)
  );
});

describe("记进创作要求", () => {
  const brief: Parameters<typeof withAskedWritingAgent>[0] = {
    audience: "微信视频号中老年女频家庭伦理",
    requirements: "家庭伦理短剧，婆婆和儿媳争房子",
  };
  it("换类型时受众一起换，记下的类型优先于旧文字", () => {
    const next = withAskedWritingAgent(brief, "改成搞笑反转短剧");
    expect(next.writingAgentId).toBe(COMEDY);
    expect(next.audience).not.toContain("中老年");
    expect(briefWritingAgent(next)?.id).toBe(COMEDY);
    const general = withAskedWritingAgent(brief, "改成悬疑短剧");
    expect(general.audience).toBe("大众现实向");
    expect(briefWritingAgent(general)).toBeUndefined();
  });
  it("没提类型不动，作者自己的受众保留", () => {
    expect(withAskedWritingAgent(brief, "快一点")).toBe(brief);
    expect(briefWritingAgent(brief)?.id).toBe(FAMILY);
    expect(
      withAskedWritingAgent(
        { ...brief, audience: "上班族" },
        "写个家庭伦理短剧"
      ).audience
    ).toBe("女频家庭伦理，上班族");
  });
});

it("每种类型自己的默认题材词都能认回自己", () => {
  for (const { id, topic, name } of WRITING_AGENT_PROFILES) {
    expect(askedWritingAgent(topic)).toBe(id);
    expect(askedWritingAgent(`这部换成${name}编剧`)).toBe(id);
  }
});

it("讲完就收的类型不要求留钩子，其他类型照旧", () => {
  const input = { worldview: "猫教机器人拍戏", previousEpisodeRecap: "前情" };
  const comedy = buildDramaScriptUserPrompt({
    ...input,
    writingAgentId: COMEDY,
  });
  expect(comedy).toContain("一集讲完就收");
  expect(comedy).not.toMatch(/结尾必须留钩|再留新钩子|悬念钩子/u);
  for (const writingAgentId of [undefined, FAMILY])
    expect(buildDramaScriptUserPrompt({ ...input, writingAgentId })).toContain(
      "结尾必须留钩"
    );
});
