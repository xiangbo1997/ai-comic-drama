import { randomUUID } from "node:crypto";
import { it, expect, afterAll, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  submitFilm,
  readOpening,
  filmCommand,
} from "@/services/director/tools/film";
import {
  createDirectorRun,
  readDirectorRuns,
  controlDirectorRun,
} from "@/services/director-run-store";
import { runOneDirectorStep } from "@/services/director-run";
import { timelineAuditBinding } from "@/services/export-media-review";

const opening = {
  title: "归来",
  licenseNo: "京剧字 007",
  approvalNo: "",
  programNo: "X-01",
};
async function setup() {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@film.test" },
  });
  const { id: projectId } = await prisma.project.create({
    data: {
      userId,
      title: opening.title,
      generationParams: { titleCards: { end: true }, style: "original" },
    },
  });
  const scope = randomUUID();
  const { id: revisionId } = await prisma.timedStoryboardRevision.create({
    data: { userId, version: 1, scope, document: {} },
  });
  const id = await prisma.$transaction((tx) =>
    createDirectorRun(
      tx,
      userId,
      projectId,
      {
        operationId: randomUUID(),
        episode: 1,
        scope,
        revisionId,
        boardVersion: 1,
        cards: [{ id: "A", version: 1 }],
        fullEpisode: true,
        quoteHash: "quote",
      },
      100
    )
  );
  await prisma.$executeRaw`INSERT INTO "VideoBoard"(id,"projectId","userId",version,document) VALUES (${projectId},${projectId},${userId},1,'{}'::jsonb)`;
  const read = async () => (await readDirectorRuns(userId, [id]))[0];
  return { userId, projectId, id, read };
}
afterAll(() => prisma.$disconnect());

it("片头仅作者可见，保存并唤醒一次，不丢失已有设置", async () => {
  vi.stubEnv("DIRECTOR_RUNS", "1");
  try {
    const { userId, projectId, id, read } = await setup();
    const current = await readOpening(userId, projectId);
    await expect(readOpening("other", projectId)).rejects.toMatchObject({
      status: 404,
    });
    await prisma.$executeRaw`UPDATE "DirectorRun" SET status='PAUSED',results=results||jsonb_build_object('openingProjectId',${projectId}::text,'status','pause') WHERE id=${id}`;
    const command = filmCommand.parse({
      action: "opening",
      opening,
      version: current.version,
      projectId,
      resume: { id, sequence: 1 },
    });
    await expect(submitFilm("other", command)).rejects.toMatchObject({
      status: 409,
    });
    const race = await Promise.allSettled([
      submitFilm(userId, command),
      submitFilm(userId, command),
    ]);
    expect(race.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(await read()).toMatchObject({ sequence: 2, active: true });
    expect(
      (await prisma.project.findUnique({ where: { id: projectId } }))
        ?.generationParams
    ).toMatchObject({
      titleCards: { end: true, credentials: { licenseNo: opening.licenseNo } },
      style: "original",
    });
    await expect(
      submitFilm(userId, filmCommand.parse({ ...command, resume: undefined }))
    ).rejects.toMatchObject({ status: 409 });
  } finally {
    vi.unstubAllEnvs();
  }
});
async function film() {
  const { userId, projectId, id, read } = await setup();
  await submitFilm(userId, {
    action: "opening",
    opening,
    version: (await readOpening(userId, projectId)).version,
    projectId,
  });
  const timeline = { version: 1, clips: [] };
  await prisma.videoEditTimeline.create({ data: { projectId, ...timeline } });
  const binding = await timelineAuditBinding(userId, projectId, timeline);
  const operationId = "director-" + stableHash([id, 0]);
  const hash = "a".repeat(64);
  const { id: targetId } = await prisma.generationTask.create({
    data: {
      projectId,
      type: "EXPORT",
      status: "COMPLETED",
      input: {
        operationId,
        openingHash: stableHash(opening),
        videoEditVersion: 1,
        timelineAuditKey: binding.key,
      },
      output: {
        videoUrl: "/film.mp4",
        verification: {
          technicalStatus: "passed",
          observed: { durationSec: 3 },
          contentHash: hash,
        },
        filmReview: { status: "uncertain", weakest: "抽帧证据不足" },
      },
    },
  });
  await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=checkpoint||jsonb_build_object('exportTaskId',${targetId}::text) WHERE id=${id}`;
  await runOneDirectorStep(id);
  const r = await read();
  expect(r).toMatchObject({
    status: "pause",
    active: false,
    download: "/film.mp4",
    film: { review: { status: "uncertain" } },
  });
  const cmd = { id, sequence: r.sequence, targetId, hash };
  return { userId, projectId, id, read, cmd };
}
it("不确定保留人工门槛，意见须定位实际成片，确认仅生效一次", async () => {
  const { userId, id, read, cmd } = await film();
  expect(await controlDirectorRun(userId, id, cmd.sequence, "resume")).toBe(
    false
  );
  const decision = {
    action: "decision" as const,
    ...cmd,
    approve: true,
    acceptRisk: false,
  };
  await expect(submitFilm(userId, decision)).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    submitFilm("other", { ...decision, acceptRisk: true })
  ).rejects.toMatchObject({ status: 409 });
  const note = {
    action: "comment" as const,
    ...cmd,
    atMs: 3000,
    note: "节奏略慢",
  };
  await expect(submitFilm(userId, note)).rejects.toMatchObject({ status: 400 });
  await submitFilm(userId, { ...note, atMs: 1500 });
  expect((await read()).events.at(-1)?.message).toContain("1.50 秒");
  const approve = {
    ...decision,
    acceptRisk: true,
    sequence: (await read()).sequence,
  };
  await submitFilm(userId, approve);
  expect(await read()).toMatchObject({
    status: "done",
    active: false,
    film: { decision: "approved" },
  });
  await expect(submitFilm(userId, approve)).rejects.toMatchObject({
    status: 409,
  });
});
it("时间线更新使旧成片的确认失效，允许保留修改意见", async () => {
  const { userId, projectId, cmd, read } = await film();
  await prisma.videoEditTimeline.update({
    where: { projectId },
    data: { version: 2 },
  });
  const decision = {
    action: "decision" as const,
    ...cmd,
    approve: true,
    acceptRisk: true,
  };
  await expect(submitFilm(userId, decision)).rejects.toMatchObject({
    status: 409,
  });
  await submitFilm(userId, { ...decision, approve: false });
  expect(await read()).toMatchObject({
    status: "pause",
    film: { decision: "changes" },
  });
});
