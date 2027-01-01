import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, it, expect, vi } from "vitest";
import { closeDirectorLeftovers } from "./director-leftovers";
import { prisma } from "@/lib/prisma";
import { persistCanvasDraft } from "@/services/creation-canvas";
import { readCreationRun } from "@/services/creation-agent";
import { callDirectorTool } from "@/services/director/gateway";
import { getProductionState } from "@/services/director/state";
import { directorId, readSceneIntents } from "@/services/director/plan";
import { wakeDirector } from "@/services/director/runtime";
import { directorContext } from "@/services/director/context";
import type { DirectorOperation } from "@/lib/director-production";
const chat = vi.hoisted(() => vi.fn());
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: chat,
}));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "local" }),
}));
beforeEach(closeDirectorLeftovers);
beforeEach(() => {
  chat.mockReset();
});
beforeAll(() => {});
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});
async function create(userId?: string) {
  const owner =
    userId ??
    (
      await prisma.user.create({
        data: { email: randomUUID() + "@example.test" },
      })
    ).id;
  const task = await prisma.$transaction((tx) =>
    persistCanvasDraft(
      tx,
      { userId: owner, thread: "new-" + randomUUID(), requestId: randomUUID() },
      {
        brief: {
          title: "玻璃窗",
          requirements: "路过老屋时，两人都认出了当年的玻璃窗。",
          aspectRatio: "9:16",
          style: "写实",
          audience: "家庭剧",
          seconds: 90,
          episodeCount: 1,
        },
        text: "场1-1 日内·老屋\n△姐姐擦拭玻璃窗。\n姐姐：原来你一直在等我。\n△妹妹把门推开。",
        assets: [],
      },
      randomUUID(),
      "test",
      "test"
    )
  );
  const run = (await readCreationRun(owner, task.id))!;
  const state = () => getProductionState(owner, run);
  const command = async (
    operation: DirectorOperation,
    base?: string,
    account?: string
  ) =>
    callDirectorTool(account ?? owner, {
      operation,
      baseVersion: base ?? (await state()).stateVersion,
      runId: task.id,
    });
  return { owner, run, state, command };
}
it("账号与作品隔离，编辑、删除和过期拒绝，事件不保留偏好原文", async () => {
  const a = await create(),
    b = await create(),
    same = await create(a.owner);
  const base = (await a.state()).stateVersion;
  const op = {
    name: "remember",
    scope: "author",
    content: "喜欢留白",
  } as const;
  await expect(a.command(op, base, b.owner)).rejects.toThrow();
  await a.command(op, base);
  await expect(a.command(op, base)).rejects.toThrow();
  const m = (await a.state()).memories[0];
  expect((await same.state()).memories[0].id).toBe(m.id);
  expect((await b.state()).memories).toEqual([]);
  await a.command({ ...op, id: m.id, content: "喜欢环境音" });
  expect(await directorContext(a.owner, same.run)).toContain("喜欢环境音");
  await a.command({ name: "forget", id: m.id });
  await a.command({ ...op, scope: "work" });
  expect((await same.state()).memories).toEqual([]);
  const events = await prisma.directorEvent.findMany({
    where: { directorRunId: directorId(a.owner, a.run.id) },
  });
  expect(events).toHaveLength(4);
  expect(JSON.stringify(events)).not.toContain("喜欢留白");
});
it("导演任务只领取一次，意图与当前剧本同版，关闭页面后可读，未终审不可采用", async () => {
  const a = await create();
  const ep = (await a.state()).episodes[0];
  expect(ep.scenes).toBe(1);
  const intents = [
    {
      scene: "1",
      purpose: "重新相认",
      emotion: "犹豫到释然",
      visible: ["妹妹推门"],
      question: "姐姐是否回头",
      test: "无声可辨",
      continuity: "姐姐站在窗边",
    },
  ];
  chat.mockResolvedValueOnce(
    JSON.stringify({
      bible: {
        premise: "重逢",
        characters: "姐妹",
        relationships: "失散",
        visual: "斜光",
      },
      intents,
      summary: "看妹妹推门的停顿。",
    })
  );
  await a.command({ name: "direct", episode: 1 });
  await expect(a.command({ name: "direct", episode: 1 })).rejects.toThrow();
  await Promise.all([wakeDirector(), wakeDirector()]);
  expect(chat).toHaveBeenCalledTimes(1);
  expect(await readSceneIntents(a.owner, ep.revisionId)).toMatchObject(intents);
  expect(await readSceneIntents(randomUUID(), ep.revisionId)).toEqual([]);
  expect((await a.state()).bible?.premise).toBe("重逢");
  await expect(
    a.command({ name: "adopt_script", episode: 1 })
  ).rejects.toThrow();
  await a.command({
    name: "write_scene_intent",
    episode: 1,
    content: { ...intents[0], purpose: "改为告别" },
  });
  expect((await a.state()).intents[0].purpose).toBe("改为告别");
});
it("停止后迟到的模型输出不可写回，未核实的调用不重试", async () => {
  const a = await create();
  let resolve!: (s: string) => void;
  const pending = new Promise<string>((r) => {
    resolve = r;
  });
  chat.mockReturnValueOnce(pending);
  const op = {
    name: "retention",
    episode: 1,
    points: [
      { second: 0, percent: 100 },
      { second: 5, percent: 87 },
    ],
  } as const;
  await a.command({ ...op, points: [...op.points] });
  const worker = wakeDirector();
  await expect.poll(() => chat.mock.calls.length).toBe(1);
  await a.command({ name: "stop" });
  resolve(JSON.stringify({ summary: "迟到的回复" }));
  await worker;
  expect((await a.state()).notice).toContain("停止");
  await wakeDirector();
  expect(chat).toHaveBeenCalledTimes(1);
});

it("换装只使实际引用的镜头、尾帧接戏、剪辑和对应导出失效", async () => {
  const { owner, run, state } = await create();
  const { id: projectId } = await prisma.project.create({
    data: { userId: owner, title: "相认" },
  });
  const assetId = randomUUID();
  await prisma.libraryAsset.create({
    data: {
      id: assetId,
      userId: owner,
      operationId: randomUUID(),
      kind: "character",
      name: "姐姐",
      currentRevisionId: "红衣",
    },
  });
  run.result = {
    screenplayId: run.writingWorkspaceId!,
    storyboardId: "board",
    assetIds: [assetId],
    episodes: [{ projectId, title: "重逢", sceneCount: 1, assetCount: 1 }],
  };
  async function shot(title: string, ref: boolean, parentResultId?: string) {
    const id = randomUUID();
    const snapshot = {
      parentResultId,
      card: { title, references: ref ? [{ assetId, revisionId: "白衣" }] : [] },
    };
    await prisma.$executeRaw`INSERT INTO "VideoBoardGeneration"(id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot) VALUES (${id},${owner},${projectId},${id},'hash',${id},1,${JSON.stringify(snapshot)}::jsonb)`;
    await prisma.$executeRaw`INSERT INTO "VideoBoardCandidate"(id,"groupId",ordinal,status,cost) VALUES (${id},${id},0,'COMPLETED',0)`;
    return id;
  }
  const first = await shot("入门", true);
  const second = await shot("转身", false, first);
  await shot("窗外", false);
  await prisma.videoEditTimeline.create({
    data: { projectId, clips: [{ resultId: second }], version: 2 },
  });
  const task = await prisma.generationTask.create({
    data: {
      type: "EXPORT",
      status: "COMPLETED",
      projectId,
      input: { videoEditVersion: 2 },
    },
  });
  await prisma.$executeRaw`INSERT INTO "DirectorRun"(id,"userId","projectId",title,mode,stage,status,budget,context,checkpoint,results,"updatedAt")
 VALUES (${randomUUID()},${owner},${projectId},'成片','PRODUCE','DELIVERY','COMPLETED','{}','{"kind":"episode-delivery-v1"}',${JSON.stringify({ exportTaskId: task.id })}::jsonb,'{"download":"test"}',now())`;
  const view = await state();
  expect(view.affected).toHaveLength(6);
  expect(view.affected.join(" ")).toMatch(/镜头 入门/);
  expect(view.affected.join(" ")).toContain("转身");
  expect(view.affected.join(" ")).not.toContain("窗外");
  expect(view.stages.film.status).toBe("stale");
  await prisma.libraryAsset.update({
    where: { id: assetId },
    data: { currentRevisionId: "白衣" },
  });
  expect((await state()).affected).toEqual([]);
});
