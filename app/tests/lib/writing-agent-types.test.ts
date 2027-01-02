import { GENRE_OPTIONS } from "@/lib/genre-matrix";
import { rejectedNames } from "@/lib/screenplay/rejected-names";
import { checkTextSafety } from "@/lib/content-safety";
import { describe, expect, it } from "vitest";
import {
  askedWritingAgent,
  briefWritingAgent,
  COMEDY_WRITING_AGENT as COMEDY,
  CUTE_KID_WRITING_AGENT as KID,
  FANTASY_WRITING_AGENT as FANTASY,
  genreWritingAgent,
  RULES_SUSPENSE_WRITING_AGENT as SUSPENSE,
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
    ["写个规则怪谈", SUSPENSE],
    ["写个悬疑短剧", SUSPENSE],
    ["写个萌宝短剧", KID],
    ["三岁团宠小师妹题材", KID],
    ["来个修仙短剧", FANTASY],
    ["都市异能短剧", FANTASY],
    ["写个重生复仇短剧", "general"],
    ["写个职场逆袭短剧", "general"],
    ["她突然觉醒了异能，推开门", undefined],
    ["这部悬疑小说放在床头", undefined],
    ["写个甜宠短剧", "general"],
    ["写个爱情喜剧短剧", "general"],
    ["写个 3 集短剧", undefined],
    ["主角重生后发现丈夫逆袭剧本写好了", undefined],
  ])("%s", (text, id) => expect(askedWritingAgent(text)).toBe(id));

  it.each([
    ["视频号中老年女频家庭伦理\n改成搞笑反转短剧", COMEDY],
    ["写个搞笑短剧\n换成家庭伦理的", FAMILY],
    ["把家庭伦理短剧改成搞笑短剧", COMEDY],
    ["写个搞笑反转短剧\n改成甜宠短剧", "general"],
    ["写个搞笑反转短剧\n改成悬疑吧", SUSPENSE],
    ["写个悬疑短剧\n换成萌宝的", KID],
    ["写个家庭伦理短剧\n不要搞笑", FAMILY],
    ["写个规则怪谈\n不要太恐怖", SUSPENSE],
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
    const general = withAskedWritingAgent(brief, "改成甜宠短剧");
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

it("项目里选的题材对应到编剧", () => {
  const ids = new Set<string>(GENRE_OPTIONS.map(({ id }) => id));
  for (const profile of WRITING_AGENT_PROFILES)
    if ("genres" in profile)
      for (const genre of profile.genres) {
        expect(ids).toContain(genre);
        expect(genreWritingAgent(genre)).toBe(profile.id);
      }
  expect(genreWritingAgent("悬疑")).toBe(SUSPENSE);
  expect(genreWritingAgent("甜宠")).toBeUndefined();
  expect(genreWritingAgent()).toBeUndefined();
});

it("每种类型的拍法和审稿都填了，也能通过内容检查", () => {
  for (const { id, review, storyboard, clip } of WRITING_AGENT_PROFILES)
    for (const text of [review, storyboard, clip]) {
      expect(text, id).toBeTruthy();
      expect(checkTextSafety(text), id).toMatchObject({ safe: true });
    }
});

it("换类型的话不会被当成不要某个人名，说不要某个名字也不会换类型", () => {
  for (const text of [
    "不要搞笑",
    "不要悬疑了，改成萌宝的",
    "不要团宠，换成修仙短剧",
    "把规则怪谈换成家庭伦理",
    "把萌宝改成玄幻",
  ])
    expect(rejectedNames([text]), text).toEqual([]);
  for (const { id, topic } of WRITING_AGENT_PROFILES)
    expect(
      askedWritingAgent(`写个${topic}\n不要叫桂兰这个名字\n名字不用桂兰。`)
    ).toBe(id);
});

it("各类型的写法里没有固定人名", () => {
  for (const profile of WRITING_AGENT_PROFILES)
    expect(JSON.stringify(profile)).not.toMatch(/桂兰|桂芳|王秀|林昭/u);
});
