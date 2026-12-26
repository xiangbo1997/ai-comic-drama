import { describe, it, expect, vi } from "vitest";
import { chatCreation } from "@/services/creation-agent";
import { CreationBriefZ } from "@/lib/creation-agent";
import { choiceFallbackText, formatChoiceReply } from "@/lib/creation-choices";
import { splitDiscussionChoices } from "@/services/creation-choices";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const chat = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({ model: "model", protocol: "openai" }),
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: chat,
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));
const question = {
  question: "采用哪条主线？",
  options: ["留住房子", "追回退休金"],
};
const brief = CreationBriefZ.parse({
  title: "未命名作品",
  requirements: "根据我的参考稿设计全新的家庭故事。",
});
const request = () =>
  chatCreation(
    "owner",
    [{ role: "user", content: "我还没选好方向" }],
    brief,
    "cfg",
    "model",
    true
  );
describe("主 Agent 创作选择", () => {
  const longStyle =
    "仿真人漫剧，" + "用自然侧光，保留人物动作和细微表情。".repeat(6);

  it("采纳建议时用短风格名建稿，完整说明随创作要求保留", async () => {
    const requirements = "母亲带女儿离开，结尾只留下门口的灯。";
    chat.mockResolvedValueOnce(
      JSON.stringify({
        brief: { title: "门口的灯", style: longStyle, requirements },
      })
    );
    const result = await chatCreation(
      "owner",
      [{ role: "user", content: "按照你的建议来吧" }],
      brief,
      "cfg",
      "model",
      true
    );
    expect(result.brief).toMatchObject({
      title: "门口的灯",
      style: "仿真人漫剧",
    });
    expect(result.brief.requirements).toContain(requirements);
    expect(result.brief.requirements).toContain(longStyle);
    expect(
      CreationBriefZ.safeParse({ ...brief, style: longStyle }).success
    ).toBe(false);
  });

  it("100 字原样保留，超限且没有标点时不截断表情或重复写入说明", async () => {
    const style = "风".repeat(100);
    chat.mockResolvedValueOnce(
      JSON.stringify({ brief: { style: " " + style + " " } })
    );
    expect((await request()).brief).toEqual({ ...brief, style });
    const description = "风".repeat(49) + "🎥" + "光".repeat(50);
    const requirements = brief.requirements + description;
    chat.mockResolvedValueOnce(
      JSON.stringify({
        brief: { style: description, requirements },
        questions: [question],
      })
    );
    const result = await request();
    expect(result.questions).toEqual([question]);
    expect(result.brief.style).toBe("风".repeat(49));
    expect(result.brief.requirements).toBe(requirements);
  });

  it("超长风格不能掩盖其他错误或挤掉已有要求，失败给出可读提示", async () => {
    chat.mockResolvedValueOnce(
      JSON.stringify({ brief: { style: longStyle, episodeCount: 21 } })
    );
    await expect(request()).rejects.toThrow("集数");
    chat.mockResolvedValueOnce(
      JSON.stringify({
        brief: { style: longStyle, requirements: "稿".repeat(20_000) },
      })
    );
    await expect(request()).rejects.toThrow("请精简风格说明");
    chat.mockResolvedValueOnce(
      JSON.stringify({
        brief: { style: longStyle, requirements: "" },
        questions: [question],
      })
    );
    expect(await request()).toMatchObject({ brief, questions: [question] });
  });

  it("允许主 Agent 规划到20集，但拒绝超过20集", () => {
    expect(
      CreationBriefZ.parse({
        title: "二十集家庭剧",
        requirements: "母亲停止供养后，家人逐集承担自己的选择。",
        episodeCount: 20,
      }).episodeCount
    ).toBe(20);
    expect(() =>
      CreationBriefZ.parse({
        title: "超长家庭剧",
        requirements: "母亲停止供养后，家人逐集承担自己的选择。",
        episodeCount: 21,
      })
    ).toThrow();
  });

  it("新需求有不同方向时返回问题，已有设定不当作猜测", async () => {
    chat.mockResolvedValueOnce(
      JSON.stringify({
        questions: [question],
        reply: "两种做法适合不同的冲突。",
      })
    );
    expect(await request()).toMatchObject({ questions: [question] });
    expect(chat.mock.calls.at(-1)![0][0].content).toContain("不要重复问");
  });
  it("问题结构出错时仍然停下，兼容原先的单个追问", async () => {
    chat.mockResolvedValueOnce(
      JSON.stringify({
        questions: [{ question: "哪个？", options: ["一样", "一样"] }],
      })
    );
    expect((await request()).question).toBeTruthy();
    chat.mockResolvedValueOnce(JSON.stringify({ question: "计划几集？" }));
    expect((await request()).question).toBe("计划几集？");
    chat.mockResolvedValueOnce(JSON.stringify({ questions: [], brief }));
    expect((await request()).questions).toBeUndefined();
  });
  it("讨论只解析末尾的选项，普通正文保持原样，损坏数据不泄露到界面", () => {
    expect(splitDiscussionChoices("开场建议")).toEqual({ text: "开场建议" });
    expect(
      splitDiscussionChoices(
        "开场建议\n<questions>" + JSON.stringify([question]) + "</questions>"
      )
    ).toMatchObject({ text: "开场建议", questions: [question] });
    expect(
      splitDiscussionChoices("分析\n<questions>bad</questions>").text
    ).not.toMatch(/<questions>|bad/u);
    expect(splitDiscussionChoices("分析\n<questions>[]</questions>")).toEqual({
      text: "分析",
    });
  });
  it("每道题都要回答，校验选项下标与自填内容", () => {
    const qs = [
      question,
      { question: "想保留谁？", options: ["母亲", "女儿"] },
    ];
    expect(formatChoiceReply(qs, [0, " 母女 "])).toBe(
      "我的创作选择\n采用哪条主线？ 留住房子\n想保留谁？ 母女"
    );
    for (const answers of [
      [],
      [2, 0],
      [0, " "],
      [-1, "好"],
      [0, "长".repeat(601)],
    ])
      expect(formatChoiceReply(qs, answers)).toBeUndefined();
  });
});

it("推荐项展示区别且不决定答案，开放题允许作者说明无调整", () => {
  const value = [
    {
      question: "角色图选哪种？",
      options: [
        { label: "单人立绘", description: "查看全身" },
        {
          label: "特写和三视图",
          description: "便于跨镜头参考",
          recommended: true,
        },
      ],
    },
    { question: "需要调整哪些片段？", options: [] },
  ];
  const receipt = splitDiscussionChoices(
    "<questions>" + JSON.stringify(value) + "</questions>"
  );
  expect(receipt.questions).toEqual(value);
  expect(formatChoiceReply(receipt.questions!, [0, "无"])).toBe(
    "我的创作选择\n角色图选哪种？ 单人立绘\n需要调整哪些片段？ 无"
  );
});

it("旧页面也能从普通回复正文读到全部待选项", () => {
  const questions = [
    {
      question: "写几集？",
      options: [
        { label: "第1集", recommended: true, description: "先看开场效果" },
        "3集",
      ],
    },
    { question: "结局？", options: [] },
  ];
  const text = choiceFallbackText(questions);
  expect(text).toContain("1. 写几集？");
  expect(text).toContain("A. 第1集（推荐）：先看开场效果");
  expect(text).toContain("请直接填写你的想法");
  expect(text).toContain("提交选择");
});

it("待选项没有合理差异时只返回可读提示，不把模型字段留给作者", () => {
  const result = splitDiscussionChoices(
    '讨论完成。\n<questions>[{"question":"哪种？","options":["相同","相同"]}]</questions>'
  );
  expect(result.text).toContain("重新列出待选项");
  expect(result.questions).toBeUndefined();
});
