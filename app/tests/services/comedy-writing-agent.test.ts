import { beforeEach, expect, it, vi } from "vitest";
import { emptyTimedDocument } from "@/lib/timed-storyboard";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { StoryCardInputZ } from "@/lib/screenplay/story-card";
import {
  COMEDY_WRITING_AGENT,
  WECHAT_FAMILY_WRITING_AGENT,
} from "@/lib/screenplay/writing-agents";
import { directScreenplayEpisode } from "@/services/creation-storyboard-director";
import { topicInput } from "@/services/creation-research";
import { nextSerialStep } from "@/services/agents/serial-screenplay";
import { projectSkills } from "@/services/screenplay/skill-selection";
import { writeStoryCards } from "@/services/screenplay/story-card";
import { chatCompletion } from "@/services/ai";
import type { CreationRun } from "@/lib/creation-agent";

const work = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    systemConfig: { findMany: async () => [] },
    writingWorkspace: { findFirst: async () => work },
  },
}));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({
    configId: "local",
    model: "gpt-test",
    protocol: "openai",
  }),
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));
const chat = vi.mocked(chatCompletion);
const use = (writingAgentId?: string) => {
  work.settings = { ...defaultWritingSettings(), writingAgentId };
};
beforeEach(() => vi.clearAllMocks());

const source = `第1集 下车
1-1 内 夜 书房
△猫抬起下巴。
1-2 外 夜 酒店门口
△霸总从车顶爬下来。
1-3 内 夜 书房
△猫愣住。
1-4 外 夜 酒店门口
△重来，轿车完好。霸总抱着车门。`;

async function board() {
  chat.mockImplementation(async (messages) => {
    const [scene] = JSON.parse(messages[1].content as string).scenes;
    return JSON.stringify({
      scenes: [
        {
          id: scene.id,
          anchor: scene.id + " 空间",
          axis: "正面",
          shots: scene.units.map((u: { id: string }) => ({
            units: [u.id],
            visual: scene.id + " 的画面",
            shotSize: "全景",
            camera: "固定",
            lighting: "夜景",
            sound: "风声",
            continuity: "衣服不变",
            direction: {
              intent: "看清结果",
              focus: "动作",
              framingReason: "一次看全",
              cameraPosition: "正面",
              axisSide: "A",
              performance: "认真",
              cut: "停顿后",
              role: "reaction",
              characters: [{ name: "霸总", framing: "中" }],
              props: [],
              performanceMs: 4000,
              pauseMs: 500,
              speechRate: 4,
            },
          })),
        },
      ],
    });
  });
  const result = await directScreenplayEpisode(
    "owner",
    {
      id: "source",
      configId: "local",
      modelId: "test",
      writingWorkspaceId: "w1",
      brief: { style: "都市" },
    } as unknown as CreationRun,
    { ...emptyTimedDocument, source },
    1,
    []
  );
  return {
    result,
    system: chat.mock.calls[0][0][0].content as string,
    inputs: chat.mock.calls.map(([m]) => JSON.parse(m[1].content as string)),
  };
}

it("同一个地方再出现时照第一次的机位拍，每场一条视频", async () => {
  use(COMEDY_WRITING_AGENT);
  const { result, system, inputs } = await board();
  expect(system).toContain("从完好状态开始");
  expect(inputs[0]).not.toHaveProperty("firstTake");
  expect(inputs[1]).not.toHaveProperty("firstTake");
  expect(inputs[2].firstTake.shots[0].visual).toBe("1-1 的画面");
  expect(inputs[3].firstTake).toMatchObject({
    anchor: "1-2 空间",
    shots: [{ visual: "1-2 的画面", shotSize: "全景", camera: "固定" }],
  });
  expect(result.scenes.map((s) => s.segments.length)).toEqual([1, 1, 1, 1]);
});

it.each([undefined, WECHAT_FAMILY_WRITING_AGENT])(
  "没选搞笑反转的作品，拆镜要求不变：%s",
  async (id) => {
    use(id);
    const { system, inputs } = await board();
    expect(system).not.toContain("误会喜剧");
    expect(inputs.some((input) => "firstTake" in input)).toBe(false);
  }
);

it("写作、审稿分别带要求，剧本页选的编剧优先于对话里说的", async () => {
  use();
  const get = (
    action: "script" | "review",
    writingAgentId = COMEDY_WRITING_AGENT as typeof COMEDY_WRITING_AGENT
  ) =>
    projectSkills({
      userId: "u",
      workspaceId: "w",
      kind: "script",
      action,
      writingAgentId,
    });
  const writing = (await get("script")).instructions;
  expect(writing).toContain("火气一级级往上加");
  expect(writing).toContain("不合并场次");
  const review = (await get("review")).instructions;
  expect(review).toContain("按误会喜剧来审");
  expect(review).not.toContain("火气一级级往上加");
  use(WECHAT_FAMILY_WRITING_AGENT);
  expect((await get("script")).instructions).not.toContain("搞笑反转");
});

it("连续写作按喜剧规划，不自动联网查受众", async () => {
  use();
  chat.mockResolvedValue("第1集 下车\n第2集 壁咚");
  const brief = {
    title: "猫导演",
    requirements: "写两集搞笑反转短剧，猫教AI拍霸总",
    audience: "大众",
    style: "realistic",
    aspectRatio: "9:16" as const,
    episodeCount: 2,
    seconds: 60,
    dialogueMode: "normal" as const,
  };
  const state = await nextSerialStep(
    { userId: "u", configId: "local", modelId: "test" },
    brief,
    "",
    { plan: "", drafts: [], reports: [], pending: [] }
  );
  expect(state.plan).toContain("壁咚");
  expect(state.research).toBeUndefined();
  expect(chat.mock.calls[0][0][0].content).toContain("重来两到三次");
});

it("故事卡和找选题按选中的编剧来写", async () => {
  const card = {
    title: "猫导演",
    protagonist: "猫",
    goal: "拍好三场戏",
    obstacle: "AI 总听歪",
    ending: "猫被驯服",
  };
  chat.mockResolvedValue(JSON.stringify({ kind: "card", cards: [card] }));
  const ask = async (writingAgentId?: string) => {
    await writeStoryCards(
      StoryCardInputZ.parse({ idea: "猫教AI拍戏", writingAgentId }),
      { model: "test" } as never
    );
    return chat.mock.lastCall![0][0].content as string;
  };
  expect(await ask(COMEDY_WRITING_AGENT)).toContain("把整扇车门拆下来");
  expect(await ask()).not.toContain("搞笑反转");
  expect(
    topicInput({
      requirements: "想写搞笑反转短剧",
      audience: "喜剧",
      platforms: ["douyin"],
      keywords: "喜剧 短剧",
    }).context?.writingAgentId
  ).toBe(COMEDY_WRITING_AGENT);
});
