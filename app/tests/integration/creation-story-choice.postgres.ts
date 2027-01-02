import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import { topicActionLabel, type TopicAction } from "@/lib/creation-research";
import { readWritingWorkspace } from "@/services/screenplay/store";
import {
  claimWritingJob,
  commitWritingResult,
  runOneWritingJob,
} from "@/services/screenplay/worker";
import { craftStory } from "../fixtures/screenplay-craft";

const m = vi.hoisted(() => ({
  goal: vi.fn(),
  chat: vi.fn(),
  config: vi.fn(),
}));
vi.mock("@/lib/ai-config", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: m.config,
}));
vi.mock("@/services/director/turn-goal", async (orig) => ({
  ...(await orig<typeof import("@/services/director/turn-goal")>()),
  judgeTurnGoal: m.goal,
}));
vi.mock("@/services/ai", async (orig) => ({
  ...(await orig<typeof import("@/services/ai")>()),
  chatCompletion: m.chat,
}));
vi.mock("@/services/assistant-web-search", () => ({
  searchAssistantWeb: async () => ({ results: [] }),
}));
vi.mock("@/services/drama-market-research/news", () => ({
  searchDramaNews: async () => ({ results: [] }),
}));
beforeAll(() => vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true"));
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});

// 内容都是编的。旧故事和新方向里都故意带上作者不要的名字。
const oldStory = {
  ...craftStory,
  title: "旧船票",
  characters: [{ ...craftStory.characters[0], name: "刘桂兰" }],
};
const direction = (title: string, premise: string) => ({
  title,
  premise,
  opening: "护士把登记表推到三个孩子面前。",
  progression: "大儿子先走，小儿子说要加班，沈桂兰自己签了字。",
  rationale: "开场就有选择。",
  sourceIds: [],
});
const directions = [
  direction("《今晚谁来守夜》", "沈桂兰住院，三个孩子轮流推脱。"),
  direction("《分家那顿饭》", "一桌菜没人动筷子。"),
  direction("《阳台上的房本》", "房本不见了。"),
];

async function conversation() {
  const userId = randomUUID();
  const thread = "new-" + randomUUID();
  const sessionId = randomUUID();
  await prisma.user.create({
    data: { id: userId, email: userId + "@example.test" },
  });
  m.config.mockResolvedValue({ model: "main", configId: "test" });
  const read = () => readCreationConversation(userId, thread, sessionId);
  const say = async (
    message: string,
    goal: Record<string, unknown>,
    answers: string[] = [],
    topicAction?: TopicAction
  ) => {
    m.goal.mockReset().mockResolvedValue({ doneWhen: "回答作者", ...goal });
    m.chat.mockReset();
    for (const answer of answers) m.chat.mockResolvedValueOnce(answer);
    const requestId = randomUUID();
    await submitCreationTurn(userId, {
      message,
      thread,
      sessionId,
      requestId,
      topicAction,
    });
    await expect
      .poll(
        async () => {
          const row = (await read()).turns.find((t) => t.id === requestId);
          return row && row.status !== "processing" && !!row.receipt?.text;
        },
        { timeout: 8000 }
      )
      .toBe(true);
    return (await read()).turns.find((t) => t.id === requestId)!;
  };
  const talk = { mode: "discuss", scope: "writing" };
  const idea = () =>
    say(
      "想写视频号女频家庭伦理短剧，给中老年人看",
      { ...talk, storyIdea: true },
      [JSON.stringify(oldStory)]
    );
  const reject = () =>
    say("女主不能叫刘桂兰", { mode: "discuss", scope: "other" }, [
      JSON.stringify({ intent: "discussion", confidence: 0.99 }),
      "好，换一个名字。",
    ]);
  const search = () =>
    say("搜索微信视频号选题", { mode: "execute", scope: "other" }, [
      JSON.stringify({
        intent: "discussion",
        confidence: 0.99,
        search: "screenplay",
        requestOnly: true,
      }),
      // 第一次返回的格式不对，自动再要一次。
      "以下是方向：{directions",
      JSON.stringify({ directions }),
    ]);
  const adopt = (row: Awaited<ReturnType<typeof say>>, index: number) =>
    say(topicActionLabel(row.receipt!.topic!, "adopt", index), talk, [], {
      turnId: row.id,
      action: "adopt",
      index,
    });
  const workspace = async () =>
    readWritingWorkspace(userId, (await read()).run!.writingWorkspaceId!);
  return { userId, read, say, idea, reject, search, adopt, workspace };
}
const write = { mode: "execute", scope: "writing" };
const request = "写两集吧，分为上下两集，一集大概90S也可以，剧情要完整";

describe("A-187 A-188 A-189 按作者的对话顺序开写", () => {
  it("谈过旧故事，不要某个名字，搜索后采用新方向，再说写两集", async () => {
    const c = await conversation();
    expect((await c.idea()).receipt?.storyProposal).toBe(true);
    await c.reject();
    const found = await c.search();
    expect(found.receipt?.topic?.report?.directions).toHaveLength(3);
    expect(JSON.stringify(found.receipt)).not.toMatch(/桂兰|《《/u);
    expect(found.receipt?.text).toContain("首推《今晚谁来守夜》");
    const chosen = await c.adopt(found, 0);
    expect(chosen.receipt?.text).toContain("已采用《今晚谁来守夜》");
    const started = await c.say(request, write);
    expect(started.status).toBe("ready");
    const draft = await c.workspace();
    expect(draft.title).toBe("今晚谁来守夜");
    expect(draft.settings.specification).toMatchObject({
      episodeCount: 2,
      targetEpisodeSeconds: 90,
    });
    const { requirements } = draft.settings;
    expect(requirements).toContain("住院，三个孩子轮流推脱");
    expect(requirements).toContain(request);
    expect(requirements).not.toMatch(/旧船票|拎包等车|沈桂兰|《《/u);
    expect(draft.activeJob).toMatchObject({
      action: "review",
      artifactKind: "idea",
    });

    // 需求通过后写骨架。模型仍写出那个名字，保存的稿件里已经换掉。
    const job = (await claimWritingJob(c.userId))!;
    const item = draft.artifacts.find((a) => a.kind === "idea")!;
    await commitWritingResult(job.id, job.leaseToken!, job.fence, {
      text: "",
      content: {},
      review: {
        status: "pass",
        summary: "可以写",
        dimensions: [],
        issues: [],
        contentHash: item.contentHash,
        dependenciesHash: job.dependenciesHash,
        readManifest: [
          { id: item.revisionId, hash: item.contentHash, scope: "full" },
        ],
        model: "local-test",
        createdAt: new Date().toISOString(),
      },
    });
    m.chat.mockReset().mockResolvedValue(
      JSON.stringify({
        title: "今晚谁来守夜",
        logline: "母亲住院，三个孩子推脱",
        synopsis:
          "第1集：王桂兰独自住院，三个孩子在走廊里互相推脱。\n第2集：小女儿赶来，桂兰松开登记表。",
        ending: "小女儿留下守夜",
        characters: [
          {
            id: "c1",
            name: "王桂兰",
            aliases: [],
            description: "六十多岁，一个人过",
            goal: "有人陪",
            flaw: "嘴硬",
            arc: "肯开口求人",
          },
        ],
        arcs: [],
        facts: [],
        promise: "有人留下来",
      })
    );
    expect(await runOneWritingJob(c.userId)).toBe(true);
    const system = m.chat.mock.calls[0][0][0].content as string;
    expect(system).toContain("作者说过不用这些名字：桂兰");
    const skeleton = (await c.workspace()).artifacts.find(
      (a) => a.kind === "skeleton"
    )!;
    const saved = JSON.stringify([skeleton.text, skeleton.content]);
    expect(saved).not.toContain("桂兰");
    const name = (skeleton.content.characters as { name: string }[])[0].name;
    expect(name).toMatch(/^王..$/u);
    // 简称和全名换成同一个名字。
    expect(String(skeleton.content.synopsis)).toContain(
      name.slice(1) + "松开登记表"
    );
  });

  it("新方向还没采用就说写吧，先问写哪个；点名以后再写", async () => {
    const c = await conversation();
    await c.idea();
    await c.search();
    const asked = await c.say("写吧", write);
    expect(asked.receipt?.text).toMatch(/先确认写哪个故事/u);
    expect(asked.receipt?.text).toContain("《旧船票》");
    expect((await c.read()).run).toBeNull();
    await c.say("写方向 2，一共三集", write);
    const draft = await c.workspace();
    expect(draft.title).toBe("分家那顿饭");
    expect(draft.settings.specification).toMatchObject({ episodeCount: 3 });
  });

  it("只有故事卡时照旧写故事卡，并按这句话改成两集", async () => {
    const c = await conversation();
    await c.idea();
    await c.reject();
    await c.say(request, write);
    const draft = await c.workspace();
    expect(draft.title).toBe("旧船票");
    expect(draft.settings.specification).toMatchObject({
      episodeCount: 2,
      targetEpisodeSeconds: 90,
    });
    expect(
      draft.settings.requirements.replace("女主不能叫刘桂兰", "")
    ).not.toContain("桂兰");
  });
});
