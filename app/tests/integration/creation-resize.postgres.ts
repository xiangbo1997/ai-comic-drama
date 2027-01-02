import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import { readCreationRun } from "@/services/creation-agent";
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
beforeAll(() => vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true"));
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});

// 故事和名字都是编的。作者后来不要“桂兰”。
const BANNED = /桂兰/u;
const story = {
  ...craftStory,
  title: "旧船票",
  characters: [{ ...craftStory.characters[0], name: "刘桂兰" }],
  assumptions: [{ text: "刘桂兰把旧船票交回柜台", reason: "收尾要用" }],
};
const plan = [
  "可以，这是上下两集的方案。",
  "第1集：刘桂兰在码头等船，女儿追来按住她的包，两个人在候船厅里第一次说起三年前那场没赶上的饭。" +
    "广播催促登船，女儿把自己那张票也拿了出来，说这次换她陪着走。".repeat(4),
  "第2集：船已经离岸，女儿发现船票是去年的日期，母亲承认自己每年都来这里坐一会儿，从来没有真的想走。" +
    "两个人把旧船票折成小船放进水里，一起走回家吃面。".repeat(4),
].join("\n");
const write = { mode: "execute", scope: "writing" };
const talk = { mode: "discuss", scope: "writing" };
const unreadable = {
  mode: "unavailable",
  failure: { reason: "invalid_json", text: "导演的答复格式无法读取" },
};

async function project(firstGoal = "就写这个故事，写一集") {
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
    answers: string[] = []
  ) => {
    m.goal.mockReset().mockResolvedValue({ doneWhen: "回答作者", ...goal });
    m.chat.mockReset().mockResolvedValue(answers.at(-1) ?? "好的。");
    for (const answer of answers) m.chat.mockResolvedValueOnce(answer);
    const requestId = randomUUID();
    await submitCreationTurn(userId, { message, thread, sessionId, requestId });
    const turn = async () =>
      (await read()).turns.find((t) => t.id === requestId);
    await expect
      .poll(
        async () => {
          const row = await turn();
          return row && row.status !== "processing" && !!row.receipt?.text;
        },
        { timeout: 8000 }
      )
      .toBe(true);
    return (await turn())!;
  };
  await say("想写视频号女频家庭伦理短剧", { ...talk, storyIdea: true }, [
    JSON.stringify(story),
  ]);
  const opened = await say(firstGoal, write, [
    JSON.stringify({ intent: "write_screenplay", confidence: 0.99 }),
  ]);
  expect((await read()).run, opened.receipt?.text).not.toBeNull();
  const id = (await read()).run!.writingWorkspaceId!;
  const state = () => readWritingWorkspace(userId, id);

  /** 一步一步写，直到写完或轮到指定的那一步。稿件里故意带着刘桂兰。 */
  const work = async (until?: string, name = "刘桂兰") => {
    const steps: string[] = [];
    for (let i = 0; i < 40; i++) {
      const draft = await state();
      const next = draft.activeJob;
      if (!next || `${next.action}:${next.artifactKind}` === until) break;
      const job = (await claimWritingJob(userId))!;
      expect(job.id).toBe(next.id);
      steps.push(`${job.action}:${job.artifactKind}:${job.unitKey}`);
      await finish(job, name);
    }
    const end = await state();
    if (until || end.status !== "completed")
      expect(
        end.activeJob &&
          `${end.activeJob.action}:${end.activeJob.artifactKind}`,
        JSON.stringify([end.status, end.error, steps, end.jobs[0]])
      ).toBe(until);
    return steps;
  };
  const finish = async (
    job: NonNullable<Awaited<ReturnType<typeof claimWritingJob>>>,
    name = "刘桂兰",
    seen?: Awaited<ReturnType<typeof state>>
  ) => {
    const draft = seen ?? (await state());
    const item = draft.artifacts.find(
      (a) => a.kind === job.artifactKind && a.unitKey === job.unitKey
    );
    const reviewing = job.action === "review" || job.action === "final_review";
    const { specification: spec } = draft.settings;
    const count = spec.medium === "short_drama" ? spec.episodeCount : 1;
    const units = Array.from({ length: count }, (_, i) => ({
      unitType: "episode" as const,
      key: `e${i + 1}`,
      title: `第${i + 1}次等船`,
      order: i + 1,
      parentKey: null,
      summary: `${name}等船`,
    }));
    return commitWritingResult(job.id, job.leaseToken!, job.fence, {
      text: `场1-1 日内·码头\n△${name}攥着船票。\n${name}：我再等一会儿。`,
      content: {
        title: "旧船票",
        ...(job.artifactKind === "skeleton" && {
          synopsis: `${name}在码头等船`,
        }),
        ...(job.action === "plan" && { units }),
      },
      ...(job.action === "plan" && { units }),
      ...(reviewing && {
        review: {
          status: "pass" as const,
          summary: `${name}的动机充分`,
          dimensions: [],
          issues: [],
          contentHash: item!.contentHash,
          dependenciesHash: job.dependenciesHash,
          readManifest: draft.artifacts
            .filter((a) =>
              job.action === "final_review"
                ? a.kind === "script"
                : a.id === item!.id
            )
            .map((a) => ({
              id: a.revisionId,
              hash: a.contentHash,
              scope: "full" as const,
            })),
          model: "local-test",
          createdAt: new Date().toISOString(),
        },
      }),
    });
  };
  return { userId, id, read, say, state, work, finish };
}
type Project = Awaited<ReturnType<typeof project>>;
const episodes = (draft: Awaited<ReturnType<Project["state"]>>) => {
  const { specification: spec } = draft.settings;
  return spec.medium === "short_drama"
    ? [spec.episodeCount, spec.targetEpisodeSeconds]
    : [];
};
/** 作品当前内容里的文字，不含历史版本和作者说规则的那几句。 */
const visible = async (p: Project) => {
  const draft = await p.state();
  const run = (await p.read()).run!;
  return JSON.stringify([
    draft.title,
    draft.units,
    draft.artifacts
      .filter((a) => a.kind !== "idea")
      .map((a) => [a.text, a.content, a.review?.summary]),
    draft.finalReview?.summary,
    run.brief.story,
  ]);
};
const suggestion = (turn: Awaited<ReturnType<Project["say"]>>) => {
  const [item] = turn.receipt!.suggestions ?? [];
  expect(item, turn.receipt!.text).toBeTruthy();
  if (!("message" in item)) throw new Error("应该是按钮");
  return item;
};
const answer = (text: string) => [
  JSON.stringify({ intent: "discussion", confidence: 0.99 }),
  text,
];

describe("A-194~A-197、A-203~A-207 写作中改集数、改名字", () => {
  it("A-206 按作者的对话顺序走到两集终审，不用学口令，也不用点重试", async () => {
    const p = await project();
    // 1. 一集已经写好，正在审核。
    await p.work("review:script");
    const first = await p.state();
    expect(episodes(first)[0]).toBe(1);
    expect(first.activeJob).toMatchObject({
      action: "review",
      artifactKind: "script",
    });
    const oldScript = first.artifacts.find((a) => a.kind === "script")!;
    expect(oldScript.text).toMatch(BANNED);
    // 后台已经拿走这次审核，稍后才返回。
    const late = (await claimWritingJob(p.userId))!;

    // 2. 写作中说不要某个名字。这句的答复格式读不出来，但给了两集方案。
    const renamed = await p.say(
      "是两集 一集大概90s 不要桂兰这个名称",
      unreadable,
      answer(plan)
    );
    const text = renamed.receipt!.text;
    expect(text).toMatch(/“桂兰”都换成了“..”/u);
    expect(text).not.toMatch(/先说|暂停写作/u);
    expect(await visible(p)).not.toMatch(BANNED);

    // 3. 再说一次就改成两集，照刚才的方案写。
    const resized = await p.say(
      "没卡吧接着做：是两集，一集大概90s；不要桂兰这个名称",
      unreadable,
      answer(plan)
    );
    expect(resized.status).toBe("ready");
    expect(resized.receipt?.retryDecision).toBeUndefined();
    const two = await p.state();
    expect(episodes(two)).toEqual([2, 90]);
    expect((await p.read()).run!.brief).toMatchObject({
      episodeCount: 2,
      seconds: 90,
    });
    const active = two.activeJob!;
    expect(active).not.toBeNull();

    // 4. 旧的审核这时才返回，不影响新任务。
    await p.finish(late, "刘桂兰", first);
    expect((await p.state()).activeJob?.id).toBe(active.id);
    expect(
      await prisma.writingRevision.findUnique({
        where: { id: oldScript.revisionId },
      })
    ).not.toBeNull();

    // 5. 一直写到终审。
    await p.work(undefined, "新名字");
    const done = await p.state();
    expect(done.status, done.error ?? "").toBe("completed");
    const scripts = done.artifacts.filter(
      (a) => a.kind === "script" && a.text.trim()
    );
    expect(scripts.map((a) => a.unitKey).sort()).toEqual(["e1", "e2"]);
    expect(await visible(p)).not.toMatch(BANNED);
  });

  it("A-194 格式能读时一句话改成两集，方案写进要求，旧正文在历史里", async () => {
    const p = await project();
    await p.work("review:script");
    const before = await p.state();
    await p.say("两集的话怎么分", talk, answer(plan));
    const reply = await p.say("接着做：是两集，一集大概90s", write);
    expect(reply.receipt?.text).toContain("改成 2 集了，每集约 90 秒");
    const after = await p.state();
    expect(episodes(after)).toEqual([2, 90]);
    expect(after.settings.requirements).toContain("把旧船票折成小船放进水里");
    expect(after.jobs.find((j) => j.id === before.activeJob!.id)?.status).toBe(
      "CANCELLED"
    );
    const old = before.artifacts.find((a) => a.kind === "script")!;
    expect(
      await prisma.writingRevision.count({ where: { id: old.revisionId } })
    ).toBe(1);
  });

  it("A-197 有定稿时先问一句，点了确认才改", async () => {
    const p = await project();
    await p.work("review:script");
    const script = (await p.state()).artifacts.find(
      (a) => a.kind === "script"
    )!;
    await prisma.writingArtifact.update({
      where: { id: script.id },
      data: { confirmed: true },
    });
    const asked = await p.say("改成两集，一集90秒", write);
    expect(episodes(await p.state())[0]).toBe(1);
    const button = suggestion(asked);
    expect(button.label).toBe("改成 2 集");
    await p.say(button.message, write);
    expect(episodes(await p.state())).toEqual([2, 90]);
  });

  it("A-203 写完以后说不要某个名字，到处都换，审核结论不变，不用文字调用", async () => {
    const p = await project();
    await p.work();
    const before = await p.state();
    expect(before.status).toBe("completed");
    expect(JSON.stringify((await p.read()).run!.brief.story)).toMatch(BANNED);
    const calls = before.budgetUsed;
    const reply = await p.say("我不是说过 不要桂兰这个名称了吗", talk);
    expect(m.chat).not.toHaveBeenCalled();
    expect(reply.status).toBe("ready");
    expect(reply.receipt?.text).toContain("换成了");
    const to = reply.receipt!.text.match(/换成了“(.+?)”/u)![1];
    const after = await p.state();
    expect(after).toMatchObject({ status: "completed", budgetUsed: calls });
    expect(after.activeJob).toBeNull();
    expect(after.finalReview?.status).toBe("pass");
    for (const a of after.artifacts.filter((a) => a.kind !== "idea")) {
      expect(a.stale, a.kind).toBe(false);
      expect(a.review?.status, a.kind).toBe("pass");
    }
    expect(after.artifacts.find((a) => a.kind === "script")!.text).toContain(
      "刘" + to
    );
    expect(await visible(p)).not.toMatch(BANNED);
    const run = await readCreationRun(p.userId, (await p.read()).run!.id);
    expect(JSON.stringify(run!.brief.story)).toContain("刘" + to);
    // 再说一次不会再换。
    const version = after.version;
    await p.say("不要桂兰这个名称", talk, answer("已经换好了。"));
    expect((await p.state()).version).toBe(version);
  });

  it("A-204 写作中说不要某个名字，自动停下、换好、接着写，模型再写也会换掉", async () => {
    const p = await project();
    await p.work("skeleton:skeleton");
    const before = (await p.state()).activeJob!;
    const reply = await p.say("不要桂兰这个名称", talk);
    expect(reply.receipt?.text).toContain("接着往下写");
    const after = await p.state();
    expect(after.activeJob).toMatchObject({
      action: "skeleton",
      auto: true,
      directorContinuation: true,
    });
    expect(after.activeJob!.id).not.toBe(before.id);
    m.chat.mockReset().mockResolvedValue(
      JSON.stringify({
        title: "旧船票",
        logline: "刘桂兰在码头等船",
        synopsis: "第1集：刘桂兰攥着船票，女儿追来，桂兰松开了手。",
        ending: "母女回家",
        characters: [
          {
            id: "c1",
            name: "刘桂兰",
            aliases: [],
            description: "六十多岁",
            goal: "有人陪",
            flaw: "嘴硬",
            arc: "肯开口",
          },
        ],
        arcs: [],
        facts: [],
        promise: "有人来接",
      })
    );
    expect(await runOneWritingJob(p.userId)).toBe(true);
    const skeleton = (await p.state()).artifacts.find(
      (a) => a.kind === "skeleton"
    )!;
    expect(skeleton.text).toBeTruthy();
    expect(await visible(p)).not.toMatch(BANNED);
  });

  it("A-207 只讨论时给的两集方案先说明没存，点按钮就照它写", async () => {
    const p = await project();
    await p.work("review:script");
    const before = await p.state();
    const reply = await p.say("如果分成两集会怎样？", talk, answer(plan));
    expect(reply.receipt?.text).toMatch(/^这份方案还没有存进剧本/u);
    expect(episodes(await p.state())[0]).toBe(1);
    expect((await p.state()).activeJob?.id).toBe(before.activeJob!.id);
    const button = suggestion(reply);
    expect(button.label).toBe("按这份方案写 2 集");
    m.goal.mockClear();
    await p.say(button.message, write);
    const after = await p.state();
    expect(episodes(after)[0]).toBe(2);
    expect(after.settings.requirements).toContain("把旧船票折成小船放进水里");
  });
});
