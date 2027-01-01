import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { directorId } from "@/services/director/plan";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import { filmRangeMessage } from "@/lib/episode-steps";
import { episodeProgress } from "@/services/director/episode-next";
import { startGoal } from "@/services/director/goal";
import { readWritingWorkspace } from "@/services/screenplay/store";
import { directScene, project } from "./director-goal-fixture";
import { runOneEpisodeList } from "@/services/assets/episode-worker";

const chat = vi.hoisted(() => vi.fn());
const judge = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "test", configId: "test" }),
}));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: chat,
}));
vi.mock("@/services/director/turn-goal", async (original) => ({
  ...(await original<typeof import("@/services/director/turn-goal")>()),
  judgeTurnGoal: judge,
}));
beforeAll(() => {
  vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
});
beforeEach(async () => {
  chat.mockReset();
  judge.mockReset();
  // 推进器按全库领取，先清掉别的用例留下的目标。
  await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=checkpoint-'goal'`;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});

type Project = Awaited<ReturnType<typeof project>>;
async function say(p: Project, message: string) {
  const requestId = randomUUID();
  await submitCreationTurn(p.userId, { thread: p.thread, requestId, message });
  const turn = async () =>
    (await readCreationConversation(p.userId, p.thread)).turns.find(
      (t) => t.id === requestId
    );
  await expect
    .poll(async () => (await turn())?.status, { timeout: 8000 })
    .toMatch(/ready|failed/u);
  return (await turn())!;
}

it("F-21 一句交代后自动拆好两集分镜、更新清单，只交一份结果，不出图", async () => {
  const p = await project();
  judge.mockResolvedValueOnce({
    mode: "execute",
    scope: "writing",
    through: "storyboard",
    doneWhen: "全部分镜拆好",
  });
  const turn = await say(p, "剧本可以了，全部集一路做到分镜");
  expect(turn.receipt?.text).toContain("接下来我会拆好每一集分镜");
  expect(turn.receipt?.clipQuestion).toBeUndefined();
  expect((await p.record())?.goal).toMatchObject({ through: "storyboard" });
  expect(chat).not.toHaveBeenCalled();

  chat.mockImplementation(directScene);
  await p.tick();
  expect(await p.boards()).toHaveLength(1);
  await p.tick();
  expect(await p.boards()).toHaveLength(2);
  const calls = chat.mock.calls.length;

  await p.tick();
  chat.mockReset().mockResolvedValue('{"items":[]}');
  while (await runOneEpisodeList(p.userId));
  await p.tick();
  const [report, ...rest] = await p.reports();
  expect(rest).toEqual([]);
  expect(report.receipt?.text).toContain("《旧表》已经从剧本做到分镜，共 2 集");
  expect(report.receipt?.text).toContain("第 2 集，1 个场次");
  expect(report.receipt?.suggestions?.[0]).toMatchObject({ label: "打开分镜" });
  expect((await p.record())?.goal).toBeUndefined();

  // 目标完成后不再调用模型，也没有收费任务。
  const after = chat.mock.calls.length;
  await p.tick();
  expect(chat.mock.calls.length).toBe(after);
  expect(calls).toBe(2);
  expect(await p.paid()).toBe(0);
}, 60_000);

it("F-63 没说连着做时只做第 1 集，做完给出接着做第 2 集的按钮", async () => {
  const p = await project();
  judge.mockResolvedValueOnce({
    mode: "execute",
    scope: "other",
    through: "storyboard",
    doneWhen: "分镜拆好",
  });
  const turn = await say(p, "剧本可以了，一路做到分镜");
  expect(turn.receipt?.text).toContain("我会拆好第 1 集分镜");
  expect((await p.record())?.goal?.only).toBe(1);
  const finish = async () => {
    chat.mockReset().mockImplementation(directScene);
    await p.tick();
    await p.tick();
    chat.mockReset().mockResolvedValue('{"items":[]}');
    while (await runOneEpisodeList(p.userId));
    await p.tick();
  };
  await finish();
  expect(await p.boards()).toHaveLength(1);
  expect((await p.record())?.goal).toBeUndefined();
  const [report] = await p.reports();
  expect(report.receipt?.text).toContain("第 1 集已经做到分镜");
  const next = report.receipt!.suggestions!.at(-1)!;
  expect(next).toEqual({
    label: "接着做第 2 集",
    message: "接着做第 2 集的分镜",
  });
  await say(p, "message" in next ? next.message : "");
  expect((await p.record())?.goal?.only).toBe(2);
  await finish();
  expect(await p.boards()).toHaveLength(2);
  expect(await p.reports()).toHaveLength(2);
}, 60_000);

it("F-140 点“第 2 到 3 集连着做”只做这两集，报价和进度都写明是哪几集", async () => {
  const p = await project(4);
  const turn = await say(p, filmRangeMessage({ from: 2, to: 3 }));
  expect(turn.receipt?.text).toContain("我会拆好第 2 到 3 集分镜");
  expect((await p.record())?.goal).toMatchObject({
    through: "film",
    range: { from: 2, to: 3 },
  });
  expect((await p.record())?.goal?.only).toBeUndefined();
  // 换成只做分镜，仍是这两集。超出总集数的部分不算。
  const run = await p.run();
  expect(
    await startGoal(
      p.userId,
      run,
      { thread: p.thread },
      { range: { from: 3, to: 9 }, through: "storyboard" }
    )
  ).toMatchObject({ range: { from: 3, to: 4 } });
  expect(
    await startGoal(
      p.userId,
      run,
      { thread: p.thread },
      { range: { from: 5, to: 9 } }
    )
  ).toBe(false);
  chat.mockReset().mockImplementation(directScene);
  for (let i = 0; i < 3; i++) await p.tick();
  chat.mockReset().mockResolvedValue('{"items":[]}');
  while (await runOneEpisodeList(p.userId));
  await p.tick();
  expect(await p.boards()).toHaveLength(2);
  expect((await p.reports()).at(-1)?.receipt?.text).toContain(
    "第 3 到 4 集已经做到分镜"
  );

  // 作者没点检查就拆好了分镜的集，按已经用了这版正文算。
  await prisma.writingReview.deleteMany({
    where: { revision: { artifact: { workspaceId: p.workspaceId } } },
  });
  const progress = await episodeProgress(
    p.userId,
    await readWritingWorkspace(p.userId, p.workspaceId)
  );
  expect(progress.map((e) => e.stage)).toEqual([
    "script",
    "script",
    expect.not.stringMatching("script"),
    expect.not.stringMatching("script"),
  ]);
}, 60_000);

it("F-64 第 1 集已通过，第 2 集还在写时也能先做第 1 集", async () => {
  const p = await project(2, false);
  const workspace = await prisma.writingWorkspace.update({
    where: { id: p.workspaceId },
    data: { status: "running" },
  });
  const job = await prisma.writingJob.create({
    data: {
      workspaceId: p.workspaceId,
      userId: p.userId,
      idempotencyKey: randomUUID(),
      inputHash: "fixture",
      action: "revise",
      artifactKind: "script",
      unitKey: "e2",
      status: "PROCESSING",
      baseVersion: workspace.version,
      dependenciesHash: "deps",
      snapshot: {},
      runEpoch: workspace.runEpoch,
    },
  });
  await prisma.writingWorkspace.update({
    where: { id: p.workspaceId },
    data: { activeJobId: job.id },
  });
  await say(p, "接着做第 1 集的分镜");
  chat.mockImplementation(async (messages) => {
    // 拆分镜途中第 2 集又保存了一版。
    await prisma.writingWorkspace.update({
      where: { id: p.workspaceId },
      data: { version: { increment: 1 } },
    });
    return directScene(messages);
  });
  await p.tick();
  expect(await p.boards()).toHaveLength(1);
  // 第 2 集还在写，不能开始。
  await say(p, "接着做第 2 集的分镜");
  await p.tick();
  expect(await p.boards()).toHaveLength(1);
}, 60_000);

it("F-22 没有提到分镜就不记目标，即使模型填了", async () => {
  const p = await project(1);
  judge.mockResolvedValueOnce({
    mode: "execute",
    scope: "other",
    through: "storyboard",
    doneWhen: "查看进度",
  });
  chat.mockResolvedValue(JSON.stringify({ intent: "status", confidence: 1 }));
  await say(p, "现在写到哪了");
  expect((await p.record())?.goal).toBeUndefined();
});

it("剧本没写完先等待，通过终审后自动接上", async () => {
  const p = await project(1, false);
  await p.start();
  await p.tick();
  expect(chat).not.toHaveBeenCalled();
  await p.finish();
  chat.mockImplementation(directScene);
  await p.tick();
  expect(await p.boards()).toHaveLength(1);
});

it("F-28 分镜两次没通过核对时自己再修一次，修好就继续，不打扰作者", async () => {
  const p = await project(1);
  await p.start();
  chat
    .mockResolvedValueOnce("{}")
    .mockResolvedValueOnce("{}")
    .mockImplementation(directScene);
  await p.tick();
  expect(chat).toHaveBeenCalledTimes(3);
  expect(await p.boards()).toHaveLength(1);
  expect(await p.reports()).toEqual([]);
  expect((await p.record())?.goal?.fixed).toEqual(["storyboard:1"]);
}, 60_000);

it("F-29 拆分镜超时不重试，提示先核对用量", async () => {
  const p = await project(1);
  await p.start();
  chat.mockRejectedValue(Error("LLM chatCompletion timeout"));
  await p.tick();
  await p.tick();
  expect(chat).toHaveBeenCalledTimes(1);
  const [report] = await p.reports();
  expect(report.receipt?.text).toContain("没有自动重试");
  expect(report.receipt?.suggestions).toEqual([
    { label: "核对用量后继续", message: expect.stringContaining("分镜") },
  ]);
}, 60_000);

it("F-32 清单格式不对只重新整理一次，仍不行照常交分镜并给出入口", async () => {
  const p = await project(1);
  await p.start();
  chat.mockImplementation(directScene);
  await p.tick();
  await p.tick();
  chat.mockReset().mockResolvedValue("不是清单");
  while (await runOneEpisodeList(p.userId));
  const first = chat.mock.calls.length;
  expect(first).toBeGreaterThan(0);
  await p.tick();
  expect(await p.reports()).toEqual([]);
  while (await runOneEpisodeList(p.userId));
  const second = chat.mock.calls.length;
  expect(second).toBeGreaterThan(first);
  await p.tick();
  while (await runOneEpisodeList(p.userId));
  expect(chat.mock.calls.length).toBe(second);
  const [report] = await p.reports();
  expect(report.receipt?.text).toContain("分镜不受影响");
  expect(report.receipt?.suggestions?.map((s) => s.label)).toEqual([
    "打开分镜",
    "打开第 1 集素材清单",
  ]);
}, 60_000);

it("F-33 拆分镜期间正文换了版本不算失败，等新稿就绪", async () => {
  const p = await project(1);
  await p.start();
  chat.mockImplementationOnce(async (messages: { content: string }[]) => {
    const old = await prisma.writingRevision.findUniqueOrThrow({
      where: { id: p.scripts[0].id },
    });
    const text = old.text + "\n△小雪合上表盖。";
    const next = await prisma.writingRevision.create({
      data: {
        artifactId: old.artifactId,
        number: 2,
        text,
        content: {},
        contentHash: stableHash({ content: {}, text }),
        dependenciesHash: old.dependenciesHash,
        inputManifest: {},
        source: "fixture",
      },
    });
    await prisma.writingArtifact.update({
      where: { id: old.artifactId },
      data: { currentRevisionId: next.id },
    });
    return directScene(messages);
  });
  await p.tick();
  expect(await p.boards()).toHaveLength(0);
  expect(await p.reports()).toEqual([]);
  const goal = (await p.record())?.goal;
  expect(goal).toMatchObject({ through: "storyboard" });
  expect(goal?.step).toBeUndefined();
}, 60_000);

it("F-26 F-23 拆分镜失败只停一次、只说一次；再次交代后只补缺的集", async () => {
  const p = await project();
  await p.start();
  chat.mockImplementationOnce(directScene).mockResolvedValue("{}");
  await p.tick();
  await p.tick();
  const [report] = await p.reports();
  expect(report.receipt?.text).toContain("第 2 集分镜没有拆成");
  expect(report.receipt?.text).toContain("已经自动修过一次");
  expect(report.receipt?.suggestions).toEqual([
    { label: "继续做到分镜", message: expect.stringContaining("分镜") },
  ]);
  const calls = chat.mock.calls.length;
  await p.tick();
  expect(chat.mock.calls.length).toBe(calls);
  const first = (await p.boards())[0];

  await p.start();
  chat.mockReset().mockImplementation(directScene);
  await p.tick();
  expect(chat).toHaveBeenCalledTimes(1);
  const boards = await p.boards();
  expect(boards).toHaveLength(2);
  expect(boards.find((b) => b.id === first.id)?.document).toEqual(
    first.document
  );
}, 60_000);

it("F-24 服务中断没有产物时停下说明，不再调用模型", async () => {
  const p = await project(1);
  await p.start();
  const step = {
    episode: 1,
    revisionId: p.scripts[0].id,
    token: "lost",
    until: Date.now() - 1,
  };
  await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=jsonb_set(checkpoint,'{goal,step}',${JSON.stringify(step)}::jsonb) WHERE id=${directorId(p.userId, p.thread)}`;
  await p.tick();
  expect(chat).not.toHaveBeenCalled();
  expect((await p.reports())[0].receipt?.text).toContain("服务中断");
  expect((await p.record())?.goal).toBeUndefined();
});

it("F-25 拆第一集时作者说停，不再开始下一集；两个进程同时推进只调用一次", async () => {
  const p = await project();
  await p.start();
  let release!: () => void;
  const paused = new Promise<void>((resolve) => (release = resolve));
  chat.mockImplementationOnce(async (messages: { content: string }[]) => {
    await paused;
    return directScene(messages);
  });
  const running = p.tick();
  await expect.poll(() => chat.mock.calls.length, { timeout: 5000 }).toBe(1);
  await p.tick();
  expect(chat).toHaveBeenCalledTimes(1);
  judge.mockResolvedValueOnce({
    mode: "execute",
    scope: "other",
    doneWhen: "停止后续操作",
  });
  chat.mockResolvedValueOnce(JSON.stringify({ intent: "stop", confidence: 1 }));
  const turn = await say(p, "先停，不要继续了");
  expect(turn.receipt?.text).toContain("已取消后面的自动安排");
  release();
  await running;
  const calls = chat.mock.calls.length;
  await p.tick();
  await p.tick();
  expect(chat.mock.calls.length).toBe(calls);
  expect(await p.boards()).toHaveLength(1);
}, 60_000);

it("构思时交代过做到分镜，点按钮开写后仍然记住", async () => {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const thread = "new-" + randomUUID();
  const sessionId = randomUUID();
  const read = () => readCreationConversation(userId, thread, sessionId);
  const proposalTurnId = randomUUID();
  judge.mockResolvedValueOnce({
    mode: "discuss",
    scope: "writing",
    storyIdea: true,
    through: "storyboard",
    doneWhen: "获得方案",
  });
  chat.mockResolvedValueOnce(
    "《旧表》\n0—10秒 妹妹把钥匙塞到姐姐手中。10—60秒 姐姐解下腕表，手指摁住表面的裂缝，妹妹停下脚步，转身重新拉起了卷帘门。"
  );
  await submitCreationTurn(userId, {
    thread,
    sessionId,
    requestId: proposalTurnId,
    message: "写一个修表的家庭小故事，一分钟，写完接着拆分镜",
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.storyProposal, {
      timeout: 5000,
    })
    .toBe(true);
  const requestId = randomUUID();
  await submitCreationTurn(userId, {
    thread,
    sessionId,
    requestId,
    proposalTurnId,
    message: "按这个写成剧本",
  });
  await expect
    .poll(
      async () =>
        (await read()).turns.find((t) => t.id === requestId)?.receipt?.text,
      { timeout: 8000 }
    )
    .toContain("剧本通过终审后，我会拆好每一集分镜");
  const run = (await read()).run!;
  const record = await prisma.directorRun.findUniqueOrThrow({
    where: { id: directorId(userId, run.id) },
  });
  // 写作跟进和目标都要在，两者互不覆盖。
  expect(record.checkpoint).toMatchObject({
    watch: run.writingWorkspaceId,
    goal: { through: "storyboard", sessionId },
  });
});
