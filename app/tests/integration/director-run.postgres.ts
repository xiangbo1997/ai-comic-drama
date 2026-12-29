import {
  authorizeDirector,
  reserveRepair,
} from "@/services/director-automation";
import { afterAll, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import {
  claimDirectorRun,
  saveDirectorStep,
  controlDirectorRun,
  createDirectorRun,
  readDirectorRuns,
} from "@/services/director-run-store";
import { runOneDirectorStep } from "@/services/director-run";
import { readVideoBoardWorkspace } from "@/services/video-board-store";
import { adoptVideoBoardResult } from "@/services/video-board-adoption";
import { exportCreationEpisode } from "@/services/creation-conversation-production";
vi.mock("@/services/video-board-store", () => ({
  readVideoBoardWorkspace: vi.fn(),
}));
vi.mock("@/services/video-board-adoption", () => ({
  adoptVideoBoardResult: vi.fn(),
}));
vi.mock("@/services/creation-conversation-production", () => ({
  exportCreationEpisode: vi.fn(),
}));
afterAll(() => prisma.$disconnect());
async function setup(fullEpisode = false) {
  const user = await prisma.user.create({
    data: { email: randomUUID() + "@director.test" },
  });
  const userId = user.id;
  const project = await prisma.project.create({
    data: { userId, title: "后台续跑" },
  });
  const projectId = project.id,
    operationId = randomUUID(),
    groupId = randomUUID(),
    candidateId = randomUUID(),
    scope = randomUUID();
  const { id: revisionId } = await prisma.timedStoryboardRevision.create({
    data: { userId, scope, document: {}, version: 1 },
  });
  const plan = {
    episode: 1,
    operationId,
    revisionId,
    scope,
    quoteHash: randomUUID(),
    auditHash: "test-audit",
    videoIdentity: "test-video",
    boardVersion: 1,
    fullEpisode,
    cards: [{ id: "A", version: 1 }],
  };
  const id = await prisma.$transaction((db) =>
    createDirectorRun(db, userId, projectId, plan, 15)
  );
  await prisma.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot) VALUES (${groupId},${userId},${projectId},${operationId},'request','A',1,'{"boardVersion":1,"inputHash":"input"}')`;
  await prisma.$executeRaw`INSERT INTO "VideoBoardCandidate"(id,"groupId",ordinal,status,cost,charged,"contentHash") VALUES (${candidateId},${groupId},0,'UNKNOWN',15,true,'film')`;
  async function wake() {
    await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=checkpoint-'wakeAt' WHERE id=${id}`;
    await runOneDirectorStep(id);
    return (await readDirectorRuns(userId, [id]))[0];
  }
  async function approve() {
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='COMPLETED' WHERE id=${candidateId}`;
    await prisma.$executeRaw`INSERT INTO "VideoQualityReview"(id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status,decision) VALUES (${randomUUID()},${userId},${projectId},'candidate',${candidateId},'auto','input','film','completed','{"approved":true}')`;
  }
  return { userId, projectId, id, plan, approve, wake, candidateId };
}
it("租约互斥、跨账号隔离、暂停后旧进程不能写回", async () => {
  const { id, userId } = await setup();
  const claims = (
    await Promise.all([claimDirectorRun(id), claimDirectorRun(id)])
  ).filter(Boolean);
  expect(claims).toHaveLength(1);
  expect(await readDirectorRuns("other", [id])).toEqual([]);
  expect(await controlDirectorRun("other", id, 1, "pause")).toBe(false);
  expect(await controlDirectorRun(userId, id, 1, "pause")).toBe(true);
  expect(await saveDirectorStep(claims[0], claims[0].results)).toBe(false);
  expect(await claimDirectorRun(id)).toBeUndefined();
  expect(await controlDirectorRun(userId, id, 1, "resume")).toBe(false);
  expect(await controlDirectorRun(userId, id, 2, "resume")).toBe(true);
  expect(
    (await readDirectorRuns(userId, [id]))[0].events.map((e) => e.sequence)
  ).toEqual([1, 2, 3]);
});
it("未知回执不下新订单，试拍在确认后结束，不会采用和合成整集", async () => {
  const { wake, approve } = await setup();
  expect((await wake()).status).toBe("unknown");
  await approve();
  expect((await wake()).status).toBe("done");
  expect(adoptVideoBoardResult).not.toHaveBeenCalled();
  expect(exportCreationEpisode).not.toHaveBeenCalled();
});
it("恢复时跳过已入时间线的候选，读取真实导出回执后才提供成片", async () => {
  const { wake, approve, plan, projectId, userId, candidateId } =
    await setup(true);
  await approve();
  vi.mocked(readVideoBoardWorkspace).mockResolvedValue({
    episodeSource: {
      revisionId: plan.revisionId,
      scope: plan.scope,
      episodeId: "1",
    },
    version: 1,
    document: { cards: plan.cards },
  } as Awaited<ReturnType<typeof readVideoBoardWorkspace>>);
  vi.mocked(adoptVideoBoardResult).mockImplementation(async (_u, _p, r) => {
    const clips = [
      {
        sceneId: "s",
        sourceOrder: 0,
        imageUrl: null,
        audioUrl: null,
        dialogue: null,
        narration: null,
        hasEmbeddedAudio: true,
        clipId: "s",
        resultId: candidateId,
        cardId: "A",
        videoUrl: "/api/video-board-results/" + candidateId + "/content",
        sourceVersion: candidateId,
        sourceDurationMs: 4000,
        startMs: 0,
        endMs: 4000,
        speed: 1,
        volume: 1,
        muted: false,
      },
    ];
    await prisma.videoEditTimeline.create({ data: { projectId, clips } });
    await prisma.$executeRaw`INSERT INTO "VideoBoardAdoption"(id,"userId","projectId","operationId","requestHash",receipt) VALUES (${randomUUID()},${userId},${projectId},${r.operationId},'test','{"version":1}')`;
    return { version: 1, clips };
  });
  const taskId = randomUUID();
  vi.mocked(exportCreationEpisode).mockImplementation(
    async (_u, _p, _e, operationId) => {
      await prisma.generationTask.create({
        data: { id: taskId, projectId, type: "EXPORT", input: { operationId } },
      });
      return { text: "已提交", exportTaskId: taskId };
    }
  );
  expect((await wake()).status).toBe("adopt");
  expect((await wake()).status).toBe("export");
  expect((await wake()).download).toBeUndefined();
  await prisma.generationTask.update({
    where: { id: taskId },
    data: { status: "COMPLETED", output: { videoUrl: "/exports/film.mp4" } },
  });
  expect(await wake()).toMatchObject({
    status: "done",
    download: "/exports/film.mp4",
  });
  expect(adoptVideoBoardResult).toHaveBeenCalledTimes(1);
  expect(exportCreationEpisode).toHaveBeenCalledTimes(1);
});
it("自动采用需单独授权，预算不足和重复保留均回滚", async () => {
  vi.stubEnv("DIRECTOR_AUTOMATION", "1");
  vi.stubEnv("DIRECTOR_AUDIT", "1");
  vi.stubEnv("DIRECTOR_RUNS", "1");
  try {
    const { id, userId, projectId, plan, candidateId } = await setup(true);
    expect(await authorizeDirector("other", id, 1, 10)).toBe(false);
    expect(await authorizeDirector(userId, id, 1, 31)).toBe(false);
    // 19 条试片和同一条重复复核不足以解锁。仅独立原片及当前通道的人机一致判断有效。
    expect(await authorizeDirector(userId, id, 1, 15)).toBe(false);
    expect((await readDirectorRuns(userId, [id]))[0].canAuthorize).toBe(false);
    const group = randomUUID();
    await prisma.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot)
      VALUES (${group},${userId},${projectId},'calibration','r','calibration',1,'{"configIdentity":"test-video","inputHash":"source","directorAudit":"test-audit"}')`;
    const calibrate = async (start: number, end: number) => {
      await prisma.$executeRaw`WITH samples AS (
       INSERT INTO "VideoBoardCandidate"(id,"groupId",ordinal,status,cost,"contentHash")
       SELECT gen_random_uuid()::text,${group},n,'COMPLETED',0,'film-'||n FROM generate_series(${start}::int,${end}::int) n RETURNING id,"contentHash")
       INSERT INTO "VideoQualityReview"(id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status,report,decision)
       SELECT gen_random_uuid()::text,${userId},${projectId},'candidate',id,'checked-'||id,'source',"contentHash",'completed','{"wouldApprove":true}',
       jsonb_build_object('approved',true,'reviewerId',${userId}::text,'decidedAt',now()) FROM samples`;
    };
    await calibrate(1, 19);
    expect(await authorizeDirector(userId, id, 1, 15)).toBe(false);
    await calibrate(20, 60);
    expect((await readDirectorRuns(userId, [id]))[0].canAuthorize).toBe(true);
    const results = await Promise.all([
      authorizeDirector(userId, id, 1, 15),
      authorizeDirector(userId, id, 1, 15),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const run = await claimDirectorRun(id);
    const auto = {
      runId: id,
      token: run.checkpoint.token!,
      reviewId: randomUUID(),
      cardId: "A",
      round: 1,
    };
    const reserve = (cost: number) =>
      prisma.$transaction((db) =>
        reserveRepair(
          db,
          userId,
          projectId,
          auto,
          cost,
          plan.operationId,
          candidateId
        )
      );
    await expect(reserve(15)).rejects.toThrow(/原任务/);
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='COMPLETED' WHERE id=${candidateId}`;
    await expect(reserve(16)).rejects.toThrow(/预算/);
    await reserve(15);
    await expect(reserve(15)).rejects.toThrow(/预算/);
    const [record] = await prisma.$queryRaw<
      { used: string }[]
    >`SELECT budget->>'used' used FROM "DirectorRun" WHERE id=${id}`;
    expect(record.used).toBe("15");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("有编号的 Muse 未知订单只续查原编号两次，保留原尝试号", async () => {
  const { candidateId, projectId, wake } = await setup();
  await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=snapshot||'{"protocol":"muse2api"}'::jsonb WHERE "projectId"=${projectId}`;
  for (let i = 0; i < 3; i++) {
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='UNKNOWN',"upstreamTaskId"='original' WHERE id=${candidateId}`;
    await wake();
    const [row] = await prisma.$queryRaw<
      { status: string; attemptNumber: number; upstreamTaskId: string }[]
    >`SELECT status,"attemptNumber","upstreamTaskId" FROM "VideoBoardCandidate" WHERE id=${candidateId}`;
    expect(row).toEqual({
      status: i < 2 ? "QUEUED" : "UNKNOWN",
      attemptNumber: 1,
      upstreamTaskId: "original",
    });
  }
});

it("跨会话、集号、作品均不能叫停，查询不会推进任务", async () => {
  const { followConversationDelivery } =
    await import("@/services/director-episode-tools");
  const { userId, id, projectId, plan } = await setup(true);
  const history = [
    {
      sessionId: "here",
      runId: "mine",
      receipt: {
        text: "已拍",
        deliveryId: id,
        episodeBoard: { episode: 1, projectId, revisionId: plan.revisionId },
      },
    },
  ];
  for (const [run, session, episode] of [
    ["mine", "else", 1],
    ["other", "here", 1],
    ["mine", "here", 2],
  ] as const)
    expect(
      await followConversationDelivery(
        userId,
        run,
        session,
        history,
        episode,
        true
      )
    ).toBeUndefined();
  expect(
    (
      await followConversationDelivery(
        userId,
        "mine",
        "here",
        history,
        1,
        false
      )
    )?.text
  ).toMatch(/0\/1/);
  expect((await readDirectorRuns(userId, [id]))[0].sequence).toBe(1);
  expect(
    (await followConversationDelivery(userId, "mine", "here", history, 1, true))
      ?.text
  ).toContain("暂停");
  expect((await readDirectorRuns(userId, [id]))[0].active).toBe(false);
});
it("断线后只按本账号原请求恢复，账号停用后后台停止推进", async () => {
  const { recoverInterruptedDeliveries } =
    await import("@/services/director-run-store");
  vi.stubEnv("DIRECTOR_RUNS", "1");
  try {
    const { id, userId, wake } = await setup(true);
    const req = randomUUID();
    await prisma.$executeRaw`UPDATE "DirectorRun" SET plan=jsonb_set(plan,'{operationId}',to_jsonb(${"creation:" + req}::text)) WHERE id=${id}`;
    expect(await recoverInterruptedDeliveries("unrelated", [req])).toHaveLength(
      0
    );
    expect(
      await recoverInterruptedDeliveries(userId, [randomUUID()])
    ).toHaveLength(0);
    expect(await recoverInterruptedDeliveries(userId, [req])).toMatchObject([
      { id, episode: 1 },
    ]);
    await prisma.user.update({
      where: { id: userId },
      data: { status: "BANNED" },
    });
    expect((await wake()).status).toBe("pause");
  } finally {
    vi.unstubAllEnvs();
  }
});
