import { afterAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { claimBoardVideo } from "@/services/director/tools/queue";
import { readReviewStorage } from "@/services/director/reviewers/storage";

afterAll(() => prisma.$disconnect());

async function setup() {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@shooting.test" },
  });
  const { id: projectId } = await prisma.project.create({
    data: { userId, title: "分场排队" },
  });
  const operation = randomUUID();
  async function add(sceneQueue: string, queueIndex: number) {
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO "VideoBoardGeneration"(id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot)
      VALUES (${id},${userId},${projectId},${operation},'request',${id},1,${JSON.stringify({ sceneQueue, queueIndex })}::jsonb)`;
    await prisma.$executeRaw`INSERT INTO "VideoBoardCandidate"(id,"groupId",ordinal,status,cost) VALUES (${id},${id},0,'QUEUED',0)`;
    return id;
  }
  return { projectId, add };
}

it("只领取不同场次，等待同场原单，已在途不重复领取", async () => {
  const a = await setup();
  const first = await a.add("诊室", 0),
    next = await a.add("诊室", 1),
    other = await a.add("走廊", 2);
  const claims = await Promise.all([
    claimBoardVideo(randomUUID(), a.projectId),
    claimBoardVideo(randomUUID(), a.projectId),
  ]);
  expect(new Set(claims.map((c) => c?.id))).toEqual(new Set([first, other]));
  expect(await claimBoardVideo(randomUUID(), a.projectId)).toBeUndefined();
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='UNKNOWN' WHERE id=${first}`;
  expect(await claimBoardVideo(randomUUID(), a.projectId)).toBeUndefined();
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='COMPLETED' WHERE id=${first}`;
  expect((await claimBoardVideo(randomUUID(), a.projectId))?.id).toBe(next);
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='COMPLETED' WHERE id=ANY(${[next, other]}::text[])`;
});

it("缺表判断只读，样片和配音迁移后可启动", async () => {
  expect(await readReviewStorage()).toEqual({ quality: true, voice: true });
});
