import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { directorId, type RecordState } from "@/services/director/plan";
import { advanceGoal, startGoal } from "@/services/director/goal";
import { createCreationRun, readCreationRun } from "@/services/creation-agent";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import {
  computeWritingDependencies,
  readWritingWorkspace,
} from "@/services/screenplay/store";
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
  vi.stubEnv("DIRECTOR_RUNTIME", "1");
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

type Message = { content: string };
async function directScene(messages: Message[]) {
  const [scene] = JSON.parse(messages[1].content).scenes;
  return JSON.stringify({
    scenes: [
      {
        id: scene.id,
        anchor: "柜台",
        axis: "门朝柜台",
        shots: scene.units.map((unit: { id: string }) => ({
          units: [unit.id],
          visual: "侧光里，小雪低头看着旧表。",
          shotSize: "近景",
          camera: "门侧固定",
          lighting: "侧光",
          sound: "钟声",
          continuity: "门在画右",
          direction: {
            intent: "犹豫",
            focus: "旧表",
            framingReason: "表现迟疑",
            cameraPosition: "柜台",
            axisSide: "A",
            performance: "手指收紧",
            cut: "抬眼时切",
            role: "action",
            characters: [{ name: "小雪", framing: "右前景" }],
            props: [],
            performanceMs: 1500,
            pauseMs: 200,
            speechRate: 4,
          },
        })),
      },
    ],
  });
}

/** 直接备好通过终审的剧本，写作流程已有自己的测试。 */
async function project(episodeCount = 2, reviewed = true) {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const task = await createCreationRun(
    userId,
    {
      title: "旧表",
      requirements: "小雪关掉钟表店时，姐姐请她修好旧表。",
      aspectRatio: "9:16",
      style: "写实",
      audience: "家庭剧观众",
      seconds: 60,
      episodeCount,
    },
    "test",
    "test",
    randomUUID(),
    "new-" + randomUUID(),
    "screenplay"
  );
  const run = async () => (await readCreationRun(userId, task.id))!;
  const workspaceId = (await run()).writingWorkspaceId!;
  const add = async (
    kind: "plan" | "script",
    unitKey: string,
    text: string
  ) => {
    const artifact = await prisma.writingArtifact.create({
      data: { workspaceId, kind, unitKey, version: 1 },
    });
    const contentHash = stableHash({ content: {}, text });
    const revision = await prisma.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: 1,
        text,
        content: {},
        contentHash,
        dependenciesHash: "deps",
        inputManifest: {},
        source: "fixture",
      },
    });
    await prisma.writingArtifact.update({
      where: { id: artifact.id },
      data: { currentRevisionId: revision.id },
    });
    return { id: revision.id, kind, unitKey, contentHash };
  };
  const saved = [await add("plan", "global", "姐妹修表，重新相认。")];
  for (let i = 1; i <= episodeCount; i++) {
    await prisma.writingUnit.create({
      data: {
        workspaceId,
        key: "e" + i,
        order: i,
        title: "第" + i + "夜",
        unitType: "episode",
        summary: "修表",
      },
    });
    saved.push(
      await add(
        "script",
        "e" + i,
        `第${i}集\n${i}-1 内 夜 钟表店\n人物：小雪\n△小雪拿起旧表。\n小雪：第${i}次了，我再修一回。`
      )
    );
  }
  const pass = (
    r: (typeof saved)[0],
    dependenciesHash: string,
    final = false
  ) =>
    prisma.writingReview.create({
      data: {
        revisionId: r.id,
        contentHash: r.contentHash,
        dependenciesHash,
        status: "pass",
        report: {
          status: "pass",
          summary: "通过",
          ...(final && { action: "final_review" }),
          issues: [],
          dimensions: [],
          readManifest: (final ? saved : [r]).map((m) => ({
            id: m.id,
            hash: m.contentHash,
            scope: "full",
          })),
        },
      },
    });
  for (const r of saved) {
    const dependenciesHash = computeWritingDependencies(
      await readWritingWorkspace(userId, workspaceId),
      r.kind,
      r.unitKey
    );
    await prisma.writingRevision.update({
      where: { id: r.id },
      data: { dependenciesHash },
    });
    await pass(r, dependenciesHash);
  }
  const finish = async () => {
    const plan = await prisma.writingRevision.findUniqueOrThrow({
      where: { id: saved[0].id },
    });
    await pass(saved[0], plan.dependenciesHash, true);
  };
  if (reviewed) await finish();
  const record = async () =>
    (
      await prisma.directorRun.findUnique({
        where: { id: directorId(userId, task.id) },
      })
    )?.checkpoint as RecordState | undefined;
  /** 跳过等待时间，每次只推进一步。 */
  const tick = async () => {
    await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=jsonb_set(checkpoint,'{goal,nextAt}','0') WHERE id=${directorId(userId, task.id)} AND checkpoint ? 'goal'`;
    await advanceGoal();
  };
  const boards = async () =>
    (
      await prisma.timedStoryboardRevision.findMany({
        where: { userId },
        orderBy: { version: "asc" },
      })
    ).filter((b) => (b.document as { boards: unknown[] }).boards.length);
  const reports = async () =>
    (await readCreationConversation(userId, task.id)).turns.filter((t) =>
      t.id.startsWith("director-goal:")
    );
  /** 出图、拍摄、配音和积分流水都应为零。 */
  const paid = async () =>
    (await prisma.creditTransaction.count({ where: { userId } })) +
    (await prisma.generationTask.count({
      where: {
        type: { not: "SCRIPT_PARSE" },
        input: { path: ["userId"], equals: userId },
      },
    })) +
    (await prisma.libraryAssetPlan.count({
      where: { userId },
    }));
  const start = async () => startGoal(userId, await run(), { thread: task.id });
  return {
    userId,
    thread: task.id,
    scripts: saved.slice(1),
    finish,
    record,
    tick,
    boards,
    reports,
    paid,
    start,
  };
}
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
  const turn = await say(p, "剧本可以了，一路做到分镜");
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
    "打开第 1 集资产清单",
  ]);
}, 60_000);

it("F-33 拆分镜期间正文换了版本不算失败，等新稿就绪", async () => {
  const p = await project(1);
  await p.start();
  chat.mockImplementationOnce(async (messages: Message[]) => {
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
  chat.mockImplementationOnce(async (messages: Message[]) => {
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
  expect(turn.receipt?.text).toContain("已取消写完后自动拆分镜");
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
