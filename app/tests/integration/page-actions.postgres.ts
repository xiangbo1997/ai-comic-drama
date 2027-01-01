import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { persistCanvasDraft } from "@/services/creation-canvas";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import {
  readWritingWorkspace,
  updateWritingWorkspace,
} from "@/services/screenplay/store";
import { closeDirectorLeftovers } from "./director-leftovers";

const model = vi.hoisted(() => ({
  goal: { mode: "execute", scope: "other", doneWhen: "按原话改好" },
  decision: {} as Record<string, unknown>,
  prompts: [] as string[],
}));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "test", configId: "test" }),
}));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: async (messages: { content: string }[]) => {
    const system = messages[0].content;
    if (system.includes("只登记本条作者消息"))
      return JSON.stringify(model.goal);
    model.prompts.push(system);
    return JSON.stringify(model.decision);
  },
}));

beforeAll(() => vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true"));
beforeEach(async () => {
  await closeDirectorLeftovers();
  model.goal = { mode: "execute", scope: "other", doneWhen: "按原话改好" };
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});

async function setup() {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const task = await prisma.$transaction((tx) =>
    persistCanvasDraft(
      tx,
      { userId, thread: "new-" + randomUUID(), requestId: randomUUID() },
      {
        brief: {
          title: "旧表",
          requirements: "妹妹关掉钟表店时，姐姐推开门请她修好旧表。",
          aspectRatio: "9:16",
          style: "写实",
          audience: "家庭剧观众",
          seconds: 90,
          episodeCount: 1,
        },
        text: "场1-1 日内·钟表店\n△姐姐看了看墙上的钟。\n姐姐：原来你一直在等我。",
        assets: [],
      },
      randomUUID(),
      "test",
      "test"
    )
  );
  const view = await readCreationConversation(userId, task.id);
  const id = view.run!.writingWorkspaceId!;
  const say = async (
    message: string,
    name: string,
    input: Record<string, unknown> = {},
    status = "ready"
  ) => {
    model.decision = {
      intent: "page_action",
      confidence: 0.95,
      action: { name, input },
    };
    const requestId = randomUUID();
    await submitCreationTurn(userId, { message, thread: task.id, requestId });
    const turn = async () =>
      (await readCreationConversation(userId, task.id)).turns.find(
        (item) => item.id === requestId
      );
    await expect
      .poll(async () => (await turn())?.status, { timeout: 5000 })
      .toBe(status);
    return (await turn())!.receipt!;
  };
  return { userId, id, say, state: () => readWritingWorkspace(userId, id) };
}

it("对 Agent 说改故事和设置，剧本页的数据一起变；页面改了 Agent 也接着新版", async () => {
  const { userId, say, state, id } = await setup();
  const receipt = await say(
    "结局改成姐妹重新开店，书名叫《修表》",
    "edit_story",
    {
      title: "修表",
      ending: "姐妹重新开店",
      protagonist: null,
    }
  );
  expect(receipt.text).toContain("最后怎样：姐妹重新开店");
  let draft = await state();
  expect(draft.title).toBe("修表");
  expect(draft.settings.storyBrief?.endingDirection).toBe("姐妹重新开店");
  expect(draft.settings.requirements).toContain("修好旧表");

  await updateWritingWorkspace(userId, id, {
    expectedVersion: draft.version,
    title: "表店",
  });
  await say("改成横屏，真人的，每集一分钟", "edit_settings", {
    aspectRatio: "16:9",
    style: "真人写实",
    episodeSeconds: 60,
  });
  draft = await state();
  expect(draft.title).toBe("表店");
  expect(draft.settings).toMatchObject({
    aspectRatio: "16:9",
    style: "realistic",
    specification: { targetEpisodeSeconds: 60 },
  });
  // 导演的提示词里写明了每个功能什么时候用、费用是什么。
  expect(model.prompts.at(-1)).toContain("delete_script：");
  expect(model.prompts.at(-1)).toContain("用一次文字模型");
});

it("删除要作者亲口确认；讨论和看不懂的参数都不动数据", async () => {
  const { say, state } = await setup();
  const before = await state();
  expect((await say("这部不要了，删掉吧", "delete_script")).text).toContain(
    "确认删除"
  );
  expect((await say("先不要确认删除", "delete_script")).text).toContain("吗？");
  model.goal = { ...model.goal, mode: "discuss" };
  expect(
    (await say("结局改成团圆好不好", "edit_story", { ending: "团圆" })).text
  ).toContain("还没有改动");
  model.goal = { ...model.goal, mode: "execute" };
  expect((await say("改一下", "edit_settings", { budget: 3 })).text).toContain(
    "没有改动"
  );
  expect((await state()).version).toBe(before.version);

  expect((await say("确认删除", "delete_script")).text).toContain("已删除");
  await expect(state()).rejects.toThrow();
});

it("下载给链接，没检查过的不能定稿，检查会排一个任务", async () => {
  const { say, state, id } = await setup();
  model.goal = { ...model.goal, mode: "discuss" };
  const file = await say("剧本怎么下载", "download_script", {});
  expect(file.suggestions).toEqual([
    { label: "下载剧本", href: `/api/screenplays/${id}/export?format=docx` },
  ]);
  model.goal = { ...model.goal, mode: "execute" };
  expect((await say("就用这版，定稿", "confirm_script")).text).toMatch(
    /还没检查|还有地方要改/
  );
  const check = await say("帮我检查一遍剧本", "check_script");
  const draft = await state();
  expect(draft.activeJob?.id).toBe(check.writingJobId);
  // 写作途中不改故事，说清先暂停。
  const busy = await say(
    "书名改成新表",
    "edit_story",
    { title: "新表" },
    "failed"
  );
  expect(busy.text).toContain("暂停");
});
