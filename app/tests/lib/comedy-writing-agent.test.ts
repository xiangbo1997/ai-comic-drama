import { expect, it } from "vitest";
import {
  audienceProfile,
  COMEDY_WRITING_AGENT,
  WECHAT_FAMILY_WRITING_AGENT,
  writingAgentGuidance,
} from "@/lib/screenplay/writing-agents";
import { validateEpisodeText } from "@/lib/screenplay/contracts";
import { readthroughChecks } from "@/lib/screenplay/readthrough";
import { readthroughInstruction } from "@/services/screenplay/quality-review";
import {
  buildTimedEpisode,
  parseTraditionalScript,
  timedDefaults,
} from "@/lib/timed-storyboard";

const script = `1-1 内 夜 书房
人物：猫导演
△猫敲着键盘，抬起下巴。
猫导演：霸总从豪车上下来，要帅！

1-2 外 夜 酒店门口
人物：霸总
△车门关着，霸总从车顶爬下来，整理领带，看镜头说话。
霸总：女人，久等了。

1-3 内 夜 书房
人物：猫导演
△猫愣住，眯起眼睛。
猫导演：谁家霸总从车顶下来啊！从车门下来！

1-4 外 夜 酒店门口
人物：霸总
△重来，轿车完好。霸总把整扇车门拆下来，抱在怀里。
霸总：车门，下来了。

制作注：第 2、4 场左上角打“第几次”，“车门下来”放大，切回猫时音乐停。`;

it.each([
  "帮我写一个搞笑反转短剧，两分钟",
  "来个沙雕短剧",
  "写个徒弟照着字面干活，越纠正越离谱的故事",
  "类似猫驯服AI那种，AI每次都把话听歪",
])("从对话里认出搞笑反转：%s", (text) =>
  expect(audienceProfile(text)?.id).toBe(COMEDY_WRITING_AGENT)
);
it.each([
  "不要搞笑反转，写正剧",
  "家庭伦理短剧里加一点喜剧效果",
  "写个爱情轻喜剧",
  "写个悬疑反转短剧",
  "不是搞笑短剧",
])("不误用搞笑反转：%s", (text) =>
  expect(audienceProfile(text)?.id).not.toBe(COMEDY_WRITING_AGENT)
);
it("一句里说到两种时按登记的先后，没选类型的没有额外要求", () => {
  const id = audienceProfile("视频号中老年女频，家庭伦理，搞笑反转")?.id;
  expect(id).toBe(WECHAT_FAMILY_WRITING_AGENT);
  for (const stage of ["review", "storyboard", "clip"] as const) {
    expect(writingAgentGuidance(id, stage)).toContain("家庭伦理");
    expect(writingAgentGuidance(undefined, stage)).toBe("");
    expect(writingAgentGuidance(COMEDY_WRITING_AGENT, stage)).toContain("喜剧");
  }
});

it("来回切的正文能通过格式校验，每场一条视频，制作注不进镜头", () => {
  expect(validateEpisodeText(script, 1)).toEqual([]);
  const { episodes } = parseTraditionalScript("第1集 下车\n" + script);
  const scenes = episodes[0].scenes;
  expect(scenes.map((s) => s.location)).toEqual([
    "内 夜 书房",
    "外 夜 酒店门口",
    "内 夜 书房",
    "外 夜 酒店门口",
  ]);
  expect(JSON.stringify(scenes)).not.toContain("左上角");
  const board = buildTimedEpisode(episodes[0], timedDefaults);
  expect(board.scenes).toHaveLength(4);
  expect(board.scenes.every((s) => s.segments.length === 1)).toBe(true);
});

it("两遍检查换成喜剧的问法，其他编剧不变", () => {
  const [pictures, sound] = readthroughChecks(
    script,
    false,
    COMEDY_WRITING_AGENT
  ).map(readthroughInstruction);
  expect(pictures).toContain("一次比一次离谱");
  expect(pictures).not.toContain("谁在护着谁");
  expect(sound).toContain("越来越急");
  const plain = readthroughChecks(script, false, WECHAT_FAMILY_WRITING_AGENT);
  expect(plain).toEqual(readthroughChecks(script, false));
  expect(readthroughInstruction(plain[0])).toContain("谁在护着谁");
});
